/**
 * 업무 사이트 자동 로그인 서비스 (Electron 메인 전용, Electron 모듈에는 의존하지 않아 단위 테스트 가능).
 *
 *  - 저장하는 것: 지역 · 인증서 이름 (userData/login.json, 작업 폴더 밖). 암호는 SecretStore(OS 보안 저장소)에만 보관한다.
 *  - 인증서 암호는 로그인 한 번에 한 번만 꺼내 쓰고, 이 서비스의 어떤 메시지·기록에도 넣지 않는다.
 *  - 지난 로그인에서 암호 오류가 있었으면(passwordSuspect) 암호를 다시 저장할 때까지 자동 입력을 쉰다 — 인증서 잠김 방지.
 */
import { existsSync, promises as fs } from 'node:fs';
import { connect } from 'node:net';
import { join } from 'node:path';
import { z } from 'zod';
import {
  DEFAULT_TIMEOUTS,
  LoginConfigSchema,
  TARGET_LABEL,
  certNameFromFile,
  runLogin,
  siteUrls,
  type LoginConfig,
  type LoginOutcome,
  type LoginStatus,
  type PageDriver,
  type Timeouts,
} from '../core/site-login';
import type { LoginProgress, LoginTarget } from '../core/types';
import { UserError } from '../core/util';

export interface SiteSession extends PageDriver {
  release(): void;
  focusWindow(): void;
  isAlive(): boolean;
  close(): void;
  /** 앱을 끌 때 — 있으면 close 대신 부른다 (크롬 창은 닫지 않는다) */
  detach?(): void;
}

export interface LoginDeps {
  /** userData/login.json */
  file: string;
  platform: NodeJS.Platform;
  secrets: { get(name: 'certPassword'): Promise<string | null> };
  cipherAvailable(): boolean;
  openWindow(target: LoginTarget): SiteSession;
  agentState(): Promise<{ installed: boolean; running: boolean }>;
  certNames(): Promise<string[]>;
  emit(p: LoginProgress): void;
  now?: () => number;
  timeouts?: Timeouts;
}

const SavedSchema = z.object({ region: LoginConfigSchema.shape.region, certName: LoginConfigSchema.shape.certName, passwordSuspect: z.boolean().optional() });

export class LoginService {
  private cfg: LoginConfig | null = null;
  private suspect = false;
  private busy: LoginTarget | null = null;
  private readonly windows = new Map<LoginTarget, SiteSession>();

  constructor(private readonly deps: LoginDeps) {}

  async load(): Promise<void> {
    try {
      const r = SavedSchema.safeParse(JSON.parse(await fs.readFile(this.deps.file, 'utf-8')));
      if (r.success) {
        this.cfg = { region: r.data.region, certName: r.data.certName };
        this.suspect = r.data.passwordSuspect === true;
      }
    } catch {
      /* 처음 쓰는 경우 */
    }
  }

  private async persist(): Promise<void> {
    if (!this.cfg) return;
    await fs.mkdir(join(this.deps.file, '..'), { recursive: true });
    const tmp = `${this.deps.file}.tmp`;
    await fs.writeFile(tmp, JSON.stringify({ ...this.cfg, passwordSuspect: this.suspect }), 'utf-8');
    await fs.rename(tmp, this.deps.file);
  }

  private unavailableReason(): string {
    if (this.deps.platform !== 'win32') return '자동 로그인은 인증서 프로그램(KCaseAgent)이 있는 Windows PC에서만 쓸 수 있어요.';
    if (!this.deps.cipherAvailable()) return '이 컴퓨터의 보안 저장소를 쓸 수 없어 암호를 안전하게 보관할 수 없어요.';
    return '';
  }

  async status(hasPassword: boolean): Promise<LoginStatus> {
    const reason = this.unavailableReason();
    const available = reason === '';
    return {
      available,
      reason,
      config: this.cfg ? { ...this.cfg } : null,
      hasPassword,
      passwordSuspect: this.suspect,
      agent: available ? await this.deps.agentState().catch(() => null) : null,
      certNames: available ? await this.deps.certNames().catch(() => []) : [],
      busy: this.busy,
      urls: this.cfg ? siteUrls(this.cfg.region) : null,
    };
  }

  async save(input: unknown): Promise<void> {
    const r = LoginConfigSchema.safeParse(input);
    if (!r.success) throw new UserError(r.error.issues[0]?.message ?? '입력값이 올바르지 않습니다.');
    this.cfg = r.data;
    await this.persist();
  }

  /** 암호를 새로 저장했거나 지웠다 */
  async passwordChanged(): Promise<void> {
    this.suspect = false;
    await this.persist();
  }

  private emit(target: LoginTarget, state: LoginProgress['state'], message: string): void {
    this.deps.emit({ target, state, message, at: (this.deps.now ?? Date.now)() });
  }

  async launch(target: LoginTarget): Promise<LoginOutcome> {
    const reason = this.unavailableReason();
    if (reason) throw new UserError(reason);
    if (!this.cfg) throw new UserError('먼저 지역과 인증서 이름을 저장해 주세요.');
    if (this.busy) throw new UserError(`${TARGET_LABEL[this.busy]} 로그인이 진행 중이에요. 끝난 뒤 다시 눌러 주세요.`);

    const existing = this.windows.get(target);
    if (existing?.isAlive()) {
      existing.focusWindow();
      const message = `이미 열려 있는 ${TARGET_LABEL[target]} 창을 앞으로 가져왔어요.`;
      this.emit(target, 'done', message);
      return { state: 'done', message };
    }

    const cfg = this.cfg;
    this.busy = target;
    this.emit(target, 'running', `${TARGET_LABEL[target]} 로그인을 시작해요.`);
    let secret: string | undefined;
    if (this.suspect) {
      this.emit(target, 'running', '지난 로그인에서 암호가 맞지 않았어서 자동 입력을 쉬어요. 열린 창에서 직접 로그인해 주세요.');
    } else {
      secret = (await this.deps.secrets.get('certPassword').catch(() => null)) ?? undefined;
    }

    const win = this.deps.openWindow(target);
    this.windows.set(target, win);
    let outcome: LoginOutcome;
    try {
      outcome = await runLogin(
        win,
        target,
        {
          region: cfg.region,
          certName: cfg.certName,
          // 한 번 꺼내면 비운다 — 같은 암호를 다시 넣지 못하게
          getPassword: () => {
            const s = secret;
            secret = undefined;
            return s;
          },
        },
        { progress: (m) => this.emit(target, 'running', m) },
        this.deps.timeouts ?? DEFAULT_TIMEOUTS,
      );
    } catch (e) {
      outcome = { state: 'failed', message: e instanceof UserError ? e.message : '로그인 중 알 수 없는 오류가 발생했어요.' };
    } finally {
      secret = undefined;
      this.busy = null;
      win.release();
    }

    if (outcome.badPassword) {
      this.suspect = true;
      await this.persist().catch(() => undefined);
    }
    if (outcome.state === 'failed' && !outcome.badPassword) {
      win.close();
      this.windows.delete(target);
    }
    this.emit(target, outcome.state === 'done' ? 'done' : outcome.state === 'manual' ? 'manual' : 'failed', outcome.message);
    return outcome;
  }

  closeAll(): void {
    for (const w of this.windows.values()) {
      if (w.detach) w.detach();
      else if (w.isAlive()) w.close();
    }
    this.windows.clear();
  }
}

/* ───────── Windows PC 상태 확인 ───────── */

const AGENT_PORT = 39721;

/** 인증서 프로그램(KCaseAgent)이 깔려 있고 실행 중인지 — 파일 존재와 127.0.0.1 포트 연결만 확인한다 */
export async function defaultAgentState(): Promise<{ installed: boolean; running: boolean }> {
  const dirs = [process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', process.env['ProgramFiles'] ?? 'C:\\Program Files'];
  const installed = dirs.some((d) => existsSync(join(d, 'Ksign', 'KCase', 'KCaseAgent.exe')));
  const running = await new Promise<boolean>((resolve) => {
    const s = connect({ host: '127.0.0.1', port: AGENT_PORT });
    const done = (v: boolean) => {
      s.destroy();
      resolve(v);
    };
    s.setTimeout(600, () => done(false));
    s.once('connect', () => done(true));
    s.once('error', () => done(false));
  });
  return { installed, running };
}

/** 교육행정 인증서 폴더에서 이름만 찾는다 (파일 내용은 읽지 않는다) */
export async function defaultCertNames(): Promise<string[]> {
  const names = new Set<string>();
  for (const dir of ['C:\\GPKI\\Certificate\\class2', 'C:\\GPKI\\Certificate\\class1']) {
    try {
      for (const f of await fs.readdir(dir)) {
        const n = certNameFromFile(f);
        if (n) names.add(n);
      }
    } catch {
      /* 폴더가 없다 */
    }
  }
  return [...names].slice(0, 10);
}
