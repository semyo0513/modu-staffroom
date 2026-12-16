/**
 * 예약 작업(트리거) — 정해진 요일·시각에 아침 브리핑을 만들거나 업무를 접수한다.
 * 시계는 오케스트레이터가 1분마다 tick()으로 돌린다(데스크톱은 트레이에 남아 있는 동안 계속).
 * 놓친 예약(컴퓨터가 꺼져 있던 시간)은 같은 날 3시간 안이면 늦게라도 한 번 돌린다.
 */
import { z } from 'zod';

export const TriggerKindSchema = z.enum(['briefing', 'task']);
export type TriggerKind = z.infer<typeof TriggerKindSchema>;

export const TriggerSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9-]{2,32}$/),
    name: z.string().trim().min(1, '이름을 입력해 주세요.').max(30, '이름은 30자 이하로 입력해 주세요.'),
    kind: TriggerKindSchema,
    /** 24시간 "HH:MM" */
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, '시각은 08:30처럼 입력해 주세요.'),
    /** 0=일요일 … 6=토요일 */
    days: z.array(z.number().int().min(0).max(6)).min(1, '요일을 하나 이상 골라 주세요.').max(7),
    /** kind=task일 때 접수할 요청문 */
    text: z.string().trim().max(2000).optional(),
    agentId: z.string().regex(/^[a-z0-9-]{2,24}$/).optional(),
    enabled: z.boolean(),
    /** 마지막으로 돌린 시각 (ms) */
    lastRun: z.number().optional(),
  })
  .strict()
  .refine((t) => t.kind !== 'task' || (t.text ?? '').length >= 2, { message: '예약 업무의 요청문을 입력해 주세요.' });
export type Trigger = z.infer<typeof TriggerSchema>;

export const TriggerInputSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9-]{2,32}$/).optional(),
    name: z.string().max(30),
    kind: TriggerKindSchema,
    time: z.string().max(5),
    days: z.array(z.number().int().min(0).max(6)).max(7),
    text: z.string().max(2000).optional(),
    agentId: z.string().regex(/^[a-z0-9-]{2,24}$/).optional(),
    enabled: z.boolean(),
  })
  .strict();
export type TriggerInput = z.infer<typeof TriggerInputSchema>;

export const MAX_TRIGGERS = 20;
/** 놓친 예약을 늦게라도 돌리는 한도 */
export const CATCH_UP_MS = 3 * 60 * 60_000;

export const DEFAULT_TRIGGERS: Trigger[] = [
  { id: 'morning-brief', name: '아침 브리핑', kind: 'briefing', time: '08:30', days: [1, 2, 3, 4, 5], enabled: true },
  {
    id: 'weekly-wrap',
    name: '금요일 주간 정리',
    kind: 'task',
    time: '15:30',
    days: [5],
    text: '이번 주에 처리한 업무와 아직 끝나지 않은 업무를 정리하고, 다음 주에 챙길 일을 목록으로 만들어 줘. 업무 보드에 없는 일정은 지어내지 말고 "확인 필요"로 표시해 줘.',
    agentId: 'haedeun',
    enabled: false,
  },
];

export const DAY_NAMES = ['일', '월', '화', '수', '목', '금', '토'];

/** 그날의 예약 시각 (ms) */
export function scheduledAt(t: Pick<Trigger, 'time'>, day: Date): number {
  const [h, m] = t.time.split(':').map(Number);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), h ?? 0, m ?? 0, 0, 0).getTime();
}

/** 지금 돌려야 하는가: 오늘이 예약 요일이고, 예약 시각이 지났고(3시간 이내), 오늘 그 시각 이후로 돌린 적이 없음 */
export function isDue(t: Trigger, now: number): boolean {
  if (!t.enabled) return false;
  const d = new Date(now);
  if (!t.days.includes(d.getDay())) return false;
  const at = scheduledAt(t, d);
  if (now < at || now - at > CATCH_UP_MS) return false;
  return !(t.lastRun !== undefined && t.lastRun >= at);
}

/** 다음 예약 시각 (꺼져 있으면 null) */
export function nextRun(t: Trigger, now: number): number | null {
  if (!t.enabled) return null;
  const base = new Date(now);
  for (let i = 0; i < 8; i++) {
    const day = new Date(base.getFullYear(), base.getMonth(), base.getDate() + i);
    if (!t.days.includes(day.getDay())) continue;
    const at = scheduledAt(t, day);
    if (at > now || isDue(t, now)) return at;
  }
  return null;
}

/** 화면에 보이는 예약 (다음 실행 시각과 기본 예약 여부 포함) */
export type TriggerView = Trigger & { next: number | null; builtin: boolean };
