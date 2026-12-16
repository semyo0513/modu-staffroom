import { chmodSync, copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { EngineEvent, EngineRequest } from '../src/core/engines/types';
import { DEFAULT_AGENTS } from '../src/core/agents';
import { ClaudeCliEngine } from '../src/main/claude-cli-engine';

const isWin = process.platform === 'win32';
const hostPlatform: NodeJS.Platform = isWin ? 'win32' : 'linux';
let dir: string;
let bin: string;
let logFile: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'fake-claude-'));
  if (isWin) {
    // 윈도우는 셔뱅 스크립트를 바로 실행할 수 없으므로, npm 설치본과 같은 방식의 claude.cmd 래퍼를 둔다.
    copyFileSync(join(__dirname, 'fixtures', 'fake-claude.mjs'), join(dir, 'fake-claude.mjs'));
    bin = join(dir, 'claude.cmd');
    writeFileSync(bin, '@node "%~dp0fake-claude.mjs" %*\r\n');
  } else {
    bin = join(dir, 'claude');
    copyFileSync(join(__dirname, 'fixtures', 'fake-claude.mjs'), bin);
    chmodSync(bin, 0o755);
  }
  logFile = join(dir, 'calls.jsonl');
  process.env.FAKE_LOG = logFile;
  process.env.FAKE_AUTH = join(dir, 'auth.flag');
});
afterAll(() => {
  delete process.env.FAKE_LOG;
  delete process.env.FAKE_AUTH;
  rmSync(dir, { recursive: true, force: true });
});

const lastCall = () => {
  const lines = readFileSync(logFile, 'utf-8').trim().split('\n');
  return JSON.parse(lines[lines.length - 1]) as { argv: string[]; stdin: string; pid: number };
};

const req = (over: Partial<EngineRequest> = {}): EngineRequest => ({
  agent: DEFAULT_AGENTS[0],
  taskId: 't1',
  system: '당신은 해든입니다.',
  prompt: '## 업무 요청\n[학생001] 성적을 분석해줘',
  sensitivity: 2,
  cwd: dir,
  ...over,
});
const engine = (extra: Partial<ConstructorParameters<typeof ClaudeCliEngine>[0]> = {}) => new ClaudeCliEngine({ getBin: () => bin, platform: hostPlatform, ...extra });

describe('ClaudeCliEngine (가짜 CLI)', () => {
  it('결과 텍스트·토큰·세션을 돌려주고 이벤트를 발행한다', async () => {
    const events: EngineEvent[] = [];
    const r = await engine().run(req({ onEvent: (e) => events.push(e) }));
    expect(r.text).toContain('표를 만들었어요');
    expect(r.usage.outputTokens).toBe(21);
    expect(r.sessionId).toBe('sess-fake-0001');
    expect(events.some((e) => e.type === 'tool' && e.name === 'Read')).toBe(true);
    expect(events.some((e) => e.type === 'status')).toBe(true);
  });

  it('업무 내용은 표준 입력으로만 보내고 명령줄에는 고정 안내문과 읽기 전용 도구만 쓴다', async () => {
    const hostile = '"; rm -rf / & echo %PATH% | calc ^ `x` $(y)';
    await engine().run(req({ prompt: hostile }));
    const c = lastCall();
    expect(c.stdin).toContain(hostile);
    expect(c.stdin).toContain('당신은 해든입니다.');
    expect(c.argv.join(' ')).not.toContain('rm -rf');
    expect(c.argv).toContain('--allowedTools');
    expect(c.argv[c.argv.indexOf('--allowedTools') + 1]).toBe('Read,Glob,Grep');
    expect(c.argv.join(' ')).not.toMatch(/Write|Edit|Bash/);
    expect(c.argv).toContain('--output-format');
    expect(c.argv).toContain('--verbose');
  });

  it('모델·세션 값을 검증하고 통과한 값만 전달한다', async () => {
    await expect(engine().run(req({ model: 'x; calc' }))).rejects.toThrow('모델');
    await expect(engine().run(req({ sessionId: '../../etc' }))).rejects.toThrow('세션');
    await engine().run(req({ model: 'claude-sonnet-4-5', sessionId: 'abcd1234-ef56' }));
    const c = lastCall();
    expect(c.argv[c.argv.indexOf('--model') + 1]).toBe('claude-sonnet-4-5');
    expect(c.argv[c.argv.indexOf('--resume') + 1]).toBe('abcd1234-ef56');
  });

  it('취소하면 프로세스를 종료하고 오류로 끝난다', async () => {
    const ac = new AbortController();
    const p = engine().run(req({ prompt: '[FAKE:hang]', signal: ac.signal }));
    setTimeout(() => ac.abort(), 400);
    await expect(p).rejects.toThrow('취소');
    const pid = lastCall().pid;
    await new Promise((r) => setTimeout(r, 400));
    expect(() => process.kill(pid, 0)).toThrow(); // 이미 종료됨
  });

  it('응답 제한 시간을 넘기면 중단한다', async () => {
    await expect(engine({ hardTimeoutMs: 500 }).run(req({ prompt: '[FAKE:hang]' }))).rejects.toThrow('시간');
  });

  it('출력이 너무 크면 중단한다', async () => {
    await expect(engine().run(req({ prompt: '[FAKE:big]' }))).rejects.toThrow('너무 커서');
  }, 20_000);

  it('비정상 종료와 CLI가 알려준 오류를 사용자 문장으로 바꾼다', async () => {
    await expect(engine().run(req({ prompt: '[FAKE:fail]' }))).rejects.toThrow(/코드 3.*not logged in/);
    await expect(engine().run(req({ prompt: '[FAKE:error]' }))).rejects.toThrow('로그인이 필요합니다.');
  });

  it('available(): 있으면 ok, 없으면 안내 문구', async () => {
    expect((await engine().available()).ok).toBe(true);
    const r = await new ClaudeCliEngine({ getBin: () => join(dir, 'nope', isWin ? 'claude.cmd' : 'claude'), platform: hostPlatform }).available();
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('찾을 수 없');
  });

  it('윈도우 .cmd 경로에 셸 메타문자가 있으면 실행하지 않는다', async () => {
    const e = new ClaudeCliEngine({ getBin: () => 'C:\\a&b\\claude.cmd', platform: 'win32' });
    await expect(e.run(req())).rejects.toThrow('사용할 수 없는 문자');
    expect((await e.available()).ok).toBe(false);
  });

  it('작업 폴더가 없으면 실행하지 않고, 대체 폴더가 있으면 거기서 실행한다', async () => {
    const e = engine();
    await expect(e.run(req({ cwd: undefined }))).rejects.toThrow('작업 폴더');
    const ok = await engine({ getFallbackCwd: async () => dir }).run(req({ cwd: undefined }));
    expect(ok.text).toContain('결과');
  });

  it('engine 정보: 외부 전송 엔진으로 표시된다', () => {
    expect(engine().isExternal()).toBe(true);
  });
});

describe('Claude 계정 로그인 (가짜 CLI)', () => {
  it('로그인 전 상태 → 로그인 시작(주소 노출) → 코드 붙여넣기 → 연결됨. 이메일·조직은 돌려주지 않는다', async () => {
    const e = engine();
    const before = await e.account();
    expect(before).toMatchObject({ installed: true, loggedIn: false, login: { pending: false } });

    const started = await e.startLogin();
    expect(started.login.pending).toBe(true);
    expect(started.login.url).toMatch(/^https:\/\/claude\.com\/cai\/oauth\/authorize/);
    expect(e.pendingLoginUrl()).toBe(started.login.url);

    await e.sendLoginCode('GOOD-CODE-123');
    let after = await e.account();
    for (let i = 0; i < 20 && after.login.pending; i++) {
      await new Promise((r) => setTimeout(r, 200));
      after = await e.account();
    }
    expect(after).toMatchObject({ installed: true, loggedIn: true, method: 'claude.ai', plan: 'pro', login: { pending: false, error: null } });
    expect(JSON.stringify(after)).not.toMatch(/secret@example|비밀 조직/);
  }, 20_000);

  it('로그인을 취소하면 진행 중 상태가 풀린다', async () => {
    const e = engine();
    await e.startLogin();
    const r = await e.cancelLogin();
    expect(r.login.pending).toBe(false);
    await expect(e.sendLoginCode('GOOD-CODE-123')).rejects.toThrow('진행 중인 로그인');
  }, 20_000);

  it('Claude Code가 없으면 installed=false', async () => {
    const r = await new ClaudeCliEngine({ getBin: () => join(dir, 'nope', isWin ? 'claude.cmd' : 'claude'), platform: hostPlatform }).account();
    expect(r).toMatchObject({ installed: false, loggedIn: false });
  });
});
