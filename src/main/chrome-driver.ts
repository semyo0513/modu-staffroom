/**
 * 업무 사이트를 이 PC의 크롬(없으면 엣지)으로 연다 — core/site-login 의 PageDriver 를 크롬 개발자 연결(CDP)로 구현한다.
 *
 * 왜 크롬인가
 *  - 앱 안의 창(Electron)에서는 에듀파인 문서 열람처럼 빈 창을 먼저 띄우고 주소를 넣는 팝업이 막히거나 따로 뜨지 않았다.
 *  - 로그인까지만 대신 하고, 그 뒤에는 보통 크롬과 똑같이 쓰도록 크롬 창을 선생님에게 넘긴다.
 *
 * 안전 설정
 *  - 평소 쓰는 크롬 프로필과 섞지 않는다. 업무 사이트 전용 프로필 폴더(userData/chrome-site-profile)를 쓴다.
 *    (로그인 상태·쿠키는 이 폴더에만 남는다. 크롬은 기본 프로필에서는 원격 연결을 허용하지 않는다.)
 *  - 개발자 연결 포트는 127.0.0.1 에만 열린다(크롬 기본값). 포트 번호는 크롬이 매번 고른다.
 *  - 자동화 탐지를 숨기는 처리, 로딩 가림막 강제 제거는 하지 않는다. 암호는 키 입력으로만 넣고 스크립트 문자열에 섞지 않는다.
 *  - 앱을 꺼도 크롬 창은 닫지 않는다(작업 중인 문서를 잃지 않도록). 로그인 실패로 정리할 때만 이 앱이 연 탭을 닫는다.
 */
import { spawn } from 'node:child_process';
import { existsSync, promises as fs } from 'node:fs';
import { join } from 'node:path';
import type { Browser, Dialog, Page, Target } from 'puppeteer-core';
import { hostOf, isAllowedSiteUrl, type Query } from '../core/site-login';
import { UserError } from '../core/util';
import type { SiteSession } from './login-service';
import type { NeisPage } from './neis-work';
import { FIND_SCRIPT, TAKEOVER, TAKEOVER2 } from './site-scripts';

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** 이 PC에 설치된 크롬, 없으면 엣지 실행 파일 */
export function findChromium(env: NodeJS.ProcessEnv = process.env, exists: (p: string) => boolean = existsSync): { exe: string; label: '크롬' | '엣지' } | null {
  const pf = env['ProgramFiles'] ?? 'C:\\Program Files';
  const pf86 = env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)';
  const local = env['LOCALAPPDATA'] ?? '';
  const chrome = [join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'), join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'), local && join(local, 'Google', 'Chrome', 'Application', 'chrome.exe')];
  for (const p of chrome) if (p && exists(p)) return { exe: p, label: '크롬' };
  const edge = [join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'), join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe')];
  for (const p of edge) if (exists(p)) return { exe: p, label: '엣지' };
  return null;
}

/** 크롬이 개발자 연결 포트를 적어 두는 파일 (첫 줄: 포트, 둘째 줄: 경로) */
export function parseDevToolsActivePort(text: string): string | null {
  const [port, path] = text.split(/\r?\n/);
  if (!port || !/^\d{2,5}$/.test(port.trim()) || !path || !path.startsWith('/devtools/browser/')) return null;
  return `ws://127.0.0.1:${port.trim()}${path.trim()}`;
}

/**
 * 업무 사이트 전용 크롬 하나를 띄우고 연결해 둔다. 에듀파인·나이스를 따로 눌러도 같은 크롬의 새 창으로 열린다.
 * 앱을 다시 켜도 그 크롬이 살아 있으면 다시 연결한다.
 */
export class ChromeHost {
  private browser: Browser | null = null;
  private connecting: Promise<Browser> | null = null;

  constructor(
    readonly exe: string,
    readonly label: string,
    private readonly profileDir: string,
  ) {}

  private get portFile(): string {
    return join(this.profileDir, 'DevToolsActivePort');
  }

  private async tryConnect(): Promise<Browser | null> {
    const text = await fs.readFile(this.portFile, 'utf-8').catch(() => null);
    const ws = text ? parseDevToolsActivePort(text) : null;
    if (!ws) return null;
    try {
      // 크롬 연결 부품은 무거워서 업무 사이트를 처음 열 때 불러온다 (앱 시작을 늦추지 않는다)
      const { default: puppeteer } = await import('puppeteer-core');
      return await puppeteer.connect({ browserWSEndpoint: ws, defaultViewport: null, protocolTimeout: 60_000 });
    } catch {
      return null;
    }
  }

  async get(): Promise<Browser> {
    if (this.browser?.connected) return this.browser;
    if (this.connecting) return this.connecting;
    this.connecting = (async () => {
      // 이미 떠 있는 업무용 크롬에 다시 붙는다 (앱을 껐다 켠 경우)
      let b = await this.tryConnect();
      if (!b) {
        await fs.mkdir(this.profileDir, { recursive: true });
        await fs.rm(this.portFile, { force: true });
        const child = spawn(
          this.exe,
          [`--user-data-dir=${this.profileDir}`, '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check', 'about:blank'],
          { detached: true, stdio: 'ignore', windowsHide: false },
        );
        child.on('error', () => undefined);
        child.unref(); // 앱을 꺼도 크롬은 그대로 둔다
        const end = Date.now() + 20_000;
        while (!b && Date.now() < end) {
          await sleep(300);
          b = await this.tryConnect();
        }
        if (!b) throw new UserError(`${this.label}을(를) 열지 못했어요. ${this.label} 창을 모두 닫고 다시 눌러 주세요.`);
      }
      b.on('disconnected', () => {
        if (this.browser === b) this.browser = null;
      });
      this.browser = b;
      return b;
    })().finally(() => {
      this.connecting = null;
    });
    return this.connecting;
  }

  /** 이미 떠 있는 업무용 크롬에만 붙는다. 없으면 새로 띄우지 않고 null */
  async peek(): Promise<Browser | null> {
    if (this.browser?.connected) return this.browser;
    if (this.connecting) return this.connecting.catch(() => null);
    const b = await this.tryConnect();
    if (b) {
      b.on('disconnected', () => {
        if (this.browser === b) this.browser = null;
      });
      this.browser = b;
    }
    return b;
  }

  /** 앱을 끌 때 — 연결만 끊고 크롬은 열어 둔다 */
  detach(): void {
    const b = this.browser;
    this.browser = null;
    if (b?.connected) void b.disconnect().catch(() => undefined);
  }
}

export interface ChromeSessionOptions {
  host: ChromeHost;
  confirmTakeover: (message: string) => Promise<boolean>;
  allowUrl?: (url: string) => boolean;
}

/** 로그인 한 번(에듀파인·나이스 등)에 쓰는 크롬 창. 이 창과 이 창에서 뜬 팝업만 다룬다. */
export class ChromeSession implements SiteSession {
  private readonly ready: Promise<void>;
  private browser: Browser | null = null;
  private pages: Page[] = [];
  private active: Page | null = null;
  private dialogs: string[] = [];
  private capturing = true;
  private failed: string | null = null;
  private readonly allow: (url: string) => boolean;

  constructor(private readonly opts: ChromeSessionOptions) {
    this.allow = opts.allowUrl ?? isAllowedSiteUrl;
    this.ready = this.open().catch((e) => {
      this.failed = e instanceof UserError ? e.message : `${opts.host.label}을(를) 열지 못했어요.`;
    });
  }

  private async open(): Promise<void> {
    const b = await this.opts.host.get();
    this.browser = b;
    // 내가 연 창에서 뜬 팝업(문서 열람 등)도 따라간다
    b.on('targetcreated', (t: Target) => void this.onTarget(t));
    // 새 탭으로 연다 — 방금 띄운 크롬이면 처음 빈 탭을 그대로 쓴다
    const pages = await b.pages();
    const page = pages.length === 1 && pages[0]!.url() === 'about:blank' ? pages[0]! : await b.newPage();
    this.adopt(page);
    this.active = page;
    await page.bringToFront().catch(() => undefined);
  }

  private owned(p: Page): boolean {
    return this.pages.includes(p);
  }

  private async onTarget(t: Target): Promise<void> {
    if (t.type() !== 'page') return;
    const opener = t.opener();
    if (!opener) return;
    const op = await opener.page().catch(() => null);
    if (!op || !this.owned(op)) return;
    const p = await t.page().catch(() => null);
    if (p && !this.owned(p)) this.adopt(p);
  }

  private adopt(p: Page): void {
    this.pages.push(p);
    p.on('dialog', (d: Dialog) => void this.onDialog(d));
    p.on('close', () => {
      this.pages = this.pages.filter((x) => x !== p);
      if (this.active === p) this.active = this.pages[this.pages.length - 1] ?? null;
    });
  }

  /** 자동 로그인 중에만 알림창을 받아 처리한다. 끝나면(release) 알림창은 선생님이 크롬에서 직접 누른다. */
  private async onDialog(d: Dialog): Promise<void> {
    if (!this.capturing) return;
    const message = d.message().replace(/\s+/g, ' ').slice(0, 300);
    const takeover = TAKEOVER.test(message) && TAKEOVER2.test(message);
    if (!takeover) this.dialogs.push(message);
    // 다른 곳(학교 PC 등)의 접속을 끊는 일이므로 반드시 먼저 묻는다
    const accept = takeover ? await this.opts.confirmTakeover(message) : false;
    try {
      if (accept) await d.accept();
      else await d.dismiss();
    } catch {
      /* 이미 닫힌 알림창 */
    }
  }

  private async page(): Promise<Page | null> {
    await this.ready;
    if (this.failed) throw new UserError(this.failed);
    return this.active && !this.active.isClosed() ? this.active : null;
  }

  /* ───── SiteSession ───── */

  release(): void {
    this.capturing = false;
    void this.active?.bringToFront().catch(() => undefined);
  }

  focusWindow(): void {
    void this.active?.bringToFront().catch(() => undefined);
  }

  isAlive(): boolean {
    return !!this.browser?.connected && this.pages.some((p) => !p.isClosed());
  }

  /** 로그인 실패로 정리할 때 — 이 앱이 연 창(탭)만 닫는다 */
  close(): void {
    for (const p of [...this.pages]) if (!p.isClosed()) void p.close().catch(() => undefined);
  }

  /** 앱을 끌 때 — 크롬 창은 그대로 둔다 */
  detach(): void {
    this.capturing = false;
  }

  /* ───── PageDriver ───── */

  url(): string {
    return this.active && !this.active.isClosed() ? this.active.url() : '';
  }

  now(): number {
    return Date.now();
  }

  sleep = sleep;

  closed(): boolean {
    if (this.failed) return true;
    if (!this.browser) return false; // 아직 여는 중
    return !this.browser.connected || !this.active || this.active.isClosed();
  }

  async goto(url: string): Promise<void> {
    if (!this.allow(url)) throw new UserError('허용되지 않은 주소라서 열지 않았어요.');
    const p = await this.page();
    if (!p) throw new UserError('창이 닫혔어요.');
    let last = '';
    for (let i = 0; i < 3; i++) {
      try {
        await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 45_000 });
        return;
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (msg.includes('ERR_ABORTED') || /navigating frame was detached/i.test(msg)) return; // 리다이렉트로 이어진 이동
        last = msg;
        if (!/ERR_(CERT|CONNECTION|TIMED_OUT|NAME_NOT_RESOLVED|INTERNET)|Navigation timeout/.test(msg) || i === 2) break;
        await sleep(3000);
      }
    }
    throw new UserError(`${hostOf(url)}에 접속하지 못했어요 (${last.match(/ERR_[A-Z_]+/)?.[0] ?? '연결 실패'}). 학교 밖이면 교육청 VPN 연결을 확인해 주세요.`);
  }

  private async locate(q: Query, free = false): Promise<{ x: number; y: number } | null> {
    const p = await this.page();
    if (!p) return null;
    try {
      const r: unknown = await p.evaluate(`(${FIND_SCRIPT})(${JSON.stringify(q)}, ${free})`);
      if (r && typeof r === 'object' && typeof (r as { x: unknown }).x === 'number' && typeof (r as { y: unknown }).y === 'number') return r as { x: number; y: number };
    } catch {
      /* 화면이 넘어가는 중 */
    }
    return null;
  }

  async isVisible(q: Query): Promise<boolean> {
    return (await this.locate(q, q.kind !== 'text')) !== null;
  }

  async click(q: Query): Promise<boolean> {
    const pt = await this.locate(q, true);
    const p = await this.page();
    if (!pt || !p) return false;
    await p.bringToFront().catch(() => undefined);
    await p.mouse.click(pt.x, pt.y);
    return true;
  }

  focus(q: Query): Promise<boolean> {
    return this.click(q);
  }

  /** 한 글자씩 실제 키 입력으로 넣는다 (인증서 창 키보드 보안이 붙여 넣은 글자를 받지 않을 수 있다) */
  async typeSecret(secret: string): Promise<void> {
    const p = await this.page();
    if (!p) return;
    for (const ch of secret) {
      if (p.isClosed()) return;
      await p.keyboard.type(ch);
      await sleep(60);
    }
  }

  async typedLength(): Promise<number | null> {
    const p = await this.page();
    if (!p) return null;
    try {
      const n: unknown = await p.evaluate(`(() => { const e = document.activeElement; return e && e.matches && e.matches('input') ? e.value.length : null; })()`);
      return typeof n === 'number' ? n : null;
    } catch {
      return null;
    }
  }

  async clearField(): Promise<void> {
    const p = await this.page();
    if (!p) return;
    await p
      .evaluate(`(() => { const e = document.activeElement; if (e && e.matches && e.matches('input')) { e.value = ''; e.dispatchEvent(new Event('input', { bubbles: true })); } })()`)
      .catch(() => undefined);
  }

  async pressEnter(): Promise<void> {
    if (await this.click({ kind: 'confirm' })) return;
    const p = await this.page();
    await p?.keyboard.press('Enter').catch(() => undefined);
  }

  async followWindow(hostSuffix: string, timeoutMs: number): Promise<boolean> {
    await this.ready;
    const end = Date.now() + timeoutMs;
    for (;;) {
      const hit = [...this.pages].reverse().find((p) => !p.isClosed() && hostOf(p.url()).endsWith(hostSuffix));
      if (hit) {
        this.active = hit;
        await hit.bringToFront().catch(() => undefined);
        return true;
      }
      if (Date.now() >= end) return false;
      await sleep(300);
    }
  }

  takeDialogs(): string[] {
    const d = this.dialogs;
    this.dialogs = [];
    return d;
  }
}

/** 나이스 화면 앱을 id로 찾는 도우미. 모든 조작 문장 앞에 붙는다 */
const FIND_APP = 'const A=id=>cpr.core.Platform.INSTANCE.getAllRunningAppInstances().filter(a=>a.app.id==id).pop();';

/** 업무용 크롬에서 로그인된 나이스 탭을 찾는다. 새 창을 열거나 로그인하지 않는다 */
export async function findNeisPage(host: ChromeHost): Promise<NeisPage | null> {
  const b = await host.peek();
  if (!b) return null;
  for (const p of await b.pages()) {
    const url = p.url();
    if (!url.startsWith('https://') || !hostOf(url).endsWith('.neis.go.kr')) continue;
    const run = (body: string, arg: unknown = null): Promise<unknown> => p.evaluate(`((x)=>{${FIND_APP}${body}})(${JSON.stringify(arg)})`);
    const ready = await run("return !!window.cpr&&!!A('app/com/main/Index')").catch(() => false);
    if (ready) return { run, front: () => p.bringToFront() };
  }
  return null;
}
