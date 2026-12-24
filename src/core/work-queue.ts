/**
 * 대기줄 — 한 에이전트는 한 번에 한 가지 일만 하고, 앱 전체에서 동시에 도는 일의 수도 제한한다.
 * 순서는 자리가 날 때마다 새로 비교하므로, 기다리는 동안 급한 일로 바꾸거나 순서를 바꾸면 바로 반영된다.
 */
interface Waiter {
  agentId: string;
  /** 업무 id. 대화는 null */
  taskId: string | null;
  seq: number;
  start(): void;
  skip(): void;
}

export class WorkQueue {
  private waiting: Waiter[] = [];
  private busy = new Set<string>();
  private running = 0;
  private seq = 0;

  constructor(
    /** 동시에 돌릴 수 있는 업무 수 */
    private readonly limit: () => number,
    /** 두 업무 중 먼저 할 것 (음수면 a 먼저) */
    private readonly compare: (a: string, b: string) => number,
  ) {}

  /**
   * 차례가 되면 fn을 실행한다. 대화(taskId=null)는 교사가 기다리고 있으므로 업무보다 먼저, 전체 제한과 상관없이 돌린다.
   * 기다리는 동안 requeue(taskId)가 불리면 fn을 실행하지 않고 false로 끝난다 (부른 쪽이 상태를 다시 보고 판단한다).
   */
  run<T>(agentId: string, taskId: string | null, fn: () => Promise<T>): Promise<T | false> {
    return new Promise<T | false>((resolve, reject) => {
      this.waiting.push({
        agentId,
        taskId,
        seq: this.seq++,
        start: () => {
          this.busy.add(agentId);
          if (taskId) this.running += 1;
          void (async () => fn())()
            .then(resolve, reject)
            .finally(() => {
              this.busy.delete(agentId);
              if (taskId) this.running -= 1;
              this.pump();
            });
        },
        skip: () => resolve(false),
      });
      this.pump();
    });
  }

  /** 기다리던 업무를 줄에서 뺀다. 이미 돌고 있으면 아무 일도 하지 않는다 */
  requeue(taskId: string): void {
    const out = this.waiting.filter((w) => w.taskId === taskId);
    this.waiting = this.waiting.filter((w) => w.taskId !== taskId);
    for (const w of out) w.skip();
  }

  /** 제한이 바뀌었을 때 다시 살펴본다 */
  pump(): void {
    for (;;) {
      const room = this.running < Math.max(1, this.limit());
      const next = this.waiting
        .filter((w) => !this.busy.has(w.agentId) && (w.taskId === null || room))
        .sort((a, b) => {
          if (a.taskId === null || b.taskId === null) return Number(b.taskId === null) - Number(a.taskId === null) || a.seq - b.seq;
          return this.compare(a.taskId, b.taskId) || a.seq - b.seq;
        })[0];
      if (!next) return;
      this.waiting.splice(this.waiting.indexOf(next), 1);
      next.start();
    }
  }
}
