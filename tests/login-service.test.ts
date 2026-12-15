import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LoginService, type LoginDeps } from '../src/main/login-service';
import type { LoginProgress } from '../src/core/types';
import { FAST, FakeSession } from './helpers/fake-page';

let dir = '';
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'login-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function setup(over: Partial<LoginDeps> & { password?: string | null; session?: () => FakeSession } = {}) {
  const events: LoginProgress[] = [];
  const sessions: FakeSession[] = [];
  const reads: string[] = [];
  const deps: LoginDeps = {
    file: join(dir, 'login.json'),
    platform: 'win32',
    secrets: { get: async (n) => (reads.push(n), over.password === undefined ? 'pw-secret-1' : over.password) },
    cipherAvailable: () => true,
    openWindow: () => {
      const s = over.session ? over.session() : new FakeSession();
      sessions.push(s);
      return s;
    },
    agentState: async () => ({ installed: true, running: true }),
    certNames: async () => ['홍길동'],
    emit: (p) => events.push(p),
    timeouts: FAST,
    ...over,
  };
  return { svc: new LoginService(deps), events, sessions, reads };
}

const CFG = { region: 'gne', certName: '홍길동' };

describe('LoginService', () => {
  it('Windows가 아니거나 보안 저장소가 없으면 쓸 수 없다고 이유를 알린다', async () => {
    const mac = setup({ platform: 'darwin' });
    const st = await mac.svc.status(false);
    expect(st.available).toBe(false);
    expect(st.reason).toMatch(/Windows/);
    expect(st.agent).toBeNull();
    await expect(mac.svc.launch('portal')).rejects.toThrow(/Windows/);
    const nocipher = setup({ cipherAvailable: () => false });
    expect((await nocipher.svc.status(false)).reason).toMatch(/보안 저장소/);
  });

  it('설정을 저장·검증하고 다시 불러온다 (암호는 파일에 없다)', async () => {
    const a = setup();
    await expect(a.svc.save({ region: 'xx', certName: '홍길동' })).rejects.toThrow();
    await expect(a.svc.save({ region: 'gne', certName: '' })).rejects.toThrow(/인증서 이름/);
    await a.svc.save(CFG);
    const raw = await readFile(join(dir, 'login.json'), 'utf-8');
    expect(JSON.parse(raw)).toEqual({ ...CFG, passwordSuspect: false });
    expect(raw).not.toMatch(/pw-secret/);
    const b = setup();
    await b.svc.load();
    const st = await b.svc.status(true);
    expect(st).toMatchObject({ available: true, hasPassword: true, config: CFG, certNames: ['홍길동'], agent: { installed: true, running: true } });
    expect(st.urls?.portal).toBe('https://gne.eduptl.kr/');
  });

  it('설정 없이 시작하면 안내 문장으로 거절한다', async () => {
    const a = setup();
    await expect(a.svc.launch('neis')).rejects.toThrow(/먼저 지역과 인증서/);
  });

  it('로그인 성공: 진행 상황을 알리고, 암호는 한 번만 꺼내며, 어떤 알림에도 암호가 없다', async () => {
    const a = setup();
    await a.svc.save(CFG);
    const r = await a.svc.launch('portal');
    expect(r.state).toBe('done');
    expect(a.reads).toEqual(['certPassword']);
    expect(a.sessions[0]!.typed).toEqual(['pw-secret-1']);
    expect(a.sessions[0]!.released).toBe(true);
    expect(a.events.at(-1)).toMatchObject({ target: 'portal', state: 'done' });
    expect(a.events[0]).toMatchObject({ state: 'running' });
    expect(JSON.stringify(a.events)).not.toContain('pw-secret-1');
    expect(JSON.stringify(a.events)).not.toContain('홍길동');
  });

  it('이미 열린 창이 있으면 새로 로그인하지 않고 앞으로 가져온다', async () => {
    const a = setup();
    await a.svc.save(CFG);
    await a.svc.launch('portal');
    const again = await a.svc.launch('portal');
    expect(again.message).toMatch(/앞으로/);
    expect(a.sessions).toHaveLength(1);
    expect(a.sessions[0]!.focused).toBe(1);
    expect(a.sessions[0]!.typed).toHaveLength(1);
  });

  it('동시에 두 사이트를 로그인하지 않는다', async () => {
    const a = setup();
    await a.svc.save(CFG);
    const first = a.svc.launch('portal');
    await expect(a.svc.launch('neis')).rejects.toThrow(/진행 중/);
    await first;
  });

  it('암호 오류 알림이 뜨면 이후 자동 입력을 쉰다 — 암호를 다시 저장하면 풀린다', async () => {
    const a = setup({ session: () => Object.assign(new FakeSession(), { afterEnter: 'badpw' as const }) });
    await a.svc.save(CFG);
    const r = await a.svc.launch('portal');
    expect(r).toMatchObject({ state: 'failed', badPassword: true });
    expect(a.sessions[0]!.closedByService).toBe(false); // 사람이 보고 판단하도록 창은 둔다
    expect((await a.svc.status(true)).passwordSuspect).toBe(true);
    expect(JSON.parse(await readFile(join(dir, 'login.json'), 'utf-8')).passwordSuspect).toBe(true);

    a.sessions[0]!.alive = false;
    const second = await a.svc.launch('portal');
    expect(second.state).toBe('manual');
    expect(a.sessions[1]!.typed).toEqual([]); // 두 번째 시도에는 암호를 넣지 않았다
    expect(a.reads).toEqual(['certPassword']);

    await a.svc.passwordChanged();
    expect((await a.svc.status(true)).passwordSuspect).toBe(false);
  });

  it('접속 실패(예외)는 failed 로 알리고 창을 닫는다', async () => {
    const a = setup({
      session: () => {
        const s = new FakeSession();
        s.goto = async () => {
          throw new (class UserError extends Error {})('x');
        };
        return s;
      },
    });
    await a.svc.save(CFG);
    const r = await a.svc.launch('neis');
    expect(r.state).toBe('failed');
    expect(a.sessions[0]!.closedByService).toBe(true);
    expect(a.events.at(-1)).toMatchObject({ state: 'failed' });
  });

  it('암호가 저장돼 있지 않으면 사람에게 넘긴다 (manual)', async () => {
    const a = setup({ password: null });
    await a.svc.save(CFG);
    const r = await a.svc.launch('portal');
    expect(r.state).toBe('manual');
    expect(a.sessions[0]!.typed).toEqual([]);
    expect(a.events.at(-1)).toMatchObject({ state: 'manual' });
  });
});
