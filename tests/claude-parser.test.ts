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

describe('Claude stream-json parser (실제 CLI 형태, 2026-12)', () => {
  const run = (lines: unknown[]) => {
    const st = createClaudeState();
    const ev: EngineEvent[] = [];
    for (const l of lines) ingestClaudeLine(JSON.stringify(l), st, (e) => ev.push(e), () => 42);
    return { st, ev };
  };
  const usage = { input_tokens: 2, cache_creation_input_tokens: 7298, cache_read_input_tokens: 26884, output_tokens: 4 };

  it('같은 메시지의 usage는 한 번만 세고, 캐시에 새로 쓴 토큰은 입력에, 캐시 읽기는 따로 센다', () => {
    const msg = (content: unknown[]) => ({ type: 'assistant', message: { id: 'msg_1', content, usage } });
    const { st, ev } = run([msg([{ type: 'text', text: '가' }]), msg([{ type: 'tool_use', name: 'Read', input: { file_path: 'a.md' } }])]);
    expect(st.inputTokens).toBe(7300);
    expect(st.outputTokens).toBe(4);
    expect(st.cacheReadTokens).toBe(26884);
    expect(ev.filter((e) => e.type === 'tokens')).toHaveLength(1);
  });

  it('부분 메시지를 받으면 글을 실시간으로 내보내고 assistant 줄의 글은 다시 내보내지 않는다', () => {
    const delta = (t: string) => ({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: t } } });
    const { st, ev } = run([delta('안녕'), delta('하세요'), { type: 'assistant', message: { id: 'm', content: [{ type: 'text', text: '안녕하세요' }] } }]);
    expect(ev.filter((e) => e.type === 'text').map((e) => (e as { delta: string }).delta)).toEqual(['안녕', '하세요']);
    expect(st.text).toBe('안녕하세요');
  });

  it('구독 사용률(5시간·주간)을 읽는다', () => {
    const { st, ev } = run([
      { type: 'rate_limit_event', rate_limit_info: { status: 'allowed', unifiedWindows: { five_hour: { utilization: 0.06, resetsAt: 1797393600 }, seven_day: { utilization: 0.01, resetsAt: 1797973200 } } } },
    ]);
    expect(st.limits).toEqual({ status: 'allowed', fiveHour: { utilization: 0.06, resetsAt: 1797393600000 }, sevenDay: { utilization: 0.01, resetsAt: 1797973200000 }, at: 42 });
    expect(ev[0]!.type).toBe('limits');
  });

  it('결과 줄의 합계·비용을 쓴다', () => {
    const { st } = run([{ type: 'result', subtype: 'success', result: 'ok', usage, total_cost_usd: 0.0638 }]);
    expect(st.inputTokens).toBe(7300);
    expect(st.cacheReadTokens).toBe(26884);
    expect(st.costUsd).toBe(0.0638);
  });

  it('도구 설명은 경로·검색어를 쓴다', () => {
    const { ev } = run([{ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Grep', input: { pattern: '학사일정' } }] } }]);
    expect(ev).toContainEqual({ type: 'tool', name: 'Grep', detail: '학사일정' });
  });
});
