import { describe, expect, it } from 'vitest';
import type { EngineRequest, EngineResult } from '../src/core/engines/types';
import { makeEngine, makeOrch } from './helpers';

const BODY = '# 결과\n\n충분히 긴 본문입니다. 충분히 긴 본문입니다. 충분히 긴 본문입니다.';
const REQ = '업무를 처리해줘 간단한 질문입니다';

/** 호출마다 직접 풀어 줘야 끝나는 엔진 — 작성 "도중"을 재현한다 */
function gatedEngine() {
  const calls: EngineRequest[] = [];
  const gates: (() => void)[] = [];
  const started: (() => void)[] = [];
  const engine = makeEngine({
    id: 'mock',
    run: async (req): Promise<EngineResult> => {
      calls.push(req);
      req.onEvent?.({ type: 'status', label: '요청을 분석하는 중' });
      req.onEvent?.({ type: 'tool', name: 'Read', detail: 'inputs/a.md' });
      req.onEvent?.({ type: 'text', delta: '# 결과\n\n' });
      req.onEvent?.({ type: 'text', delta: '충분히 긴 본문' });
      req.onEvent?.({ type: 'limits', limits: { status: 'allowed', fiveHour: { utilization: 0.12, resetsAt: 0 }, sevenDay: null, at: 1 } });
      started.shift()?.();
      await new Promise<void>((r) => gates.push(r));
      return { text: `${BODY}\n\n(${calls.length}번째)`, usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 100 }, costUsd: 0.01, sessionId: 'sess-12345678', files: [] };
    },
  });
  const waitStart = () => new Promise<void>((r) => started.push(r));
  const release = () => gates.shift()?.();
  return { engine, calls, waitStart, release };
}

describe('작업 화면: 진행 기록', () => {
  it('상태·도구·글·토큰을 기록하고, 글은 한 줄로 합쳐 저장한다', async () => {
    const g = gatedEngine();
    const o = makeOrch({ engine: g.engine });
    await o.orch.init();
    const started = g.waitStart();
    const t = await o.orch.submitTask({ text: REQ });
    await started;
    const live = await o.orch.getTaskTrace(t.id);
    expect(live.some((e) => e.kind === 'tool' && e.text.includes('Read · inputs/a.md'))).toBe(true);
    expect(live.filter((e) => e.kind === 'text')).toHaveLength(1);
    expect(live.find((e) => e.kind === 'text')!.text).toBe('# 결과\n\n충분히 긴 본문');
    expect(o.events.some((e) => e.type === 'trace' && e.entry.kind === 'text' && e.entry.text === '충분히 긴 본문')).toBe(true);
    g.release();
    await o.orch.whenIdle();
    expect(o.orch.getTask(t.id)!.status).toBe('done');
    const saved = JSON.parse((await o.storage.read(`tasks/${t.id}/trace.json`))!);
    expect(saved.some((e: { kind: string; text: string }) => e.kind === 'usage' && /캐시 읽기 100/.test(e.text))).toBe(true);
    expect(saved.some((e: { text: string }) => e.text === '검수 통과')).toBe(true);
  });

  it('구독 사용률을 스냅샷과 이벤트로 알린다', async () => {
    const g = gatedEngine();
    const o = makeOrch({ engine: g.engine });
    await o.orch.init();
    const started = g.waitStart();
    await o.orch.submitTask({ text: REQ });
    await started;
    expect((await o.orch.getSnapshot()).limits?.fiveHour?.utilization).toBe(0.12);
    expect(o.events.some((e) => e.type === 'limits')).toBe(true);
    g.release();
    await o.orch.whenIdle();
  });
});

describe('작업 화면: 지시 추가', () => {
  it('작성 중에 받은 지시는 지금 작성이 끝난 뒤 이전 초안과 함께 바로 반영한다', async () => {
    const g = gatedEngine();
    const o = makeOrch({ engine: g.engine });
    await o.orch.init();
    const started = g.waitStart();
    const t = await o.orch.submitTask({ text: REQ });
    await started;
    await o.orch.steerTask(t.id, '표로 정리해 주세요');
    expect(o.orch.getTask(t.id)!.pendingNotes).toEqual(['표로 정리해 주세요']);
    const second = g.waitStart();
    g.release();
    await second;
    expect(g.calls).toHaveLength(2);
    expect(g.calls[1]!.prompt).toMatch(/## 이전 초안[\s\S]*\(1번째\)/);
    expect(g.calls[1]!.prompt).toMatch(/\[교사 추가 지시\]\n표로 정리해 주세요/);
    expect(g.calls[1]!.prompt).not.toMatch(/검수 반려 사유/);
    g.release();
    await o.orch.whenIdle();
    const done = o.orch.getTask(t.id)!;
    expect(done.status).toBe('done');
    expect(done.steps[0]!.steers).toBe(1);
    expect(done.steps[0]!.instruction).toBeUndefined();
    expect(done.steps[0]!.sessionId).toBe('sess-12345678');
    expect(done.pendingNotes).toBeUndefined();
  });

  it('승인 대기 중에 지시하면 승인을 거두고 다시 작성·검수한다', async () => {
    const o = makeOrch();
    await o.orch.init();
    const t = await o.orch.submitTask({ text: '학부모 안내 가정통신문을 작성해서 발송해줘' });
    await o.orch.whenIdle();
    const before = o.orch.getTask(t.id)!;
    expect(before.status).toBe('awaiting_approval');
    const approvalId = before.steps.find((s) => s.key === 'approval')!.approvalId!;
    await o.orch.steerTask(t.id, '행사 날짜를 굵게 표시해 주세요');
    await o.orch.whenIdle();
    const snap = await o.orch.getSnapshot();
    expect(snap.approvals.find((a) => a.id === approvalId)!.status).toBe('rejected');
    const after = o.orch.getTask(t.id)!;
    expect(after.steps[0]!.attempts).toBeGreaterThan(before.steps[0]!.attempts);
    expect(after.status).toBe('awaiting_approval');
    expect(o.spy.prompts.at(-1)).toMatch(/행사 날짜를 굵게/);
  });

  it('교사 지시로 다시 쓴 횟수는 검수 재작성 한도에 들어가지 않는다', async () => {
    const g = gatedEngine();
    const o = makeOrch({ engine: g.engine });
    await o.orch.init();
    let s = g.waitStart();
    const t = await o.orch.submitTask({ text: REQ });
    for (let i = 1; i <= 2; i++) {
      await s;
      await o.orch.steerTask(t.id, `${i}번째 고칠 점입니다`);
      s = g.waitStart();
      g.release();
    }
    await s;
    g.release();
    await o.orch.whenIdle();
    const cur = o.orch.getTask(t.id)!;
    expect(cur.status).toBe('done');
    expect(cur.steps[0]!.attempts).toBe(3);
    expect(cur.steps[0]!.steers).toBe(2);
    // 검수 반려 판정에 쓰는 횟수는 교사 지시를 뺀 값이다 (3 - 2 = 1회)
    expect(cur.steps[0]!.attempts - (cur.steps[0]!.steers ?? 0)).toBe(1);
  });

  it('끝난 업무·취소한 업무·인증정보가 든 지시는 받지 않는다', async () => {
    const o = makeOrch({ engine: makeEngine({ id: 'mock', run: async () => ({ text: BODY, usage: { inputTokens: 1, outputTokens: 1 }, files: [] }) }) });
    await o.orch.init();
    const t = await o.orch.submitTask({ text: REQ });
    await o.orch.whenIdle();
    await expect(o.orch.steerTask(t.id, '다시 써 주세요')).rejects.toThrow(/끝난 업무/);
    const g = gatedEngine();
    const o2 = makeOrch({ engine: g.engine });
    await o2.orch.init();
    const started = g.waitStart();
    const t2 = await o2.orch.submitTask({ text: REQ });
    await started;
    await expect(o2.orch.steerTask(t2.id, '비밀번호: Abcd1234!@ 로 바꿔 주세요')).rejects.toThrow(/인증정보/);
    await o2.orch.cancelTask(t2.id);
    g.release();
    await o2.orch.whenIdle();
    await expect(o2.orch.steerTask(t2.id, '다시 써 주세요')).rejects.toThrow(/취소/);
  });
});

describe('작업 화면: 멈춤', () => {
  it('이번 단계가 끝나면 멈추고, 이어서 진행하면 다음 단계부터 계속한다', async () => {
    const g = gatedEngine();
    const o = makeOrch({ engine: g.engine });
    await o.orch.init();
    const started = g.waitStart();
    const t = await o.orch.submitTask({ text: REQ });
    await started;
    await o.orch.holdTask(t.id, true);
    g.release();
    await o.orch.whenIdle();
    let cur = o.orch.getTask(t.id)!;
    expect(cur.paused).toBe(true);
    expect(cur.status).toBe('blocked');
    expect(cur.steps[0]!.status).toBe('done');
    expect(cur.steps[1]!.status).toBe('blocked');
    expect(g.calls).toHaveLength(1);
    await o.orch.holdTask(t.id, false);
    await o.orch.whenIdle();
    cur = o.orch.getTask(t.id)!;
    expect(cur.paused).toBeUndefined();
    expect(cur.status).toBe('done');
    expect(g.calls).toHaveLength(1);
  });

  it('멈춤 예약은 취소할 수 있다', async () => {
    const g = gatedEngine();
    const o = makeOrch({ engine: g.engine });
    await o.orch.init();
    const started = g.waitStart();
    const t = await o.orch.submitTask({ text: REQ });
    await started;
    await o.orch.holdTask(t.id, true);
    await o.orch.holdTask(t.id, false);
    g.release();
    await o.orch.whenIdle();
    expect(o.orch.getTask(t.id)!.status).toBe('done');
  });
});
