/**
 * 업무 집계 — 사무실 이름표, '오늘의 작업', 운영 관제가 모두 이 함수로 센다 (화면마다 숫자가 달라지지 않게).
 */
import type { Task, TaskStep } from './types';

export type WorkGroup = 'check' | 'doing' | 'waiting' | 'done';

export const isCancelled = (t: Task): boolean => t.status === 'failed' && t.steps.some((s) => s.note === '취소됨');

export function groupOf(t: Task): WorkGroup {
  if (t.status === 'done' || isCancelled(t)) return 'done';
  if (t.status === 'todo') return 'waiting';
  if (t.status === 'doing' || t.status === 'review') return 'doing';
  return 'check'; // 승인 대기 · 막힘 · 멈춤 · 실패
}

/** 지금 차례인 단계 */
export const currentStep = (t: Task): TaskStep | undefined => t.steps.find((s) => s.status !== 'done');

/** 대기줄 순서: 급한 일 먼저, 그다음 정해 둔 순서(없으면 접수 순서) */
export function compareQueue(a: Task, b: Task): number {
  return Number(b.urgent ?? false) - Number(a.urgent ?? false) || (a.queueAt ?? a.createdAt) - (b.queueAt ?? b.createdAt) || a.id.localeCompare(b.id);
}

export interface AgentLoad {
  doing: number;
  waiting: number;
  check: number;
  /** 이름표에 보일 업무 제목 (진행 중 → 확인 → 대기 순서로 하나) */
  title: string;
  /** '확인'을 눌렀을 때 열 업무 */
  checkTaskId?: string;
}

/** 이름표에 써도 되는 제목 — 학생 정보가 든 업무는 제목을 숨긴다 (화면을 다른 사람이 볼 수 있다) */
export const publicTitle = (t: Task): string => (t.sensitivity >= 2 ? '학생 정보 업무' : t.title);

export function workloads(tasks: readonly Task[]): Record<string, AgentLoad> {
  const out: Record<string, AgentLoad> = {};
  const rank: Record<string, number> = {};
  for (const t of [...tasks].sort(compareQueue)) {
    const g = groupOf(t);
    const step = currentStep(t);
    if (g === 'done' || !step) continue;
    const l = (out[step.agentId] ??= { doing: 0, waiting: 0, check: 0, title: '' });
    l[g] += 1;
    if (g === 'check') l.checkTaskId ??= t.id;
    const r = g === 'doing' ? 3 : g === 'check' ? 2 : 1;
    if (r > (rank[step.agentId] ?? 0)) {
      rank[step.agentId] = r;
      l.title = publicTitle(t);
    }
  }
  return out;
}

export interface OpsSummary {
  /** 오늘 끝낸 업무 */
  doneToday: number;
  /** 최근 7일에 끝낸 업무의 평균 작업 시간(분). 기다린 시간은 빼고 작성·검수만 센다. 없으면 null */
  avgMinutes: number | null;
  /** 최근 7일에 검수에서 돌아와 다시 쓴 업무 비율(0~1). 없으면 null */
  rewriteRate: number | null;
  /** 위 두 값을 계산한 업무 수 */
  sample: number;
  doing: number;
  waiting: number;
  check: Task[];
}

export function opsSummary(tasks: readonly Task[], now: number): OpsSummary {
  const day = new Date(now);
  const midnight = new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime();
  const done = tasks.filter((t) => t.status === 'done');
  const recent = done.filter((t) => t.updatedAt >= now - 7 * 86_400_000);
  const minutes = recent.map((t) =>
    t.steps.filter((s) => (s.key === 'execute' || s.key === 'review') && s.startedAt && s.endedAt && s.endedAt >= s.startedAt).reduce((n, s) => n + (s.endedAt! - s.startedAt!) / 60_000, 0),
  );
  const rewritten = recent.filter((t) => t.steps.some((s) => s.key === 'execute' && s.attempts - 1 - (s.steers ?? 0) > 0)).length;
  const count = (g: WorkGroup) => tasks.filter((t) => groupOf(t) === g).length;
  return {
    doneToday: done.filter((t) => t.updatedAt >= midnight).length,
    avgMinutes: minutes.length ? minutes.reduce((a, b) => a + b, 0) / minutes.length : null,
    rewriteRate: recent.length ? rewritten / recent.length : null,
    sample: recent.length,
    doing: count('doing'),
    waiting: count('waiting'),
    check: tasks.filter((t) => groupOf(t) === 'check').sort((a, b) => a.updatedAt - b.updatedAt),
  };
}
