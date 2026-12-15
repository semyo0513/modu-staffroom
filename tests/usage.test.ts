import { describe, expect, it } from 'vitest';
import { UsageLedger, dayKey, levelFor } from '../src/core/usage';

const at = (s: string) => new Date(s).getTime();

describe('UsageLedger', () => {
  it('하루 단위로 모으고 에이전트별로 나눈다', () => {
    let now = at('2026-12-15T10:00:00');
    const u = new UsageLedger({ now: () => now });
    u.add('haedeun', 1000, 500, false);
    u.add('boram', 200, 300, false);
    u.add('haedeun', 100, 0, false);
    const s = u.summary(10_000);
    expect(s.date).toBe('2026-12-15');
    expect(s.total).toBe(2100);
    expect(s.input).toBe(1300);
    expect(s.byAgent).toEqual([
      { agentId: 'haedeun', total: 1600 },
      { agentId: 'boram', total: 500 },
    ]);
    expect(s.ratio).toBeCloseTo(0.21);
    expect(s.level).toBe('ok');
    now = at('2026-12-16T09:00:00');
    expect(u.summary(10_000).total).toBe(0);
    expect(u.summary(10_000).week.at(-2)?.total).toBe(2100);
  });

  it('한도 단계: 70% 주의, 100% 초과, 0이면 한도 없음', () => {
    expect(levelFor(100, 69)).toBe('ok');
    expect(levelFor(100, 70)).toBe('warn');
    expect(levelFor(100, 100)).toBe('over');
    expect(levelFor(0, 999_999)).toBe('none');
  });

  it('모의(추정) 값이 섞이면 표시하고, 비정상 값은 무시한다', () => {
    const u = new UsageLedger({ now: () => at('2026-12-15T10:00:00') });
    u.add('a1', NaN, -5, false);
    u.add('a1', 0, 0, true);
    expect(u.summary(0).estimated).toBe(false);
    u.add('a1', 10.9, 5, true);
    expect(u.summary(0)).toMatchObject({ total: 15, estimated: true, level: 'none', ratio: 0 });
  });

  it('저장·복원: 손상된 값은 걸러 내고 오래된 날은 정리한다', () => {
    const clock = { now: () => at('2026-12-15T10:00:00') };
    const u = new UsageLedger(clock);
    u.add('haedeun', 10, 20, false);
    const json = JSON.parse(JSON.stringify(u.toJSON()));
    json.days['2026-12-14'] = { input: 'x', output: -3, estimated: 1, byAgent: { '../evil': { input: 9, output: 9 }, ok1: { input: 5, output: 5 } } };
    json.days['bad-key'] = { input: 1, output: 1 };
    const v = new UsageLedger(clock);
    v.load(json);
    const s = v.summary(0);
    expect(s.total).toBe(30);
    const y = v.toJSON().days['2026-12-14']!;
    expect(y.input).toBe(0);
    expect(Object.keys(y.byAgent)).toEqual(['ok1']);
    expect(v.toJSON().days['bad-key']).toBeUndefined();
    const many = new UsageLedger({ now: () => at('2026-12-15T10:00:00') });
    for (let i = 0; i < 50; i++) many.load({ days: Object.fromEntries(Array.from({ length: 50 }, (_, k) => [dayKey(at('2026-11-01T00:00:00') + k * 86_400_000), { input: 1, output: 1, estimated: false, byAgent: {} }])) });
    expect(Object.keys(many.toJSON().days).length).toBe(35);
  });
});
