/** 에이전트 경력 — 끝까지 마친 업무 수로 정한다. 숫자로 평가하지 않고 "함께한 시간"을 보여 주는 장식이다. */
import type { Task } from './types';

export interface AgentLevel {
  name: '새내기' | '든든' | '베테랑' | '명예부장';
  /** 마친 업무 수 */
  done: number;
  /** 다음 단계까지 남은 업무 수 (마지막 단계면 null) */
  next: number | null;
}

const STEPS: { min: number; name: AgentLevel['name'] }[] = [
  { min: 25, name: '명예부장' },
  { min: 10, name: '베테랑' },
  { min: 3, name: '든든' },
  { min: 0, name: '새내기' },
];

/** 이 에이전트가 단계를 하나라도 맡았고, 업무가 끝까지 마무리된 건수 */
export function doneCount(tasks: readonly Pick<Task, 'status' | 'steps'>[], agentId: string): number {
  return tasks.filter((t) => t.status === 'done' && t.steps.some((s) => s.agentId === agentId)).length;
}

export function levelFor(done: number): AgentLevel {
  const n = Math.max(0, Math.floor(done));
  const cur = STEPS.find((s) => n >= s.min)!;
  const idx = STEPS.indexOf(cur);
  const upper = idx > 0 ? STEPS[idx - 1]! : null;
  return { name: cur.name, done: n, next: upper ? upper.min - n : null };
}
