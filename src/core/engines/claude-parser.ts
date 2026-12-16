/**
 * Claude Code 헤드리스(`claude -p --output-format stream-json --verbose --include-partial-messages`) 출력 파서.
 *
 * 실제 CLI(v2.1.x, 2026-12)로 확인한 줄 형태:
 * - `system`(init·status·hook_*·post_turn_summary), `stream_event`(부분 메시지), `assistant`, `rate_limit_event`, `result`
 * - `assistant`는 내용 블록마다 한 줄씩 오고, 같은 메시지(id)의 usage가 줄마다 반복된다 → 메시지 id로 한 번만 센다
 * - usage의 input_tokens는 아주 작고, 실제 입력은 cache_creation_input_tokens·cache_read_input_tokens에 들어 있다
 * - `rate_limit_event.rate_limit_info.unifiedWindows`에 구독 5시간·7일 사용률(0~1)이 온다
 * 알 수 없는 필드·줄은 모두 무시한다.
 */
import type { EngineEvent, SubscriptionLimits } from './types';

export interface ClaudeStreamState {
  sessionId?: string;
  text: string;
  resultText?: string;
  files: string[];
  /** 입력 토큰 (캐시에 새로 쓴 토큰 포함) */
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  costUsd?: number;
  error?: string;
  /** 부분 메시지(text_delta)를 받았으면 assistant 줄의 텍스트는 다시 내보내지 않는다 */
  sawPartial: boolean;
  countedMessages: Set<string>;
  limits?: SubscriptionLimits;
}

export function createClaudeState(): ClaudeStreamState {
  return { text: '', files: [], inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, sawPartial: false, countedMessages: new Set() };
}

const READ_TOOLS = new Set(['Read', 'Glob', 'Grep', 'LS']);
const WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);

function usageOf(u: Json): { input: number; output: number; cacheRead: number } {
  return {
    input: num(u.input_tokens) + num(u.cache_creation_input_tokens),
    output: num(u.output_tokens),
    cacheRead: num(u.cache_read_input_tokens),
  };
}

function windowOf(v: unknown): { utilization: number; resetsAt: number } | null {
  if (!isObj(v)) return null;
  const u = typeof v.utilization === 'number' && Number.isFinite(v.utilization) ? Math.min(Math.max(v.utilization, 0), 1.5) : null;
  if (u === null) return null;
  // resetsAt은 초 단위 유닉스 시각
  const r = typeof v.resetsAt === 'number' && Number.isFinite(v.resetsAt) ? v.resetsAt * 1000 : 0;
  return { utilization: u, resetsAt: r };
}

/** 도구 입력에서 화면에 보여 줄 짧은 설명을 뽑는다 (경로·검색어) */
function toolDetail(input: Json): string | undefined {
  for (const k of ['file_path', 'path', 'pattern', 'query', 'description']) {
    const v = input[k];
    if (typeof v === 'string' && v.trim()) return v.trim().slice(0, 120);
  }
  return undefined;
}

/** stream-json 한 줄을 읽어 상태를 갱신하고 UI용 이벤트를 발행한다 */
export function ingestClaudeLine(line: string, state: ClaudeStreamState, emit: (e: EngineEvent) => void, now: () => number = Date.now): void {
  const trimmed = line.trim();
  if (!trimmed) return;
  let obj: unknown;
  try {
    obj = JSON.parse(trimmed);
  } catch {
    return; // JSON이 아닌 줄(경고 등)은 무시
  }
  if (!isObj(obj)) return;

  if (typeof obj.session_id === 'string') state.sessionId = obj.session_id;

  switch (obj.type) {
    case 'system': {
      if (obj.subtype === 'init') emit({ type: 'status', label: '세션을 시작하는 중' });
      break;
    }
    case 'stream_event': {
      const ev = isObj(obj.event) ? obj.event : null;
      if (ev && ev.type === 'content_block_delta' && isObj(ev.delta) && ev.delta.type === 'text_delta' && typeof ev.delta.text === 'string') {
        state.sawPartial = true;
        if (ev.delta.text) emit({ type: 'text', delta: ev.delta.text });
      }
      break;
    }
    case 'assistant': {
      const msg = isObj(obj.message) ? obj.message : {};
      const content = Array.isArray(msg.content) ? msg.content : [];
      for (const part of content) {
        if (!isObj(part)) continue;
        if (part.type === 'text' && typeof part.text === 'string') {
          state.text += part.text;
          if (!state.sawPartial) emit({ type: 'text', delta: part.text });
        } else if (part.type === 'tool_use' && typeof part.name === 'string') {
          const input = isObj(part.input) ? part.input : {};
          const filePath = typeof input.file_path === 'string' ? input.file_path : undefined;
          emit({ type: 'tool', name: part.name, detail: toolDetail(input) });
          if (WRITE_TOOLS.has(part.name) && filePath) {
            state.files.push(filePath);
            emit({ type: 'file', path: filePath });
          }
        }
      }
      const usage = isObj(msg.usage) ? msg.usage : null;
      // 같은 메시지의 usage는 내용 블록마다 반복되므로 메시지 id당 한 번만 센다
      const id = typeof msg.id === 'string' ? msg.id : null;
      if (usage && (!id || !state.countedMessages.has(id))) {
        if (id) state.countedMessages.add(id);
        const u = usageOf(usage);
        state.inputTokens += u.input;
        state.outputTokens += u.output;
        state.cacheReadTokens += u.cacheRead;
        if (u.input || u.output || u.cacheRead) emit({ type: 'tokens', input: u.input, output: u.output, cacheRead: u.cacheRead });
      }
      break;
    }
    case 'rate_limit_event': {
      const info = isObj(obj.rate_limit_info) ? obj.rate_limit_info : null;
      if (!info) break;
      const wins = isObj(info.unifiedWindows) ? info.unifiedWindows : {};
      const limits: SubscriptionLimits = {
        status: typeof info.status === 'string' ? info.status.slice(0, 40) : 'unknown',
        fiveHour: windowOf(wins.five_hour),
        sevenDay: windowOf(wins.seven_day),
        at: now(),
      };
      state.limits = limits;
      emit({ type: 'limits', limits });
      break;
    }
    case 'result': {
      if (typeof obj.result === 'string') state.resultText = obj.result;
      if (obj.is_error === true || (typeof obj.subtype === 'string' && obj.subtype.startsWith('error'))) {
        state.error = typeof obj.result === 'string' && obj.result ? obj.result : `Claude Code 오류 (${String(obj.subtype ?? 'unknown')})`;
      }
      if (typeof obj.total_cost_usd === 'number' && Number.isFinite(obj.total_cost_usd)) state.costUsd = obj.total_cost_usd;
      const usage = isObj(obj.usage) ? obj.usage : null;
      if (usage) {
        // 최종 usage(이번 실행 전체 합계)가 있으면 누적값 대신 이것을 사용한다
        const u = usageOf(usage);
        if (u.input || u.output) {
          state.inputTokens = u.input;
          state.outputTokens = u.output;
          state.cacheReadTokens = u.cacheRead;
        }
      }
      break;
    }
    default:
      break;
  }
}

/** 도구 이름 → 캐릭터 말풍선 문구 */
export function toolLabel(name: string): string {
  if (READ_TOOLS.has(name)) return '자료를 읽는 중…';
  if (WRITE_TOOLS.has(name)) return '문서를 작성하는 중…';
  return '도구를 사용하는 중…';
}
