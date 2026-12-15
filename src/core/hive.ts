/**
 * 메일박스(hive) — 에이전트는 자기 outbox에 쓰고, 앱이 수신자의 inbox로 전달한다.
 * (Munder Difflin의 outbox→inbox 방식을 단순 파일 구조로 차용. 전달은 앱만 수행한다.)
 */
import type { Storage } from './storage';
import { MessageSchema, type Message, type MessageType, type StaffroomEvent } from './types';
import { Emitter, UserError, randomId, type Clock } from './util';

const ID_RE = /^[a-z0-9-]{2,24}$/;
const base = (agentId: string) => `hive/agents/${agentId}`;

export interface SendInput {
  thread: string;
  from: string;
  to: string;
  type: MessageType;
  body: string;
}

export class Hive {
  private recentMsgs: Message[] = [];

  constructor(
    private storage: Storage,
    private clock: Clock,
    private emitter: Emitter<StaffroomEvent>,
  ) {}

  async send(input: SendInput): Promise<Message> {
    if (!ID_RE.test(input.from) || !ID_RE.test(input.to)) throw new UserError('잘못된 에이전트 ID입니다.');
    const msg: Message = {
      id: randomId('M'),
      thread: input.thread,
      from: input.from,
      to: input.to,
      type: input.type,
      body: input.body.slice(0, 20000),
      ts: this.clock.now(),
      read: false,
    };
    const outbox = `${base(msg.from)}/outbox/${msg.id}.json`;
    await this.storage.write(outbox, JSON.stringify(msg));
    await this.route(outbox);
    return msg;
  }

  /** outbox 파일 하나를 수신자의 inbox로 옮긴다. 형식이 잘못된 파일은 버린다. */
  async route(outboxPath: string): Promise<Message | null> {
    const raw = await this.storage.read(outboxPath);
    if (raw === null) return null;
    let msg: Message | null = null;
    try {
      const r = MessageSchema.safeParse(JSON.parse(raw));
      if (r.success && ID_RE.test(r.data.to)) msg = r.data;
    } catch {
      /* 손상된 파일 */
    }
    if (!msg) {
      await this.storage.remove(outboxPath);
      return null;
    }
    await this.storage.write(`${base(msg.to)}/inbox/${msg.id}.json`, JSON.stringify(msg));
    await this.storage.remove(outboxPath);
    this.recentMsgs.push(msg);
    if (this.recentMsgs.length > 200) this.recentMsgs.shift();
    this.emitter.emit({ type: 'message', message: msg });
    return msg;
  }

  /** 비정상 종료로 outbox에 남은 메시지를 다시 전달한다 */
  async routePending(): Promise<number> {
    const files = (await this.storage.list('hive/agents')).filter((p) => /\/outbox\/[^/]+\.json$/.test(p));
    let n = 0;
    for (const f of files) if (await this.route(f)) n++;
    return n;
  }

  async inbox(agentId: string): Promise<Message[]> {
    if (!ID_RE.test(agentId)) return [];
    const files = (await this.storage.list(`${base(agentId)}/inbox`)).filter((p) => p.endsWith('.json'));
    const out: Message[] = [];
    for (const f of files) {
      const raw = await this.storage.read(f);
      if (!raw) continue;
      try {
        const r = MessageSchema.safeParse(JSON.parse(raw));
        if (r.success) out.push(r.data);
      } catch {
        /* 무시 */
      }
    }
    return out.sort((a, b) => a.ts - b.ts);
  }

  async markRead(agentId: string, messageId: string): Promise<void> {
    const path = `${base(agentId)}/inbox/${messageId}.json`;
    const raw = await this.storage.read(path);
    if (!raw) return;
    try {
      const r = MessageSchema.safeParse(JSON.parse(raw));
      if (r.success) await this.storage.write(path, JSON.stringify({ ...r.data, read: true }));
    } catch {
      /* 무시 */
    }
  }

  async loadRecent(limit = 100): Promise<void> {
    const files = (await this.storage.list('hive/agents')).filter((p) => /\/inbox\/[^/]+\.json$/.test(p));
    const all: Message[] = [];
    for (const f of files) {
      const raw = await this.storage.read(f);
      if (!raw) continue;
      try {
        const r = MessageSchema.safeParse(JSON.parse(raw));
        if (r.success) all.push(r.data);
      } catch {
        /* 무시 */
      }
    }
    this.recentMsgs = all.sort((a, b) => a.ts - b.ts).slice(-limit);
  }

  recent(n = 100): Message[] {
    return this.recentMsgs.slice(-n);
  }
}
