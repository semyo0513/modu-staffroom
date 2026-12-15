/**
 * Claude Code 헤드리스 엔진 (Electron 메인 전용).
 *
 * 호출 방식: `claude -p "<고정 안내문>" --output-format stream-json --verbose --allowedTools Read,Glob,Grep`
 *   - 실제 업무 지시(역할 지침 + 요청 + 첨부)는 **표준 입력**으로 보낸다.
 *     → 윈도우 .cmd 실행 시 셸을 거치더라도 사용자 입력이 명령줄에 들어가지 않는다(명령 주입 방지).
 *   - 도구는 읽기 전용(Read, Glob, Grep)만 허용한다. 파일은 앱이 결과 텍스트를 받아 직접 저장한다(최소 권한).
 *     헤드리스에서는 허용 목록에 없는 도구가 승인 없이 거부된다.
 *
 * ⚠ 검증 상태: 옵션 이름은 공식 문서 기준이며 stream-json의 줄 단위 스키마는 실제 CLI로 확인하지 못했다.
 *   파서는 방어적으로 작성했고, 가짜 CLI로 입출력 처리·중단·오류 경로만 테스트했다. (docs/보안과_검증.md)
 */
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import type { Engine, EngineRequest, EngineResult } from '../core/engines/types';
import { createClaudeState, ingestClaudeLine, toolLabel } from '../core/engines/claude-parser';

const FIXED_PROMPT = '표준 입력으로 전달되는 업무 지시를 수행하고 결과 문서를 마크다운 본문으로만 답하세요.';
const MODEL_RE = /^[a-zA-Z0-9._:-]{1,80}$/;
const SESSION_RE = /^[a-zA-Z0-9-]{8,64}$/;
/** 셸(cmd.exe)을 거칠 때 위험한 문자 — 실행 파일 경로에 있으면 거부한다 */
const SHELL_UNSAFE = /["%&|<>^`;$!\r\n]/;
const MAX_STDOUT = 8 * 1024 * 1024;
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

  async run(req: EngineRequest): Promise<EngineResult> {
    const args = ['-p', FIXED_PROMPT, '--output-format', 'stream-json', '--verbose', '--allowedTools', 'Read,Glob,Grep'];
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
          resolve({ text, usage: { inputTokens: state.inputTokens, outputTokens: state.outputTokens }, sessionId: state.sessionId, files: [] });
        });
      });

      child.stdin?.end(stdinText, 'utf-8');
    });
  }

  /** 프로세스 트리까지 종료한다 (윈도우는 taskkill, 그 외는 시그널) */
  private killTree(child: ChildProcess): void {
    const pid = child.pid;
    try {
      if (this.platform === 'win32' && pid) {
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
}
