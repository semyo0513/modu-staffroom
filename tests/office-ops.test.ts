import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENTS } from '../src/core/agents';
import { DEFAULT_DEPARTMENTS, departmentOf } from '../src/core/departments';
import type { EngineRequest, EngineResult } from '../src/core/engines/types';
import { RECIPES } from '../src/core/recipes';
import { MemoryStorage } from '../src/core/storage';
import type { Task } from '../src/core/types';
import { WorkQueue } from '../src/core/work-queue';
import { groupOf, opsSummary, workloads } from '../src/core/workload';
import { computeLayout, seatIn } from '../src/renderer/office/layout';
import { SpyEngine, makeOrch } from './helpers';

const tick = () => new Promise((r) => setTimeout(r, 5));

/** open()을 부를 때까지 붙잡아 두는 엔진 — 대기줄 상태를 확실히 만든다 */
class GateEngine extends SpyEngine {
  active = 0;
  peak = 0;
  order: string[] = [];
  private gate: Promise<void>;
  open!: () => void;
  constructor() {
    super({ stepDelayMs: 0 });
    this.gate = new Promise((r) => (this.open = r));
  }
  override async run(req: EngineRequest): Promise<EngineResult> {
    this.active += 1;
    this.peak = Math.max(this.peak, this.active);
    this.order.push(req.prompt);
    try {
      await this.gate;
      return await super.run(req);
    } finally {
      this.active -= 1;
    }
  }
}
const ask = (n: string) => ({ text: `${n} 가정통신문 초안을 써줘`, agentId: 'narae' });

describe('부서', () => {
  it('실제 학교 부서명이 기본이고, 기본 직원과 작업 가이드가 모두 있는 부서를 가리킨다', () => {
    expect(DEFAULT_DEPARTMENTS.map((d) => d.name)).toEqual(['교무기획부', '과정평가부', '교육연구부', '학생생활부', '진로진학부', '행정실']);
    for (const a of DEFAULT_AGENTS) expect(DEFAULT_DEPARTMENTS.some((d) => d.id === departmentOf(a, DEFAULT_DEPARTMENTS))).toBe(true);
    for (const d of DEFAULT_DEPARTMENTS) expect(RECIPES.some((r) => r.dept === d.id), d.name).toBe(true);
    expect(departmentOf({ id: 'x', deptId: '없는부서' }, DEFAULT_DEPARTMENTS)).toBe('affairs');
  });

  it('이름을 바꾸고 직원을 옮기면 다시 켜도 남고, 직원이 있는 부서는 지울 수 없다', async () => {
    const storage = new MemoryStorage();
    const a = makeOrch({ storage });
    await a.orch.init();
    await a.orch.saveDepartments(DEFAULT_DEPARTMENTS.map((d) => (d.id === 'student' ? { ...d, name: '인성안전부' } : d)));
    await a.orch.updateAgent('narae', { deptId: 'student' });
    const c = await a.orch.createAgent({ name: '진로쌤', role: '진학 상담', skills: [], systemPrompt: '진로와 진학 자료를 정리합니다.', avatar: DEFAULT_AGENTS[0]!.avatar, deptId: 'career' });
    await expect(a.orch.saveDepartments(DEFAULT_DEPARTMENTS.filter((d) => d.id !== 'student'))).rejects.toThrow(/나래/);
    await expect(a.orch.saveDepartments([])).rejects.toThrow();
    await expect(a.orch.saveDepartments([{ id: 'aa', name: '교무부' }, { id: 'bb', name: '교무부' }])).rejects.toThrow(/같은 이름/);
    await expect(a.orch.updateAgent('narae', { deptId: 'nowhere' })).rejects.toThrow(/부서/);
    await a.orch.flush();
    const b = makeOrch({ storage });
    await b.orch.init();
    const snap = await b.orch.getSnapshot();
    expect(snap.departments.find((d) => d.id === 'student')!.name).toBe('인성안전부');
    expect(snap.agents.find((x) => x.id === 'narae')!.deptId).toBe('student');
    expect(snap.agents.find((x) => x.id === c.id)!.deptId).toBe('career');
    // 빈 부서(행정실)는 지울 수 있다
    expect((await b.orch.saveDepartments(snap.departments.filter((d) => d.id !== 'office'))).length).toBe(5);
  });

  it('예전 버전이 저장한 파일(부서·동시 처리 설정 없음)도 그대로 열린다', async () => {
    const storage = new MemoryStorage();
    const a = makeOrch({ storage });
    await a.orch.init();
    await a.orch.updateAgent('narae', { name: '나래쌤' });
    await a.orch.updateSettings({ reviewRounds: 1 });
    await a.orch.submitTask(ask('체험학습'));
    await a.orch.whenIdle();
    let stripped = 0;
    for (const f of await storage.list('config')) {
      const j = JSON.parse((await storage.read(f)) ?? 'null');
      if (j && typeof j === 'object' && 'maxConcurrent' in j) {
        delete j.maxConcurrent;
        stripped++;
        await storage.write(f, JSON.stringify(j));
      }
    }
    expect(stripped).toBe(1);
    const b = makeOrch({ storage });
    await b.orch.init();
    const snap = await b.orch.getSnapshot();
    expect(snap.settings).toMatchObject({ maxConcurrent: 3, reviewRounds: 1 });
    expect(snap.departments).toEqual(DEFAULT_DEPARTMENTS);
    expect(snap.agents.find((x) => x.id === 'narae')!.name).toBe('나래쌤');
    expect(snap.tasks).toHaveLength(1);
  });

  it('방 배치: 책상이 방 안에 있고 서로 겹치지 않는다 (부서 1~9개, 최대 12명)', () => {
    for (let n = 1; n <= 9; n++)
      for (const big of [0, 2, 6, 12]) {
        const L = computeLayout(Array.from({ length: n }, (_, i) => ({ id: `d${i}`, name: `${i}`, count: i === 0 ? big : 1 })));
        const all = L.rooms.flatMap((r) => r.desks.map((d) => ({ d, r })));
        for (const { d, r } of all) {
          expect(d.x - 85 >= r.x && d.x + 85 <= r.x + r.w, `${n}/${big} 가로`).toBe(true);
          expect(d.y + 88 <= r.y + r.h, `${n}/${big} 세로`).toBe(true);
        }
        all.forEach((p, i) => all.slice(i + 1).forEach((q) => expect(Math.abs(p.d.x - q.d.x) >= 175 || Math.abs(p.d.y - q.d.y) >= 200).toBe(true)));
        if (big) expect(new Set(Array.from({ length: big }, (_, k) => JSON.stringify(seatIn(L, L.rooms[0]!, k).desk))).size).toBe(big);
      }
  });
});

describe('대기줄', () => {
  it('직원마다 한 번에 하나, 전체는 제한만큼만 돌고 대화는 제한을 받지 않는다', async () => {
    let running = 0;
    let peak = 0;
    const done: string[] = [];
    let limit = 2;
    const q = new WorkQueue(() => limit, (a, b) => a.localeCompare(b));
    const job = (id: string) => async () => {
      peak = Math.max(peak, ++running);
      await tick();
      running--;
      done.push(id);
    };
    const jobs = ['1', '2', '3', '4', '5'].map((id) => q.run(`agent${id}`, id, job(id)));
    let chatted = false;
    await q.run('other', null, async () => void (chatted = done.length === 0));
    await Promise.all(jobs);
    expect(chatted).toBe(true);
    expect(peak).toBe(2);
    expect(done).toHaveLength(5);
    limit = 0; // 잘못된 값이어도 멈추지 않는다
    await q.run('a', '9', job('9'));
    await expect(q.run('a', '10', async () => Promise.reject(new Error('실패')))).rejects.toThrow('실패');
    await q.run('a', '11', job('11')); // 실패 뒤에도 자리가 풀린다
    expect(done).toContain('11');
  });

  it('업무 여러 개를 맡겨도 동시 처리 수를 지키고, 늘리면 바로 더 돈다', async () => {
    const e = new GateEngine();
    const o = makeOrch({ engine: e, initialSettings: { maxConcurrent: 1 } });
    await o.orch.init();
    for (const id of ['narae', 'boram', 'garam', 'daon']) await o.orch.submitTask({ text: '안내문 초안을 써줘', agentId: id });
    await tick();
    expect(e.active).toBe(1);
    await o.orch.updateSettings({ maxConcurrent: 3 });
    await tick();
    expect(e.active).toBe(3);
    e.open();
    await o.orch.whenIdle();
    expect(e.peak).toBe(3);
    expect((await o.orch.getSnapshot()).tasks.every((t) => t.status === 'done')).toBe(true);
  });

  it('순서 바꾸기와 급한 표시대로 처리한다', async () => {
    const e = new GateEngine();
    const o = makeOrch({ engine: e });
    await o.orch.init();
    const t: Task[] = [];
    for (const n of ['가나', '다라', '마바', '사아']) t.push(await o.orch.submitTask(ask(n)));
    await tick();
    await o.orch.arrangeTask(t[3]!.id, { kind: 'urgent', on: true });
    await o.orch.arrangeTask(t[2]!.id, { kind: 'move', dir: 'up' });
    await expect(o.orch.arrangeTask(t[0]!.id, { kind: 'move', dir: 'up' })).rejects.toThrow(/기다리는/);
    await expect(o.orch.arrangeTask(t[1]!.id, { kind: 'move', dir: 'left' } as never)).rejects.toThrow();
    e.open();
    await o.orch.whenIdle();
    const first = ['가나', '다라', '마바', '사아'].map((n) => ({ n, i: e.order.findIndex((p) => p.includes(n)) })).sort((a, b) => a.i - b.i);
    expect(first.map((x) => x.n)).toEqual(['가나', '사아', '마바', '다라']);
  });

  it('시작 전 업무를 다른 직원에게 넘기면 그 직원이 한 번만 처리하고, 검수 담당에게는 넘길 수 없다', async () => {
    const e = new GateEngine();
    const o = makeOrch({ engine: e });
    await o.orch.init();
    const a = await o.orch.submitTask(ask('가나'));
    const b = await o.orch.submitTask(ask('다라'));
    await tick();
    await expect(o.orch.arrangeTask(b.id, { kind: 'assign', agentId: 'hangyeol' })).rejects.toThrow(/검수/);
    await expect(o.orch.arrangeTask(a.id, { kind: 'assign', agentId: 'boram' })).rejects.toThrow();
    await o.orch.arrangeTask(b.id, { kind: 'assign', agentId: 'boram' });
    await tick();
    expect(e.active).toBe(2);
    e.open();
    await o.orch.whenIdle();
    const done = o.orch.getTask(b.id)!;
    expect(done.status).toBe('done');
    expect(done.steps[0]!.agentId).toBe('boram');
    expect(e.order.filter((p) => p.includes('다라')).length).toBe(done.steps[0]!.attempts);
    await expect(o.orch.arrangeTask(b.id, { kind: 'urgent', on: true })).rejects.toThrow(/끝난/);
  });

  it('기다리는 업무를 취소하거나 멈추면 실행되지 않고, 이어서 진행하면 끝난다', async () => {
    const e = new GateEngine();
    const o = makeOrch({ engine: e });
    await o.orch.init();
    await o.orch.submitTask(ask('가나'));
    const b = await o.orch.submitTask(ask('다라'));
    const c = await o.orch.submitTask(ask('마바'));
    await tick();
    await o.orch.cancelTask(b.id);
    await o.orch.holdTask(c.id, true);
    await tick();
    expect(o.orch.getTask(c.id)!.paused).toBe(true); // 앞 일이 끝나기를 기다리지 않고 바로 멈춘다
    e.open();
    await o.orch.whenIdle();
    expect(e.order.some((p) => p.includes('다라') || p.includes('마바'))).toBe(false);
    await o.orch.holdTask(c.id, false);
    await o.orch.whenIdle();
    expect(o.orch.getTask(c.id)!.status).toBe('done');
  });
});

describe('업무 집계', () => {
  it('이름표 숫자의 합이 업무 보드의 끝나지 않은 업무 수와 같고, 학생 정보 업무의 제목은 숨긴다', async () => {
    const e = new GateEngine();
    const o = makeOrch({ engine: e });
    await o.orch.init();
    for (let i = 0; i < 12; i++) await o.orch.submitTask({ text: `${i}번째 안내문 초안을 써줘`, agentId: ['narae', 'boram', 'garam', 'daon'][i % 4] });
    await o.orch.submitTask({ text: '김민수 학생 010-1234-5678 상담 기록을 정리해줘', agentId: 'haedeun' });
    await tick();
    const { tasks } = await o.orch.getSnapshot();
    const loads = workloads(tasks);
    const sum = Object.values(loads).reduce((n, l) => n + l.doing + l.waiting + l.check, 0);
    expect(sum).toBe(tasks.filter((t) => t.status !== 'done').length);
    expect(sum).toBe(13);
    expect(loads.haedeun!.title).toBe('학생 정보 업무');
    e.open();
    await o.orch.whenIdle();
    const after = (await o.orch.getSnapshot()).tasks;
    const ops = opsSummary(after, Date.now());
    expect(ops.doing + ops.waiting + ops.check.length).toBe(after.filter((t) => groupOf(t) !== 'done').length);
    expect(ops.doneToday).toBe(after.filter((t) => t.status === 'done').length);
  });

  it('평균 시간은 작성·검수 시간만, 다시 쓴 비율은 교사 지시로 다시 쓴 것을 빼고 센다', () => {
    const now = Date.now();
    const mk = (id: string, attempts: number, steers: number): Task =>
      ({ id, status: 'done', createdAt: 0, updatedAt: now, sensitivity: 0, title: id, steps: [
        { key: 'execute', status: 'done', attempts, steers, agentId: 'a', startedAt: 1000, endedAt: 121_000 },
        { key: 'approval', status: 'done', attempts: 0, agentId: 'a', startedAt: 1000, endedAt: 9_000_000 },
      ] }) as unknown as Task;
    const s = opsSummary([mk('a', 1, 0), mk('b', 2, 1), mk('c', 2, 0), mk('d', 1, 0)], now);
    expect(s).toMatchObject({ doneToday: 4, avgMinutes: 2, rewriteRate: 0.25, sample: 4 });
    expect(opsSummary([], now)).toMatchObject({ avgMinutes: null, rewriteRate: null });
  });
});
