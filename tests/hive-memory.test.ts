import { describe, expect, it } from 'vitest';
import { Hive } from '../src/core/hive';
import { MemoryService } from '../src/core/memory';
import { MemoryStorage } from '../src/core/storage';
import type { StaffroomEvent } from '../src/core/types';
import { Emitter, systemClock } from '../src/core/util';

describe('Hive', () => {
  it('outbox → inbox로 전달하고 이벤트를 발행한다', async () => {
    const st = new MemoryStorage();
    const em = new Emitter<StaffroomEvent>();
    const seen: StaffroomEvent[] = [];
    em.on((e) => seen.push(e));
    const hive = new Hive(st, systemClock, em);
    const m = await hive.send({ thread: 'T1', from: 'narae', to: 'hangyeol', type: 'handoff', body: '검수 부탁' });
    expect((await hive.inbox('hangyeol')).map((x) => x.id)).toEqual([m.id]);
    expect(await st.list('hive/agents/narae/outbox')).toEqual([]);
    expect(seen.some((e) => e.type === 'message')).toBe(true);
  });
  it('잘못된 ID·손상된 outbox 파일을 거부/폐기한다', async () => {
    const st = new MemoryStorage();
    const hive = new Hive(st, systemClock, new Emitter());
    await expect(hive.send({ thread: 't', from: '../x', to: 'narae', type: 'request', body: '' })).rejects.toThrow();
    await st.write('hive/agents/narae/outbox/bad.json', '{not json');
    expect(await hive.routePending()).toBe(0);
    expect(await st.list('hive/agents/narae/outbox')).toEqual([]);
  });
  it('재시작 후 남은 outbox를 다시 전달한다', async () => {
    const st = new MemoryStorage();
    const hive = new Hive(st, systemClock, new Emitter());
    const msg = { id: 'M-1', thread: 'T', from: 'narae', to: 'boram', type: 'request', body: 'hi', ts: 1, read: false };
    await st.write('hive/agents/narae/outbox/M-1.json', JSON.stringify(msg));
    expect(await hive.routePending()).toBe(1);
    expect((await hive.inbox('boram')).length).toBe(1);
  });
});

describe('MemoryService', () => {
  it('저장 시 개인정보를 제거하고, 관련 항목을 검색한다', async () => {
    const st = new MemoryStorage();
    const mem = new MemoryService(st, systemClock);
    await mem.seed();
    await mem.append('boram', '평가', '말하기 수행평가 채점 기준표를 만들었다. 연락처 010-1111-2222');
    const files = await st.list('hive/agents/boram/memory');
    expect(files.length).toBe(1);
    expect(await st.read(files[0]!)).not.toMatch(/1111/);
    expect(await mem.contextFor('boram', '말하기 수행평가 기준표')).toMatch(/채점 기준표/);
    expect(await mem.contextFor('boram', '전혀 다른 주제의 질문입니다')).toBe('');
  });
});
