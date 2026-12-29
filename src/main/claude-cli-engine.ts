/**
 * Claude Code 헤드리스 엔진 (Electron 메인 전용).
 *
 * 호출 방식: `claude -p "<고정 안내문>" --output-format stream-json --verbose --allowedTools Read,Glob,Grep`
 *   - 실제 업무 지시(역할 지침 + 요청 + 첨부)는 **표준 입력**으로 보낸다.
 *     → 윈도우 .cmd 실행 시 셸을 거치더라도 사용자 입력이 명령줄에 들어가지 않는다(명령 주입 방지).
 *   - 도구는 읽기 전용(Read, Glob, Grep)만 허용한다. 파일은 앱이 결과 텍스트를 받아 직접 저장한다(최소 권한).
 *     헤드리스에서는 허용 목록에 없는 도구가 승인 없이 거부된다.
 *
 *   - `--include-partial-messages`(실시간 글자), `--setting-sources project --strict-mcp-config`(교사 개인 훅·MCP 제외)를 함께 쓴다.
 *
 * 검증 상태: stream-json 줄 형태와 위 옵션은 실제 CLI(v2.1.x)로 확인했다(2026-12). 세부 필드는 방어적으로 읽는다.
 */
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import type { ClaudeAccount } from '../core/api';
import { isAbsolute } from 'node:path';
import type { Engine, EngineRequest, EngineResult } from '../core/engines/types';
import { createClaudeState, ingestClaudeLine, toolLabel } from '../core/engines/claude-parser';
import { UserError } from '../core/util';

const FIXED_PROMPT = '표준 입력으로 전달되는 업무 지시를 수행하고 결과 문서를 마크다운 본문으로만 답하세요.';
const MODEL_RE = /^[a-zA-Z0-9._:-]{1,80}$/;
const SESSION_RE = /^[a-zA-Z0-9-]{8,64}$/;
/** 셸(cmd.exe)을 거칠 때 위험한 문자 — 실행 파일 경로에 있으면 거부한다 */
export const SHELL_UNSAFE = /["%&|<>^`;$!\r\n]/;
const MAX_STDOUT = 8 * 1024 * 1024;
/** 로그인 주소로 열어도 되는 곳 — Anthropic 공식 도메인만 */
const LOGIN_URL_RE = /^https:\/\/(claude\.com|claude\.ai|console\.anthropic\.com|platform\.claude\.com)\/[^\s]*$/;
const LOGIN_TIMEOUT_MS = 10 * 60_000;
const HARD_TIMEOUT_MS = 10 * 60_000;

interface Launch {
  cmd: string;
  shell: boolean;
}

export interface ClaudeCliOptions {
  getBin: () => string;
  /** 요청에 작업 폴더가 없을 때(예: 잡담) 쓸 안전한 빈 폴더. 없으면 실행하지 않는다 — 앱 설치 폴더 등에서 실행되는 일을 막는다. */
  getFallbackCwd?: () => Promise<string | null>;
  platform?: NodeJS.Platform;
  hardTimeoutMs?: number;
}

export class ClaudeCliEngine implements Engine {
  readonly id = 'claude-cli' as const;
  readonly label = 'Claude Code';
  private readonly platform: NodeJS.Platform;
  private readonly hardTimeoutMs: number;

  constructor(private readonly opts: ClaudeCliOptions) {
    this.platform = opts.platform ?? process.platform;
    this.hardTimeoutMs = opts.hardTimeoutMs ?? HARD_TIMEOUT_MS;
  }

  isExternal(): boolean {
    return true; // 요청 내용이 Anthropic 서버로 전송된다
  }

  /** 시도해 볼 실행 방법 목록 — 윈도우에서 npm 설치본은 claude.cmd(셸 필요)다. */
  private candidates(): Launch[] {
    const bin = this.opts.getBin();
    const hasExt = /\.(cmd|bat|exe)$/i.test(bin);
    if (this.platform !== 'win32') return [{ cmd: bin, shell: false }];
    if (/\.(cmd|bat)$/i.test(bin)) return [{ cmd: bin, shell: true }];
    if (hasExt) return [{ cmd: bin, shell: false }];
    return [
      { cmd: bin, shell: false },
      { cmd: `${bin}.cmd`, shell: true },
    ];
  }

  private spawnOne(l: Launch, args: string[], cwd?: string): ChildProcess {
    if (l.shell) {
      if (SHELL_UNSAFE.test(l.cmd)) throw new Error('Claude 실행 파일 경로에 사용할 수 없는 문자가 있습니다.');
      // 인자는 모두 이 파일의 상수 또는 검증을 통과한 값이다. 그래도 전부 따옴표로 감싼다.
      return spawn(`"${l.cmd}"`, args.map((a) => `"${a}"`), { shell: true, cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    }
    return spawn(l.cmd, args, { cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  }

  async available(): Promise<{ ok: boolean; reason?: string }> {
    for (const l of this.candidates()) {
      const r = await new Promise<{ ok: boolean; reason?: string; enoent?: boolean }>((resolve) => {
        try {
          if (l.shell && SHELL_UNSAFE.test(l.cmd)) return resolve({ ok: false, reason: '실행 파일 경로에 사용할 수 없는 문자가 있습니다.' });
          const notFound = { ok: false, enoent: true, reason: 'Claude Code가 설치되어 있지 않거나 경로를 찾을 수 없습니다.' };
          // 셸(cmd.exe)을 거치면 파일이 없어도 ENOENT가 아니라 종료 코드(1 또는 9009)로 끝나므로 먼저 확인한다.
          if (l.shell && isAbsolute(l.cmd) && !existsSync(l.cmd)) return resolve(notFound);
          const done = (err: { code?: string | number | null } | null): void => {
            if (!err) return resolve({ ok: true });
            if (err.code === 'ENOENT' || (l.shell && err.code === 9009)) return resolve(notFound);
            resolve({ ok: false, reason: 'Claude Code를 실행하지 못했습니다. 설치 상태와 로그인을 확인하세요.' });
          };
          if (l.shell) execFile(`"${l.cmd}"`, ['--version'], { shell: true, timeout: 8000, windowsHide: true }, (e) => done(e));
          else execFile(l.cmd, ['--version'], { timeout: 8000, windowsHide: true }, (e) => done(e));
        } catch {
          resolve({ ok: false, reason: 'Claude Code를 실행하지 못했습니다.' });
        }
      });
      if (r.ok) return { ok: true };
      if (!r.enoent) return { ok: false, reason: r.reason };
    }
    return { ok: false, reason: 'Claude Code가 설치되어 있지 않거나 경로를 찾을 수 없습니다. 설정에서 실행 파일 이름을 확인하세요.' };
  }

  /* ───────── Claude 계정 로그인 (claude auth) ───────── */

  private loginProc: ChildProcess | null = null;
  private loginUrl: string | null = null;
  private loginError: string | null = null;

  /** 짧은 명령(auth status 등)을 돌려 표준 출력을 받는다. 실행 파일이 없으면 enoent. */
  private async runShort(args: string[], timeoutMs: number): Promise<{ enoent: boolean; code: number | null; stdout: string }> {
    for (const l of this.candidates()) {
      if (l.shell && isAbsolute(l.cmd) && !existsSync(l.cmd)) continue;
      const r = await new Promise<{ enoent: boolean; code: number | null; stdout: string }>((resolve) => {
        let child: ChildProcess;
        try {
          child = this.spawnOne(l, args, homedir());
        } catch {
          return resolve({ enoent: true, code: null, stdout: '' });
        }
        let out = '';
        const timer = setTimeout(() => this.killTree(child), timeoutMs);
        child.stdout?.setEncoding('utf-8');
        child.stdout?.on('data', (c: string) => {
          if (out.length < 64 * 1024) out += c;
        });
        child.stdin?.end();
        child.on('error', (e: NodeJS.ErrnoException) => {
          clearTimeout(timer);
          resolve({ enoent: e.code === 'ENOENT', code: null, stdout: '' });
        });
        child.on('close', (code) => {
          clearTimeout(timer);
          resolve({ enoent: l.shell && code === 9009, code, stdout: out });
        });
      });
      if (!r.enoent) return r;
    }
    return { enoent: true, code: null, stdout: '' };
  }

  private loginState(): ClaudeAccount['login'] {
    return { pending: !!this.loginProc, url: this.loginUrl, error: this.loginError };
  }

  /** 계정 연결 상태. 이메일·조직 이름은 읽어도 돌려주지 않는다. */
  async account(): Promise<ClaudeAccount> {
    const r = await this.runShort(['auth', 'status', '--json'], 15_000);
    if (r.enoent) return { installed: false, loggedIn: false, method: '', plan: '', login: this.loginState() };
    let loggedIn = false;
    let method = '';
    let plan = '';
    try {
      const j = JSON.parse(r.stdout.slice(r.stdout.indexOf('{'))) as { loggedIn?: unknown; authMethod?: unknown; subscriptionType?: unknown };
      loggedIn = j.loggedIn === true;
      method = typeof j.authMethod === 'string' ? j.authMethod.slice(0, 30) : '';
      plan = typeof j.subscriptionType === 'string' ? j.subscriptionType.slice(0, 30) : '';
    } catch {
      /* 오래된 Claude Code — 상태를 읽지 못함 */
    }
    return { installed: true, loggedIn, method, plan, login: this.loginState() };
  }

  /**
   * 브라우저에서 claude.ai 로그인을 시작한다 (`claude auth login --claudeai`, 구독 계정).
   * Claude Code가 기본 브라우저를 열고, 로그인이 끝나면 스스로 종료한다. 이 앱은 암호·토큰을 보지 않는다.
   */
  async startLogin(): Promise<ClaudeAccount> {
    if (this.loginProc) return this.account();
    this.loginUrl = null;
    this.loginError = null;
    let child: ChildProcess | null = null;
    for (const l of this.candidates()) {
      if (l.shell && isAbsolute(l.cmd) && !existsSync(l.cmd)) continue;
      const c = this.spawnOne(l, ['auth', 'login', '--claudeai'], homedir());
      const ok = await new Promise<boolean>((resolve) => {
        c.once('error', () => resolve(false));
        c.once('spawn', () => resolve(true));
      });
      if (ok) {
        child = c;
        break;
      }
    }
    if (!child) throw new UserError('Claude Code를 찾지 못했어요. 먼저 Claude Code를 설치해 주세요.');
    this.loginProc = child;
    let out = '';
    const onData = (c: Buffer | string) => {
      if (out.length > 32 * 1024) return;
      out += c.toString();
      const m = /https:\/\/[^\s"'<>]+/.exec(out.slice(out.indexOf('visit')));
      if (m && LOGIN_URL_RE.test(m[0])) this.loginUrl = m[0];
    };
    child.stdout?.on('data', onData);
    child.stderr?.on('data', onData);
    const proc = child;
    const timer = setTimeout(() => this.killTree(proc), LOGIN_TIMEOUT_MS);
    child.on('close', (code) => {
      clearTimeout(timer);
      if (this.loginProc !== child) return;
      this.loginProc = null;
      this.loginUrl = null;
      if (code !== 0) this.loginError = code === null ? '로그인 시간이 지나 멈췄어요. 다시 시도해 주세요.' : '로그인을 마치지 못했어요. 다시 시도해 주세요.';
    });
    await new Promise((r) => setTimeout(r, 1500)); // 주소가 출력될 틈
    return this.account();
  }

  /** 브라우저가 앱으로 결과를 돌려주지 못할 때, 화면에 나온 코드를 Claude Code에 넘긴다 */
  async sendLoginCode(code: string): Promise<ClaudeAccount> {
    const p = this.loginProc;
    if (!p?.stdin || p.stdin.destroyed) throw new UserError('진행 중인 로그인이 없어요. [Claude 계정으로 로그인]을 먼저 눌러 주세요.');
    p.stdin.write(`${code.trim()}\n`);
    await new Promise((r) => setTimeout(r, 2500));
    return this.account();
  }

  async cancelLogin(): Promise<ClaudeAccount> {
    const p = this.loginProc;
    this.loginProc = null;
    this.loginUrl = null;
    if (p) this.killTree(p);
    return this.account();
  }

  /** 지금 진행 중인 로그인의 주소 (허용된 주소일 때만) */
  pendingLoginUrl(): string | null {
    return this.loginProc && this.loginUrl && LOGIN_URL_RE.test(this.loginUrl) ? this.loginUrl : null;
  }

  async run(req: EngineRequest): Promise<EngineResult> {
    const args = [
      '-p',
      FIXED_PROMPT,
      '--output-format',
      'stream-json',
      '--verbose',
      // 글자가 써지는 대로 화면에 보여 주기 위해 부분 메시지를 받는다
      '--include-partial-messages',
      // 교사 개인 설정(훅·플러그인·MCP)은 읽지 않는다: 학생 정보 업무에 개인 훅이 끼어들지 않게 하고,
      // 불필요한 문맥이 줄어 한 번 실행 비용이 크게 준다(실측 약 1/7, 2026-12).
      '--setting-sources',
      'project',
      '--strict-mcp-config',
      '--allowedTools',
      'Read,Glob,Grep',
    ];
    if (req.model) {
      if (!MODEL_RE.test(req.model)) throw new Error('모델 이름이 올바르지 않습니다.');
      args.push('--model', req.model);
    }
    if (req.sessionId) {
      if (!SESSION_RE.test(req.sessionId)) throw new Error('세션 값이 올바르지 않습니다.');
      args.push('--resume', req.sessionId);
    }
    const stdinText = `${req.system}\n\n${req.prompt}`;
    const cwd = req.cwd ?? (await this.opts.getFallbackCwd?.()) ?? undefined;
    if (!cwd) throw new Error('작업 폴더를 정하지 못해 Claude Code를 실행하지 않았습니다.');

    let lastErr: Error | null = null;
    for (const l of this.candidates()) {
      try {
        return await this.runOnce(l, args, stdinText, req, cwd);
      } catch (e) {
        lastErr = e as Error;
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
      }
    }
    throw lastErr ?? new Error('Claude Code를 실행하지 못했습니다.');
  }

  private runOnce(l: Launch, args: string[], stdinText: string, req: EngineRequest, cwd: string): Promise<EngineResult> {
    return new Promise<EngineResult>((resolve, reject) => {
      if (req.signal?.aborted) return reject(new Error('취소되었습니다.'));
      let child: ChildProcess;
      try {
        child = this.spawnOne(l, args, cwd);
      } catch (e) {
        return reject(e);
      }
      const state = createClaudeState();
      let buf = '';
      let total = 0;
      let errTail = '';
      let settled = false;
      let killedBy: 'abort' | 'timeout' | 'size' | null = null;

      const kill = (why: 'abort' | 'timeout' | 'size'): void => {
        if (killedBy) return;
        killedBy = why;
        this.killTree(child);
      };
      const onAbort = (): void => kill('abort');
      req.signal?.addEventListener('abort', onAbort, { once: true });
      const timer = setTimeout(() => kill('timeout'), this.hardTimeoutMs);

      const finish = (fn: () => void): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        req.signal?.removeEventListener('abort', onAbort);
        fn();
      };
      const emit = (e: Parameters<NonNullable<EngineRequest['onEvent']>>[0]): void => {
        if (e.type === 'tool') req.onEvent?.({ type: 'status', label: toolLabel(e.name) });
        req.onEvent?.(e);
      };

      child.stdout?.setEncoding('utf-8');
      child.stdout?.on('data', (chunk: string) => {
        total += chunk.length;
        if (total > MAX_STDOUT) return kill('size');
        buf += chunk;
        let idx: number;
        while ((idx = buf.indexOf('\n')) >= 0) {
          ingestClaudeLine(buf.slice(0, idx), state, emit);
          buf = buf.slice(idx + 1);
        }
      });
      child.stderr?.setEncoding('utf-8');
      child.stderr?.on('data', (c: string) => {
        errTail = (errTail + c).slice(-1500);
      });
      child.stdin?.on('error', () => undefined); // 프로세스가 먼저 끝난 경우의 EPIPE는 close에서 처리
      child.on('error', (err) => finish(() => reject(err)));
      child.on('close', (code) => {
        if (buf.trim()) ingestClaudeLine(buf, state, emit);
        finish(() => {
          if (killedBy === 'abort') return reject(new Error('취소되었습니다.'));
          if (killedBy === 'timeout') return reject(new Error('Claude Code 응답 시간이 너무 길어 중단했습니다.'));
          if (killedBy === 'size') return reject(new Error('Claude Code 출력이 너무 커서 중단했습니다.'));
          if (state.error) return reject(new Error(state.error));
          const text = (state.resultText ?? state.text).trim();
          if (code !== 0 && !text) {
            const hint = errTail.trim().split(/\r?\n/).slice(-3).join(' ').slice(0, 300);
            return reject(new Error(`Claude Code가 오류로 종료했습니다(코드 ${String(code)}).${hint ? ` ${hint}` : ''}`));
          }
          if (!text) return reject(new Error('Claude Code가 빈 응답을 돌려주었습니다.'));
          resolve({
            text,
            usage: { inputTokens: state.inputTokens, outputTokens: state.outputTokens, cacheReadTokens: state.cacheReadTokens },
            costUsd: state.costUsd,
            sessionId: state.sessionId,
            files: [],
          });
        });
      });

      child.stdin?.end(stdinText, 'utf-8');
    });
  }

  private killTree(child: ChildProcess): void {
    killProcessTree(child, this.platform);
  }
}

/** 프로세스 트리까지 종료한다 (윈도우는 taskkill, 그 외는 시그널) */
export function killProcessTree(child: ChildProcess, platform: NodeJS.Platform): void {
  const pid = child.pid;
  try {
    if (platform === 'win32' && pid) {
      spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => child.kill());
      return;
    }
    child.kill('SIGTERM');
    const t = setTimeout(() => {
      if (child.exitCode === null) child.kill('SIGKILL');
    }, 3000);
    t.unref();
  } catch {
    /* 이미 종료됨 */
  }
}
