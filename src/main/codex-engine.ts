/**
 * Codex 헤드리스 엔진 (Electron 메인 전용) — `codex exec --json … -`
 *
 * - 업무 지시는 **표준 입력**으로만 보낸다. 명령줄에는 이 파일의 상수와 검증한 모델 이름만 쓴다.
 * - 코덱스는 그대로 실행하면 PC의 파일을 읽는 셸과, ChatGPT 계정에 연결된 앱(Slack 등) 도구까지 열린다(0.180.0에서 확인).
 *   교무실 업무에는 글만 필요하므로 전부 끈다. 모르는 기능 이름이 있으면 코덱스가 실행을 거부하므로,
 *   버전이 바뀌어 끌 수 없게 되면 도구가 켜진 채 도는 대신 오류로 멈춘다.
 * - 개인 설정(config.toml·규칙·AGENTS.md·스킬·메모리)은 읽지 않고, 대화 기록도 코덱스 폴더에 남기지 않는다(--ephemeral).
 * - 파일을 읽을 수 없으므로 작업 폴더 대신 빈 폴더에서 실행한다.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import type { Engine, EngineRequest, EngineResult } from '../core/engines/types';
import { createCodexState, ingestCodexLine } from '../core/engines/codex-parser';
import { SHELL_UNSAFE, killProcessTree } from './claude-cli-engine';

const MODEL_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,79}$/;
const MAX_STDOUT = 8 * 1024 * 1024;
const HARD_TIMEOUT_MS = 10 * 60_000;

/** 꺼야 하는 코덱스 기능 (`codex features list`) */
export const CODEX_DISABLED = [
  'shell_tool', 'unified_exec', 'code_mode_host', 'view_image', 'image_generation',
  'apps', 'plugins', 'tool_suggest', 'hooks', 'memories', 'goals', 'multi_agent', 'daemon_auto_start',
  'browser_use', 'browser_use_external', 'browser_use_full_cdp_access', 'in_app_browser', 'computer_use',
] as const;

const BASE_ARGS = [
  'exec', '--json', '--ephemeral', '--ignore-user-config', '--ignore-rules', '--skip-git-repo-check',
  '--sandbox', 'read-only', '--web-search', 'disabled', '--no-subagents', '--no-read-memories', '--color', 'never',
  '-c', 'approval_policy=never', '-c', 'project_doc_max_bytes=0', '-c', 'skills.include_instructions=false',
  ...CODEX_DISABLED.flatMap((f) => ['--disable', f]),
];

const NOT_INSTALLED = 'Codex CLI가 설치되어 있지 않습니다. PowerShell에서 npm install -g @openai/codex 를 실행하세요.';

export interface CodexOptions {
  /** 실행할 빈 폴더. 없으면 실행하지 않는다 */
  getCwd: () => Promise<string | null>;
  /** 시험용: 실행 파일 지정 */
  bin?: string;
  /** 시험용: 실행 파일을 찾을 환경 변수 */
  env?: Record<string, string | undefined>;
  platform?: NodeJS.Platform;
  hardTimeoutMs?: number;
}

export class CodexEngine implements Engine {
  readonly id = 'codex' as const;
  readonly label = 'Codex';
  private readonly platform: NodeJS.Platform;

  constructor(private readonly opts: CodexOptions) {
    this.platform = opts.platform ?? process.platform;
  }

  isExternal(): boolean {
    return true; // 요청 내용이 OpenAI 서버로 전송된다
  }

  /**
   * 윈도우 npm 설치본은 codex.cmd(셸 필요)다. 셸은 파일이 없어도 일반 오류로 끝나 '로그인 필요'와 구별되지 않으므로 직접 찾는다.
   * 앱이 켜진 뒤 설치했으면 PATH에 없을 수 있어 npm 기본 폴더도 본다.
   */
  private candidates(): string[] {
    if (this.opts.bin) return [this.opts.bin];
    if (this.platform !== 'win32') return ['codex'];
    const env = this.opts.env ?? process.env;
    const dirs = (env.PATH ?? env.Path ?? '').split(';').map((d) => d.trim().replace(/^"|"$/g, ''));
    if (env.APPDATA) dirs.push(join(env.APPDATA, 'npm'));
    return dirs.filter((d) => isAbsolute(d)).flatMap((d) => [join(d, 'codex.exe'), join(d, 'codex.cmd')]).filter((f) => existsSync(f));
  }

  private spawnOne(cmd: string, args: string[], cwd: string): ChildProcess {
    const o = { cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] as ['pipe', 'pipe', 'pipe'] };
    if (!/\.(cmd|bat)$/i.test(cmd)) return spawn(cmd, args, o);
    if (SHELL_UNSAFE.test(cmd)) throw new Error('Codex 실행 파일 경로에 사용할 수 없는 문자가 있습니다.');
    return spawn(`"${cmd}"`, args.map((a) => `"${a}"`), { ...o, shell: true });
  }

  /** 실행 파일을 찾아 돌린다. 찾지 못하면 null */
  private async exec(args: string[], o: { cwd: string; stdin: string; timeoutMs: number; signal?: AbortSignal; onLine?: (line: string, stop: () => void) => void }) {
    for (const cmd of this.candidates()) {
      if (isAbsolute(cmd) && !existsSync(cmd)) continue;
      const r = await new Promise<{ code: number | null; killed: 'abort' | 'timeout' | 'size' | 'stop' | null; err: string } | null>((resolve, reject) => {
        const child = this.spawnOne(cmd, args, o.cwd);
        let killed: 'abort' | 'timeout' | 'size' | 'stop' | null = null;
        const kill = (why: NonNullable<typeof killed>): void => {
          if (killed) return;
          killed = why;
          killProcessTree(child, this.platform);
        };
        const onAbort = (): void => kill('abort');
        const timer = setTimeout(() => kill('timeout'), o.timeoutMs);
        const clean = (): void => {
          clearTimeout(timer);
          o.signal?.removeEventListener('abort', onAbort);
        };
        let buf = '';
        let total = 0;
        let err = '';
        child.stdout?.setEncoding('utf-8');
        child.stdout?.on('data', (c: string) => {
          total += c.length;
          if (total > MAX_STDOUT) return kill('size');
          const lines = (buf + c).split('\n');
          buf = lines.pop() ?? '';
          for (const l of lines) o.onLine?.(l, () => kill('stop'));
        });
        child.stderr?.setEncoding('utf-8');
        child.stderr?.on('data', (c: string) => (err = (err + c).slice(-1500)));
        child.stdin?.on('error', () => undefined);
        child.on('error', (e: NodeJS.ErrnoException) => {
          clean();
          if (e.code === 'ENOENT') resolve(null);
          else reject(e);
        });
        child.on('close', (code) => {
          clean();
          if (buf.trim()) o.onLine?.(buf, () => undefined);
          resolve({ code, killed, err });
        });
        if (o.signal?.aborted) onAbort();
        else o.signal?.addEventListener('abort', onAbort, { once: true });
        child.stdin?.end(o.stdin, 'utf-8');
      });
      if (r) return r;
    }
    return null;
  }

  async available(): Promise<{ ok: boolean; reason?: string }> {
    // 출력(로그인 방식·키 일부)은 읽지 않고 종료 코드만 본다
    const r = await this.exec(['login', 'status'], { cwd: homedir(), stdin: '', timeoutMs: 15_000 });
    if (!r) return { ok: false, reason: NOT_INSTALLED };
    if (r.killed) return { ok: false, reason: 'Codex가 응답하지 않습니다. 잠시 뒤 다시 확인하세요.' };
    return r.code === 0 ? { ok: true } : { ok: false, reason: 'Codex 로그인이 필요합니다. PowerShell에서 codex login 을 실행하세요.' };
  }

  async run(req: EngineRequest): Promise<EngineResult> {
    if (req.signal?.aborted) throw new Error('취소되었습니다.');
    const args = [...BASE_ARGS];
    if (req.model) {
      if (!MODEL_RE.test(req.model)) throw new Error('모델 이름이 올바르지 않습니다.');
      args.push('--model', req.model);
    }
    args.push('-');
    const cwd = await this.opts.getCwd();
    if (!cwd) throw new Error('작업 폴더를 정하지 못해 Codex를 실행하지 않았습니다.');

    const state = createCodexState();
    const r = await this.exec(args, {
      cwd,
      stdin: `${req.system}\n\n${req.prompt}\n\n도구를 쓰지 말고, 중간 설명 없이 결과 문서를 마크다운 본문으로만 답하세요.`,
      timeoutMs: this.opts.hardTimeoutMs ?? HARD_TIMEOUT_MS,
      signal: req.signal,
      onLine: (l, stop) => {
        ingestCodexLine(l, state, (e) => req.onEvent?.(e));
        if (state.forbidden) stop();
      },
    });
    if (!r) throw new Error(NOT_INSTALLED);
    if (r.killed === 'abort') throw new Error('취소되었습니다.');
    if (state.forbidden) throw new Error('Codex가 허용하지 않은 도구를 쓰려고 해서 멈췄습니다. 결과는 저장하지 않았습니다.');
    if (r.killed === 'timeout') throw new Error('Codex 응답 시간이 너무 길어 중단했습니다.');
    if (r.killed === 'size') throw new Error('Codex 출력이 너무 커서 중단했습니다.');
    if (/unknown feature flag|unexpected argument/i.test(r.err) && r.code !== 0) {
      throw new Error('이 Codex 버전에서는 안전 설정을 적용할 수 없어 실행하지 않았습니다. Codex 또는 이 앱을 최신 버전으로 업데이트하세요.');
    }
    if (state.error) throw new Error(`Codex 오류: ${state.error.slice(0, 300)}`);
    const text = (state.finalText ?? state.lastText ?? '').trim();
    if (r.code !== 0) throw new Error(`Codex가 오류로 종료했습니다(코드 ${String(r.code)}). ${r.err.trim().split(/\r?\n/).slice(-2).join(' ').slice(0, 300)}`.trim());
    if (!text) throw new Error('Codex가 빈 응답을 돌려주었습니다.');
    return { text, usage: { inputTokens: state.inputTokens, outputTokens: state.outputTokens, cacheReadTokens: state.cacheReadTokens }, files: [] };
  }
}
