import { describe, expect, it } from 'vitest';
import { doneCount, levelFor } from '../src/core/levels';

describe('에이전트 경력', () => {
  it('마친 업무 수에 따라 단계가 오른다', () => {
    expect(levelFor(0)).toEqual({ name: '새내기', done: 0, next: 3 });
    expect(levelFor(2).name).toBe('새내기');
    expect(levelFor(3)).toEqual({ name: '든든', done: 3, next: 7 });
    expect(levelFor(9).name).toBe('든든');
    expect(levelFor(10).name).toBe('베테랑');
    expect(levelFor(24).next).toBe(1);
    expect(levelFor(25)).toEqual({ name: '명예부장', done: 25, next: null });
    expect(levelFor(-5).done).toBe(0);
    expect(levelFor(3.9).done).toBe(3);
  });

  it('끝까지 마친 업무만 세고, 같은 업무를 두 번 세지 않는다', () => {
    const step = (agentId: string) => ({ agentId }) as never;
    const tasks = [
      { status: 'done', steps: [step('a'), step('b'), step('a')] },
      { status: 'done', steps: [step('b')] },
      { status: 'failed', steps: [step('a')] },
      { status: 'blocked', steps: [step('a')] },
    ] as never;
    expect(doneCount(tasks, 'a')).toBe(1);
    expect(doneCount(tasks, 'b')).toBe(2);
    expect(doneCount(tasks, 'zzz')).toBe(0);
  });
});
