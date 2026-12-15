/**
 * Claude Code 헤드리스(`claude -p --output-format stream-json`) 출력 파서.
 *
 * ⚠ 이벤트 스키마는 공식 문서에서 옵션(`stream-json`, `--verbose`)만 확인했고,
 *   각 줄의 세부 필드는 실제 CLI로 스파이크 검증이 필요하다(docs/계획.md P0).
 *   그래서 알 수 없는 필드는 모두 무시하고, 알려진 필드만 방어적으로 읽는다.
 */
import type { EngineEvent } from './types';

export interface ClaudeStreamState {
  sessionId?: string;
  text: string;
  resultText?: string;
  files: string[];
  inputTokens: number;
  outputTokens: number;
  error?: string;
}

export function createClaudeState(): ClaudeStreamState {
  return { text: '', files: [], inputTokens: 0, outputTokens: 0 };
}

const READ_TOOLS = new Set(['Read', 'Glob', 'Grep', 'LS']);
const WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** stream-json 한 줄을 읽어 상태를 갱신하고 UI용 이벤트를 발행한다 */
export function ingestClaudeLine(line: string, state: ClaudeStreamState, emit: (e: EngineEvent) => void): void {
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
    case 'assistant': {
      const msg = isObj(obj.message) ? obj.message : {};
      const content = Array.isArray(msg.content) ? msg.content : [];
      for (const part of content) {
        if (!isObj(part)) continue;
        if (part.type === 'text' && typeof part.text === 'string') {
          state.text += part.text;
          emit({ type: 'text', delta: part.text });
        } else if (part.type === 'tool_use' && typeof part.name === 'string') {
          const input = isObj(part.input) ? part.input : {};
          const filePath = typeof input.file_path === 'string' ? input.file_path : undefined;
          emit({ type: 'tool', name: part.name, detail: filePath });
          if (WRITE_TOOLS.has(part.name) && filePath) {
            state.files.push(filePath);
            emit({ type: 'file', path: filePath });
          }
        }
      }
      const usage = isObj(msg.usage) ? msg.usage : null;
      if (usage) {
        const i = num(usage.input_tokens);
        const o = num(usage.output_tokens);
        state.inputTokens += i;
        state.outputTokens += o;
        if (i || o) emit({ type: 'tokens', input: i, output: o });
      }
      break;
    }
    case 'result': {
      if (typeof obj.result === 'string') state.resultText = obj.result;
      if (obj.is_error === true || (typeof obj.subtype === 'string' && obj.subtype.startsWith('error'))) {
        state.error = typeof obj.result === 'string' && obj.result ? obj.result : `Claude Code 오류 (${String(obj.subtype ?? 'unknown')})`;
      }
      const usage = isObj(obj.usage) ? obj.usage : null;
      if (usage) {
        // 최종 usage가 있으면 누적값 대신 이것을 사용한다
        state.inputTokens = num(usage.input_tokens) || state.inputTokens;
        state.outputTokens = num(usage.output_tokens) || state.outputTokens;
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
