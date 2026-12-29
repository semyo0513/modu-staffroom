/**
 * Codex 헤드리스(`codex exec --json`) 출력 파서.
 *
 * 실제 CLI(0.180.0, 2026-12)로 확인한 줄 형태:
 * - `thread.started`, `turn.started`, `item.started|completed`, `turn.completed`(usage), `turn.failed`(error.message), `error`(message)
 * - 답변은 item.type `agent_message`로 오고, 최종 답은 phase `final_answer`, 중간 설명은 `commentary`다
 * - usage.input_tokens에는 캐시에서 읽은 cached_input_tokens가 포함돼 있다
 * 알 수 없는 줄은 무시한다.
 */
import type { EngineEvent } from './types';

export interface CodexStreamState {
  finalText?: string;
  lastText?: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  error?: string;
  /** 이 앱이 꺼 둔 도구를 쓰려 했다 → 바로 멈춰야 한다 */
  forbidden?: string;
}

export const createCodexState = (): CodexStreamState => ({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 });

/** 파일·명령·외부 앱·웹 검색. 실행 옵션으로 모두 꺼 두지만, 그래도 나타나면 실행을 끊는다 */
const FORBIDDEN = new Set(['command_execution', 'file_change', 'mcp_tool_call', 'web_search']);

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);

export function ingestCodexLine(line: string, state: CodexStreamState, emit: (e: EngineEvent) => void): void {
  let o: unknown;
  try {
    o = JSON.parse(line);
  } catch {
    return;
  }
  if (!isObj(o)) return;
  switch (o.type) {
    case 'turn.started':
      emit({ type: 'status', label: '코덱스가 작성하는 중' });
      break;
    case 'item.started':
    case 'item.updated':
    case 'item.completed': {
      const it = isObj(o.item) ? o.item : {};
      if (typeof it.type === 'string' && FORBIDDEN.has(it.type)) {
        state.forbidden = it.type;
      } else if (o.type === 'item.completed' && it.type === 'agent_message' && typeof it.text === 'string') {
        state.lastText = it.text;
        if (it.phase === 'final_answer') state.finalText = it.text;
        emit({ type: 'text', delta: it.text });
      }
      break;
    }
    case 'turn.completed': {
      const u = isObj(o.usage) ? o.usage : {};
      const cached = num(u.cached_input_tokens);
      const input = Math.max(0, num(u.input_tokens) - cached);
      const output = num(u.output_tokens);
      state.inputTokens += input;
      state.outputTokens += output;
      state.cacheReadTokens += cached;
      state.error = undefined; // 도중의 연결 오류는 끝까지 마쳤으면 무시한다
      emit({ type: 'tokens', input, output, cacheRead: cached });
      break;
    }
    case 'turn.failed':
      state.error = isObj(o.error) && typeof o.error.message === 'string' ? o.error.message : '알 수 없는 오류';
      break;
    case 'error':
      if (typeof o.message === 'string') state.error = o.message;
      break;
    default:
      break;
  }
}
