/**
 * 토큰 사용량 장부 — 앱이 엔진으로부터 보고받은 토큰을 하루 단위로 모은다.
 *
 * ⚠ 앱이 직접 센 값이다. 구독·API 요금제의 실제 사용량(캐시 읽기 토큰 포함 등)과 다를 수 있고,
 *   모의 엔진은 글자 수로 어림한 값(estimated)이다. 화면에도 그렇게 표시한다.
 */
import type { UsageSummary } from './types';
import type { Clock } from './util';

interface Counter {
  input: number;
  output: number;
}
interface DayRecord extends Counter {
  estimated: boolean;
  byAgent: Record<string, Counter>;
}
export type UsageJson = { version: 1; days: Record<string, DayRecord> };

const KEEP_DAYS = 35;

export function dayKey(ts: number): string {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);

export function levelFor(budget: number, total: number): UsageSummary['level'] {
  if (budget <= 0) return 'none';
  const r = total / budget;
  return r >= 1 ? 'over' : r >= 0.7 ? 'warn' : 'ok';
}

export class UsageLedger {
  private days = new Map<string, DayRecord>();

  constructor(private readonly clock: Clock) {}

  load(raw: unknown): void {
    this.days.clear();
    if (!raw || typeof raw !== 'object') return;
    const days = (raw as { days?: unknown }).days;
    if (!days || typeof days !== 'object') return;
    for (const [k, v] of Object.entries(days as Record<string, unknown>)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(k) || !v || typeof v !== 'object') continue;
      const r = v as Partial<DayRecord>;
      const byAgent: Record<string, Counter> = {};
      for (const [id, c] of Object.entries(r.byAgent ?? {})) {
        if (/^[a-z0-9-]{2,24}$/.test(id) && c && typeof c === 'object') byAgent[id] = { input: num((c as Counter).input), output: num((c as Counter).output) };
      }
      this.days.set(k, { input: num(r.input), output: num(r.output), estimated: r.estimated === true, byAgent });
    }
  }

  toJSON(): UsageJson {
    const keys = [...this.days.keys()].sort().slice(-KEEP_DAYS);
    return { version: 1, days: Object.fromEntries(keys.map((k) => [k, this.days.get(k)!])) };
  }

  /** 토큰을 기록한다. 0이면 아무것도 하지 않는다. */
  add(agentId: string, input: number, output: number, estimated: boolean): void {
    const i = num(input);
    const o = num(output);
    if (i + o === 0) return;
    const key = dayKey(this.clock.now());
    const day = this.days.get(key) ?? { input: 0, output: 0, estimated: false, byAgent: {} };
    day.input += i;
    day.output += o;
    day.estimated = day.estimated || estimated;
    const a = day.byAgent[agentId] ?? { input: 0, output: 0 };
    a.input += i;
    a.output += o;
    day.byAgent[agentId] = a;
    this.days.set(key, day);
  }

  todayTotal(): number {
    const d = this.days.get(dayKey(this.clock.now()));
    return d ? d.input + d.output : 0;
  }

  summary(budget: number): UsageSummary {
    const now = this.clock.now();
    const key = dayKey(now);
    const d = this.days.get(key);
    const input = d?.input ?? 0;
    const output = d?.output ?? 0;
    const total = input + output;
    const week: UsageSummary['week'] = [];
    for (let i = 6; i >= 0; i--) {
      const k = dayKey(now - i * 86_400_000);
      const r = this.days.get(k);
      week.push({ date: k, total: r ? r.input + r.output : 0 });
    }
    return {
      date: key,
      input,
      output,
      total,
      budget,
      ratio: budget > 0 ? total / budget : 0,
      level: levelFor(budget, total),
      estimated: d?.estimated ?? false,
      byAgent: Object.entries(d?.byAgent ?? {})
        .map(([agentId, c]) => ({ agentId, total: c.input + c.output }))
        .sort((a, b) => b.total - a.total),
      week,
    };
  }
}
