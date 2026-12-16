/**
 * 업무 사이트 로그인 창 (Electron 메인 전용) — core/site-login 의 PageDriver 를 BrowserWindow 로 구현한다.
 *
 * 보안 설정
 *  - 앱 화면과 완전히 분리된 세션(partition)에서 열어, 로그인 상태(쿠키)만 따로 보관한다.
 *  - preload 없음 · sandbox · contextIsolation · Node 통합 끔. 이 창에서는 앱의 IPC를 쓸 수 없다.
 *  - 허용된 주소(isAllowedSiteUrl)가 아니면 이동·새 창을 모두 막는다. 파일 다운로드도 막는다.
 *  - 인증서 오류(ERR_CERT_*)를 무시하지 않는다. 암호는 insertText 로만 넣고 스크립트 문자열에 섞지 않는다.
 *  - 화면의 "불러오는 중" 가림막을 강제로 걷거나 자동화 탐지를 숨기는 처리는 하지 않는다.
 */
import { BrowserWindow, type WebContents } from 'electron';
import { hostOf, isAllowedSiteUrl, type PageDriver, type Query } from '../core/site-login';
import { UserError } from '../core/util';

export interface SiteWindowOptions {
  partition: string;
  title: string;
  /** 새로 열거나 이동해도 되는 주소인가 (기본: 허용된 정부 사이트) */
  allowUrl?: (url: string) => boolean;
  /** "다른 곳에서 접속 중" 확인창을 사용자에게 물어 [예]이면 true */
  confirmTakeover: (message: string) => Promise<boolean>;
}

/** 인증서 창(KCase) 요소 — 실제 화면에서 확인 (gne.eduptl.kr, 2026-12) */
const CERT_PASSWORD = 'input[name="certPassword"]';
const CERT_OK = 'button.kc-btn-blue[tabindex="10"]';

/**
 * 화면에서 요소를 찾는 스크립트. 질의(JSON)만 받고, 암호는 다루지 않는다. 찾으면 화면 가운데로 옮기고 좌표를 돌려준다.
 * free=true 이면 그 좌표에 실제로 그 요소가 있어야(로딩 가림막·안내창에 가려지지 않아야) 돌려준다.
 * 업무포털은 화면이 뜬 뒤 몇 초 동안 "불러오는 중" 가림막이 버튼을 덮고 있어, 그때 누르면 클릭이 가림막에 먹힌다.
 */
const FIND_SCRIPT = `(q, free) => {
  const vis = (e) => {
    const r = e.getBoundingClientRect();
    const s = getComputedStyle(e);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && s.opacity !== '0';
  };
  const label = (e) => ((e.getAttribute && (e.getAttribute('aria-label') || e.getAttribute('title'))) || e.value || e.innerText || e.textContent || '').replace(/\\s+/g, ' ').trim();
  const own = (e) => [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').replace(/\\s+/g, ' ').trim();
  let list = [];
  if (q.kind === 'button') {
    const all = [...document.querySelectorAll('button,[role=button],input[type=button],input[type=submit],a')].filter(vis);
    const exact = all.filter((e) => q.names.includes(label(e)));
    list = exact.length ? exact : all.filter((e) => { const t = label(e); return t.length <= 40 && q.names.some((n) => t.includes(n)); });
  } else if (q.kind === 'password') {
    list = [...document.querySelectorAll('${CERT_PASSWORD},[aria-label="인증서 암호 입력필드"],input[title*="인증서 암호"],input[type=password]')].filter(vis);
  } else if (q.kind === 'confirm') {
    list = [...document.querySelectorAll('${CERT_OK}')].filter(vis);
  } else if (q.kind === 'cell') {
    list = [...document.querySelectorAll('[role=gridcell],div[title],td')].filter((e) => vis(e) && label(e).includes(q.text)).sort((a, b) => label(a).length - label(b).length);
  } else {
    list = [...document.querySelectorAll('a,button,span,li,div,p,h1,h2,h3,td')].filter((e) => vis(e) && own(e).includes(q.text));
  }
  for (const el of list.slice(0, 10)) {
    el.scrollIntoView({ block: 'center', inline: 'center' });
    const r = el.getBoundingClientRect();
    const x = Math.round(r.left + r.width / 2);
    const y = Math.round(r.top + r.height / 2);
    if (!free) return { x, y };
    const hit = document.elementFromPoint(x, y);
    if (hit && (hit === el || el.contains(hit))) return { x, y };
  }
  return null;
}`;

const TAKEOVER = /접속 중입니다/;
const TAKEOVER2 = /기존 사용자를 종료/;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class SiteWindow implements PageDriver {
  private wins: BrowserWindow[] = [];
  private active: BrowserWindow;
  private dialogs: string[] = [];
  private capturing = true;
  private readonly allow: (url: string) => boolean;

  constructor(private readonly opts: SiteWindowOptions) {
    this.allow = opts.allowUrl ?? isAllowedSiteUrl;
    this.active = this.make();
  }

  /** 가장 앞에 있는 창 (사용자에게 보여 줄 때) */
  get window(): BrowserWindow {
    return this.active;
  }

  isAlive(): boolean {
    return this.wins.some((w) => !w.isDestroyed());
  }

  private make(options: Electron.BrowserWindowConstructorOptions = {}): BrowserWindow {
    const w = new BrowserWindow({
      width: 1280,
      height: 860,
      show: true,
      title: this.opts.title,
      autoHideMenuBar: true,
      ...options,
      webPreferences: {
        ...(options.webPreferences ?? {}),
        partition: this.opts.partition,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webSecurity: true,
        allowRunningInsecureContent: false,
        devTools: false,
        spellcheck: false,
      },
    });
    this.adopt(w);
    return w;
  }

  private adopt(w: BrowserWindow): void {
    this.wins.push(w);
    const wc = w.webContents;
    wc.setWindowOpenHandler(({ url }) => (this.allow(url) ? { action: 'allow' } : { action: 'deny' }));
    wc.on('did-create-window', (child) => this.adopt(child));
    const guard = (e: Electron.Event, url: string) => {
      if (!this.allow(url)) e.preventDefault();
    };
    wc.on('will-navigate', guard);
    wc.on('will-redirect', guard);
    wc.on('will-attach-webview', (e) => e.preventDefault());
    this.attachDialogCapture(wc);
    w.on('closed', () => {
      this.wins = this.wins.filter((x) => x !== w);
      if (this.active === w) this.active = this.wins[this.wins.length - 1] ?? w;
    });
  }

  /** 자동 로그인 중에는 알림창을 직접 받아 처리한다 (암호 오류 판정 · 다른 곳 접속 확인). 끝나면 release()로 풀어 준다. */
  private attachDialogCapture(wc: WebContents): void {
    try {
      wc.debugger.attach('1.3');
      void wc.debugger.sendCommand('Page.enable');
      wc.debugger.on('message', (_e, method, params: { message?: string; type?: string }) => {
        if (method !== 'Page.javascriptDialogOpening' || !this.capturing) return;
        const message = String(params.message ?? '').replace(/\s+/g, ' ').slice(0, 300);
        const takeover = TAKEOVER.test(message) && TAKEOVER2.test(message);
        if (!takeover) this.dialogs.push(message);
        void (async () => {
          let accept = false;
          // 다른 곳(학교 PC 등)에서 켜 둔 접속을 끊는 일이므로 반드시 사용자에게 먼저 묻는다
          if (takeover) accept = await this.opts.confirmTakeover(message);
          try {
            await wc.debugger.sendCommand('Page.handleJavaScriptDialog', { accept });
          } catch {
            /* 이미 닫힌 알림창 */
          }
        })();
      });
    } catch {
      /* 디버거를 붙이지 못해도 로그인은 진행한다 — 알림창은 그대로 사용자에게 보인다 */
    }
  }

  /** 자동 진행이 끝났다 — 알림창 가로채기를 풀고 창을 사용자에게 넘긴다 */
  release(): void {
    this.capturing = false;
    for (const w of this.wins) {
      if (w.isDestroyed()) continue;
      try {
        w.webContents.debugger.detach();
      } catch {
        /* 이미 분리됨 */
      }
    }
    if (!this.active.isDestroyed()) {
      if (this.active.isMinimized()) this.active.restore();
      this.active.focus();
    }
  }

  focusWindow(): void {
    if (this.active.isDestroyed()) return;
    if (this.active.isMinimized()) this.active.restore();
    this.active.focus();
  }

  close(): void {
    for (const w of [...this.wins]) if (!w.isDestroyed()) w.close();
  }

  /* ───── PageDriver ───── */

  url(): string {
    return this.active.isDestroyed() ? '' : this.active.webContents.getURL();
  }

  now(): number {
    return Date.now();
  }

  sleep = sleep;

  closed(): boolean {
    return this.wins.every((w) => w.isDestroyed()) || this.active.isDestroyed();
  }

  async goto(url: string): Promise<void> {
    if (!this.allow(url)) throw new UserError('허용되지 않은 주소라서 열지 않았어요.');
    let last = '';
    for (let i = 0; i < 3; i++) {
      try {
        await this.active.webContents.loadURL(url);
        return;
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (msg.includes('ERR_ABORTED')) return; // 리다이렉트로 이어진 이동 — 정상
        last = msg;
        if (!/ERR_(CERT|CONNECTION|TIMED_OUT|NAME_NOT_RESOLVED|INTERNET)/.test(msg) || i === 2) break;
        await sleep(3000); // 첫 접속이 가끔 인증서 오류로 튕긴다 — 바로 다시 하면 된다 (참고 자료의 경험)
      }
    }
    const host = hostOf(url);
    throw new UserError(`${host}에 접속하지 못했어요 (${last.match(/ERR_[A-Z_]+/)?.[0] ?? '연결 실패'}). 학교 밖이면 교육청 VPN 연결을 확인해 주세요.`);
  }

  private async locate(q: Query, free = false): Promise<{ x: number; y: number } | null> {
    if (this.active.isDestroyed()) return null;
    try {
      const r: unknown = await this.active.webContents.executeJavaScript(`(${FIND_SCRIPT})(${JSON.stringify(q)}, ${free})`, false);
      if (r && typeof r === 'object' && typeof (r as { x: unknown }).x === 'number' && typeof (r as { y: unknown }).y === 'number') return r as { x: number; y: number };
    } catch {
      /* 화면이 넘어가는 중 */
    }
    return null;
  }

  /** 누를 수 있는 것(버튼·칸·입력칸)은 가려지지 않았을 때만 "보인다"고 한다 — 그래야 가림막이 걷힐 때까지 기다린다 */
  async isVisible(q: Query): Promise<boolean> {
    return (await this.locate(q, q.kind !== 'text')) !== null;
  }

  async click(q: Query): Promise<boolean> {
    const p = await this.locate(q, true);
    if (!p) return false;
    const wc = this.active.webContents;
    wc.focus();
    wc.sendInputEvent({ type: 'mouseMove', x: p.x, y: p.y });
    wc.sendInputEvent({ type: 'mouseDown', x: p.x, y: p.y, button: 'left', clickCount: 1 });
    wc.sendInputEvent({ type: 'mouseUp', x: p.x, y: p.y, button: 'left', clickCount: 1 });
    return true;
  }

  /** 입력칸을 실제로 눌러 커서를 둔다 */
  focus(q: Query): Promise<boolean> {
    return this.click(q);
  }

  /**
   * 한 글자씩 실제 키 입력(keyDown·char·keyUp)으로 넣는다. 인증서 창의 키보드 보안 처리는 한 번에 붙여 넣은 글자를
   * 받지 않을 수 있어, 사람이 치는 것과 같은 방식을 쓴다 (gne-work-desk 의 press_sequentially 와 같은 원리).
   */
  async typeSecret(secret: string): Promise<void> {
    const wc = this.active.webContents;
    for (const ch of secret) {
      if (this.active.isDestroyed()) return;
      const keyCode = ch === ' ' ? 'Space' : ch;
      try {
        wc.sendInputEvent({ type: 'keyDown', keyCode });
      } catch {
        /* 키 이름으로 못 바꾸는 글자 — char 이벤트만으로 넣는다 */
      }
      wc.sendInputEvent({ type: 'char', keyCode: ch });
      try {
        wc.sendInputEvent({ type: 'keyUp', keyCode });
      } catch {
        /* 위와 같음 */
      }
      await sleep(60);
    }
  }

  /** 지금 초점이 있는 암호칸의 글자 "수"만 읽는다 (내용은 읽지 않는다) */
  async typedLength(): Promise<number | null> {
    if (this.active.isDestroyed()) return null;
    try {
      const n: unknown = await this.active.webContents.executeJavaScript(
        `(() => { const e = document.activeElement; return e && e.matches && e.matches('input') ? e.value.length : null; })()`,
        false,
      );
      return typeof n === 'number' ? n : null;
    } catch {
      return null;
    }
  }

  /** 초점이 있는 입력칸을 비운다 (제출하지 않고 멈출 때) */
  async clearField(): Promise<void> {
    if (this.active.isDestroyed()) return;
    await this.active.webContents
      .executeJavaScript(`(() => { const e = document.activeElement; if (e && e.matches && e.matches('input')) { e.value = ''; e.dispatchEvent(new Event('input', { bubbles: true })); } })()`, false)
      .catch(() => undefined);
  }

  /** 인증서 창의 [확인]을 누른다. 버튼이 안 보이면 Enter 로 대신한다. */
  async pressEnter(): Promise<void> {
    if (await this.click({ kind: 'confirm' })) return;
    const wc = this.active.webContents;
    wc.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' });
    wc.sendInputEvent({ type: 'char', keyCode: 'Enter' });
    wc.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
  }

  async followWindow(hostSuffix: string, timeoutMs: number): Promise<boolean> {
    const end = Date.now() + timeoutMs;
    for (;;) {
      const hit = [...this.wins].reverse().find((w) => !w.isDestroyed() && hostOf(w.webContents.getURL()).endsWith(hostSuffix));
      if (hit) {
        this.active = hit;
        if (!hit.isDestroyed()) hit.focus();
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
