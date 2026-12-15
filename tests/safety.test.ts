import { describe, expect, it } from 'vitest';
import { CircuitBreaker, SafetyGate } from '../src/core/safety';

const agent = (perms: ('L0' | 'L1' | 'L2' | 'L3')[]) => ({ id: 'x-agent', name: '테스트', permissions: perms });
const gate = (offline = false) => new SafetyGate(() => ({ offlineMode: offline }));

describe('SafetyGate', () => {
  it('인증정보(등급 3)는 항상 거부', () => {
    expect(gate().check({ agent: agent(['L0', 'L1']), kind: 'read', summary: '', sensitivity: 3 }).decision).toBe('deny');
  });
  it('폴더 밖 경로는 거부', () => {
    expect(gate().check({ agent: agent(['L0', 'L1']), kind: 'write', path: '../x', summary: '', sensitivity: 0 }).decision).toBe('deny');
    expect(gate().check({ agent: agent(['L0', 'L1']), kind: 'write', path: 'outputs/a.md', summary: '', sensitivity: 0 }).decision).toBe('allow');
  });
  it('학생 정보 + 외부 엔진: 비식별 안 됐으면 거부, 차단 모드면 항상 거부', () => {
    const a = agent(['L0', 'L1']);
    const base = { agent: a, kind: 'write' as const, path: 'o/a.md', summary: '', sensitivity: 2 as const, engineExternal: true };
    expect(gate().check({ ...base, deidentified: false }).decision).toBe('deny');
    expect(gate().check({ ...base, deidentified: true }).decision).toBe('allow');
    expect(gate(true).check({ ...base, deidentified: true }).decision).toBe('deny');
    expect(gate(true).check({ ...base, deidentified: true, engineExternal: false }).decision).toBe('allow');
  });
  it('외부 쓰기는 항상 승인 필요(L1 없으면 거부)', () => {
    expect(gate().check({ agent: agent(['L0', 'L1']), kind: 'external_write', summary: '', sensitivity: 1 }).decision).toBe('needs_approval');
    expect(gate().check({ agent: agent(['L0']), kind: 'external_write', summary: '', sensitivity: 1 }).decision).toBe('deny');
    // L3를 보유해도 승인 없이 통과되지 않는다
    expect(gate().check({ agent: agent(['L0', 'L1', 'L3']), kind: 'external_write', summary: '', sensitivity: 1 }).decision).toBe('needs_approval');
  });
  it('외부 읽기는 최초 1회 허용 후 통과', () => {
    const g = gate();
    const req = { agent: agent(['L0', 'L2']), kind: 'external_read' as const, target: 'site', summary: '', sensitivity: 0 as const };
    expect(g.check(req).decision).toBe('needs_approval');
    g.grant('x-agent', 'site');
    expect(g.check(req).decision).toBe('allow');
    expect(g.check({ ...req, agent: agent(['L0']) }).decision).toBe('deny');
  });
});

describe('CircuitBreaker', () => {
  const clock = (() => {
    let t = 0;
    return { now: () => t, advance: (ms: number) => (t += ms) };
  })();
  it('토큰·시간·오류·반복 한도에서 멈춘다', () => {
    const b = new CircuitBreaker({ maxTokens: 100, maxMinutes: 1 }, clock);
    expect(b.check().tripped).toBe(false);
    b.addTokens(101);
    expect(b.check().reason).toBe('tokens');

    const c = new CircuitBreaker({ maxTokens: 1e9, maxMinutes: 1 }, clock);
    clock.advance(61_000);
    expect(c.check().reason).toBe('time');

    const d = new CircuitBreaker({ maxTokens: 1e9, maxMinutes: 100 }, clock);
    d.recordError();
    d.recordError();
    d.recordError();
    expect(d.check().reason).toBe('errors');
    d.recordSuccess();
    expect(d.check().tripped).toBe(false);

    const e = new CircuitBreaker({ maxTokens: 1e9, maxMinutes: 100 }, clock);
    for (let i = 0; i < 4; i++) e.recordOutput('같은 출력');
    expect(e.check().reason).toBe('loop');
  });
});
