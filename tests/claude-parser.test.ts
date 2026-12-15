import { describe, expect, it } from 'vitest';
import { createClaudeState, ingestClaudeLine, toolLabel } from '../src/core/engines/claude-parser';
import type { EngineEvent } from '../src/core/engines/types';

// ⚠ 실제 CLI 출력으로 검증하기 전까지, 문서화된 형태를 가정한 "방어적 파서"의 동작만 확인한다.
describe('Claude stream-json parser', () => {
  const run = (lines: string[]) => {
    const st = createClaudeState();
    const ev: EngineEvent[] = [];
    for (const l of lines) ingestClaudeLine(l, st, (e) => ev.push(e));
    return { st, ev };
  };

  it('텍스트·도구·토큰·결과를 읽는다', () => {
    const { st, ev } = run([
      JSON.stringify({ type: 'system', subtype: 'init', session_id: 'S1' }),
      JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path: 'inputs/a.csv' } }], usage: { input_tokens: 10, output_tokens: 2 } } }),
      JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: '결과입니다' }], usage: { input_tokens: 5, output_tokens: 7 } } }),
      JSON.stringify({ type: 'result', subtype: 'success', result: '결과입니다', session_id: 'S1', usage: { input_tokens: 15, output_tokens: 9 } }),
    ]);
    expect(st.sessionId).toBe('S1');
    expect(st.text).toBe('결과입니다');
    expect(st.resultText).toBe('결과입니다');
    expect(st.inputTokens).toBe(15);
    expect(st.outputTokens).toBe(9);
    expect(ev.some((e) => e.type === 'tool' && e.name === 'Read')).toBe(true);
  });

  it('쓰기 도구는 파일 이벤트로 기록한다', () => {
    const { st } = run([JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Write', input: { file_path: 'x.md' } }] } })]);
    expect(st.files).toEqual(['x.md']);
  });

  it('오류 결과를 감지한다', () => {
    const { st } = run([JSON.stringify({ type: 'result', subtype: 'error_max_turns', is_error: true })]);
    expect(st.error).toMatch(/error_max_turns/);
  });

  it('JSON이 아닌 줄·알 수 없는 형태는 무시한다', () => {
    const { st, ev } = run(['경고: something', '', '{"type":', '[1,2]', '{"type":"weird"}', 'null']);
    expect(st.text).toBe('');
    expect(ev).toEqual([]);
  });

  it('도구 이름을 말풍선 문구로 바꾼다', () => {
    expect(toolLabel('Read')).toMatch(/읽/);
    expect(toolLabel('Write')).toMatch(/작성/);
  });
});
