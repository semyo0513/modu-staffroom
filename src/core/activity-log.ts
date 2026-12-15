/**
 * 활동 기록 — 추가만 가능한 jsonl 로그.
 * 개인정보 값 자체는 기록하지 않고 "접근 여부(piiAccess)"만 표시한다.
 */
import type { Storage } from './storage';
import { ActivityEntrySchema, type ActivityEntry, type StaffroomEvent } from './types';
import { Emitter, type Clock } from './util';

export interface LogInput {
  actor: string;
  event: string;
  detail: string;
  taskId?: string;
  piiAccess?: boolean;
  level?: ActivityEntry['level'];
}

const LOG_PATH = 'logs/activity.jsonl';

export class ActivityLog {
  private entries: ActivityEntry[] = [];
  private seq = 0;

  constructor(
    private storage: Storage,
    private clock: Clock,
    private emitter: Emitter<StaffroomEvent>,
    private max = 1000,
  ) {}

  async load(): Promise<void> {
    const raw = await this.storage.read(LOG_PATH);
    if (!raw) return;
    const parsed: ActivityEntry[] = [];
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue;
      try {
        const r = ActivityEntrySchema.safeParse(JSON.parse(line));
        if (r.success) parsed.push(r.data);
      } catch {
        /* 손상된 줄은 건너뛴다 */
      }
    }
    this.entries = parsed.slice(-this.max);
  }

  async add(input: LogInput): Promise<ActivityEntry> {
    const entry: ActivityEntry = {
      id: `L-${this.clock.now().toString(36)}-${(this.seq++).toString(36)}`,
      ts: this.clock.now(),
      actor: input.actor,
      event: input.event,
      detail: input.detail.slice(0, 500),
      taskId: input.taskId,
      piiAccess: input.piiAccess ?? false,
      level: input.level ?? 'info',
    };
    this.entries.push(entry);
    if (this.entries.length > this.max) this.entries.splice(0, this.entries.length - this.max);
    this.emitter.emit({ type: 'log', entry });
    try {
      await this.storage.append(LOG_PATH, JSON.stringify(entry) + '\n');
    } catch (e) {
      // 기록 실패가 업무 흐름을 막으면 안 된다
      console.error('[ActivityLog] 저장 실패', e);
    }
    return entry;
  }

  recent(n = 300): ActivityEntry[] {
    return this.entries.slice(-n);
  }
}
