import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_AGENTS } from '../src/core/agents';
import { EngineRegistry } from '../src/core/engines/registry';
import type { EngineEvent, EngineRequest } from '../src/core/engines/types';
import { CODEX_DISABLED, CodexEngine } from '../src/main/codex-engine';

const isWin = process.platform === 'win32';
let dir: string;
let bin: string;
let work: string;
let log: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'fake-codex-'));
  work = join(dir, 'work');
  mkdirSync(work);
  log = join(dir, 'calls.jsonl');
  const src = join(__dirname, 'fixtures', 'fake-codex.mjs');
  if (isWin) {
    copyFileSync(src, join(dir, 'fake-codex.mjs'));
    bin = join(dir, 'codex.cmd');
    writeFileSync(bin, '@node "%~dp0fake-codex.mjs" %*\r\n');
  } else {
    bin = join(dir, 'codex');
    copyFileSync(src, bin);
    chmodSync(bin, 0o755);
  }
  process.env.FAKE_CODEX_LOG = log;
});
afterEach(() => delete process.env.FAKE_CODEX_MODE);
afterAll(() => {
  delete process.env.FAKE_CODEX_LOG;
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const engine = (over = {}) => new CodexEngine({ getCwd: async () => work, bin, ...over });
const req = (over: Partial<EngineRequest> = {}): EngineRequest => ({ agent: DEFAULT_AGENTS[0]!, taskId: 't', system: '지침', prompt: '업무', sensitivity: 0, cwd: dir, ...over });
const last = () => JSON.parse(readFileSync(log, 'utf-8').trim().split('\n').pop()!) as { argv: string[]; stdin: string; cwd: string };

describe('CodexEngine (가짜 CLI)', () => {
  it('최종 답만 결과로 쓰고, 캐시를 뺀 토큰을 센다. 세션은 남기지 않는다', async () => {
    const events: EngineEvent[] = [];
    const r = await engine().run(req({ onEvent: (e) => events.push(e) }));
    expect(r.text).toBe('# 안내문\n한글 결과');
    expect(r.usage).toEqual({ inputTokens: 40, outputTokens: 20, cacheReadTokens: 60 });
    expect(r.sessionId).toBeUndefined();
    expect(events).toContainEqual({ type: 'tokens', input: 40, output: 20, cacheRead: 60 });
  });

  it('업무 내용은 표준 입력으로만 보내고, 위험한 도구는 모두 끄고, 업무 폴더가 아닌 빈 폴더에서 돈다', async () => {
    const hostile = '"; calc & echo %PATH% | `x` $(y) 한글';
    await engine().run(req({ prompt: hostile }));
    const c = last();
    expect(c.stdin).toContain(hostile);
    expect(c.argv.join(' ')).not.toContain('calc');
    expect(c.argv.at(-1)).toBe('-');
    for (const f of CODEX_DISABLED) expect(c.argv[c.argv.indexOf(f) - 1]).toBe('--disable');
    for (const f of ['shell_tool', 'code_mode_host', 'apps', 'plugins', 'computer_use']) expect(c.argv).toContain(f);
    for (const f of ['--ephemeral', '--ignore-user-config', 'read-only', 'approval_policy=never']) expect(c.argv).toContain(f);
    expect(c.argv.join(' ')).not.toMatch(/dangerously|full-access|workspace-write|--trust/);
    expect(c.cwd.endsWith('work')).toBe(true);
  });

  it('모델 이름은 검증한 것만 넘긴다', async () => {
    await expect(engine().run(req({ model: '--trust' }))).rejects.toThrow('모델 이름');
    await expect(engine().run(req({ model: 'a & calc' }))).rejects.toThrow('모델 이름');
    await engine().run(req({ model: 'gpt-x.1' }));
    expect(last().argv).toEqual(expect.arrayContaining(['--model', 'gpt-x.1']));
  });

  it('꺼 둔 도구가 나타나면 바로 멈추고 결과를 버린다', async () => {
    process.env.FAKE_CODEX_MODE = 'tool';
    await expect(engine().run(req())).rejects.toThrow('허용하지 않은 도구');
  });

  it.each([
    ['oldversion', '안전 설정을 적용할 수 없어'],
    ['fail', 'Codex 오류: usage limit'],
  ])('실패 이유를 구별해 알린다: %s', async (mode, msg) => {
    process.env.FAKE_CODEX_MODE = mode;
    await expect(engine().run(req())).rejects.toThrow(msg);
  });

  it('시간이 넘으면 멈춘다', async () => {
    process.env.FAKE_CODEX_MODE = 'hang';
    await expect(engine({ hardTimeoutMs: 1000 }).run(req())).rejects.toThrow('시간이 너무 길어');
  });

  it('취소하면 멈춘다', async () => {
    process.env.FAKE_CODEX_MODE = 'hang';
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 500);
    await expect(engine().run(req({ signal: ac.signal }))).rejects.toThrow('취소');
  });

  it('작업 폴더를 정하지 못하면 실행하지 않는다', async () => {
    await expect(engine({ getCwd: async () => null }).run(req())).rejects.toThrow('작업 폴더');
  });

  it('상태: 사용 가능 / 로그인 필요 / 설치 안 됨', async () => {
    expect(await engine().available()).toEqual({ ok: true });
    process.env.FAKE_CODEX_MODE = 'nologin';
    expect((await engine().available()).reason).toContain('codex login');
    expect((await engine({ bin: join(dir, 'none.cmd') }).available()).reason).toContain('설치되어 있지');
  });

  it.runIf(isWin)('윈도우: PATH와 npm 폴더에서 찾고, 없으면 설치 안내를 준다', async () => {
    expect(await engine({ bin: undefined, env: { PATH: `C:\\none;${dir}` } }).available()).toEqual({ ok: true });
    mkdirSync(join(dir, 'npm'), { recursive: true });
    for (const f of ['codex.cmd', 'fake-codex.mjs']) copyFileSync(join(dir, f), join(dir, 'npm', f));
    expect(existsSync(join(dir, 'npm', 'codex.cmd'))).toBe(true);
    expect(await engine({ bin: undefined, env: { PATH: '', APPDATA: dir } }).available()).toEqual({ ok: true });
    expect((await engine({ bin: undefined, env: { PATH: '.;C:\\none' } }).available()).reason).toContain('설치되어 있지');
  });

  it('외부 전송 차단 모드에서는 학생 정보 업무를 맡지 않는다', async () => {
    const reg = new EngineRegistry();
    reg.register(engine());
    const settings = { demoMode: false, defaultEngine: 'codex' as const, offlineMode: true };
    expect(await reg.resolve({ preferred: null, settings, sensitivity: 2 })).toHaveProperty('error');
    expect(await reg.resolve({ preferred: null, settings, sensitivity: 0 })).toHaveProperty('engine');
  });
});
