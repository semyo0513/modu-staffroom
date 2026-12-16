import type { PageDriver, Query, Timeouts } from '../../src/core/site-login';

export const FAST: Timeouts = { button: 3000, password: 3000, cell: 3000, loggedIn: 3000, menu: 3000, window: 3000, poll: 100, settle: 300, retryClick: 1000 };

/** 포털 화면의 흐름을 흉내 내는 가짜 창: 시간은 sleep 으로만 흐른다 */
export class FakePage implements PageDriver {
  t = 0;
  current = 'about:blank';
  log: string[] = [];
  typed: string[] = [];
  dialogs: string[] = [];
  isClosed = false;
  // 시나리오 설정
  buttonAfter = 200; // 로그인 버튼이 보이기까지 시간
  pwAfter = 300; // 버튼을 누른 뒤 암호칸이 뜨기까지 (Infinity = 인증서 프로그램 없음)
  hasCell = true;
  ignoreClicks = 0; // 화면 준비가 덜 돼 무시되는 버튼 클릭 수
  afterEnter: 'ok' | 'badpw' | 'nothing' = 'ok';
  startUrl?: string; // goto 가 이 주소로 가게 바꿈 (예: 허용되지 않은 주소)
  menuVisible = true;
  popupHost: string | null = 'gne.edmgr.kr';
  gyoNeedsLogin = false;
  private pageStart = 0;
  private clicked = 0;
  private loggedIn = false;
  private selected = false;
  private gyoLogged = false;
  private onGyo = false;

  url() { return this.current; }
  now() { return this.t; }
  closed() { return this.isClosed; }
  async sleep(ms: number) { this.t += ms; }
  async goto(u: string) { this.log.push(`goto ${u}`); this.current = this.startUrl ?? u; this.pageStart = this.t; this.clicked = 0; this.selected = false; }
  private loginUi() { return this.onGyo ? !this.gyoLogged : !this.loggedIn; }
  async isVisible(q: Query) {
    if (q.kind === 'button') return this.loginUi() && this.t - this.pageStart >= this.buttonAfter && !this.clicked;
    if (q.kind === 'password') return !!this.clicked && this.t - this.clicked >= this.pwAfter;
    if (q.kind === 'cell') return !!this.clicked && this.t - this.clicked >= this.pwAfter && this.hasCell;
    if (q.kind === 'confirm') return !!this.clicked && this.t - this.clicked >= this.pwAfter;
    if (q.text === '교육행정데이터통합관리') return this.loggedIn && this.menuVisible && !this.onGyo;
    if (q.text === '로그아웃') return this.onGyo ? this.gyoLogged : this.loggedIn;
    return false;
  }
  async click(q: Query) {
    this.log.push(`click ${q.kind}`);
    if (q.kind === 'button') { if (this.ignoreClicks > 0) { this.ignoreClicks--; return true; } this.clicked = this.t; }
    if (q.kind === 'cell') this.selected = true;
    if (q.kind === 'text' && q.text === '교육행정데이터통합관리') this.onMenu = true;
    return true;
  }
  onMenu = false;
  async focus() { this.log.push('focus'); return true; }
  /** 입력칸에 실제로 들어간 글자 수를 흉내 (null = 알 수 없음) */
  typedLoss = 0;
  cleared = 0;
  async typeSecret(s: string) { this.log.push('type'); this.typed.push(s); }
  async typedLength() { const s = this.typed[this.typed.length - 1]; return s === undefined ? null : s.length - this.typedLoss; }
  async clearField() { this.cleared++; }
  async pressEnter() {
    this.log.push('enter');
    if (!this.selected) return;
    if (this.afterEnter === 'badpw') this.dialogs.push('인증서 암호가 올바르지 않습니다. 다시 확인해 주세요.');
    if (this.afterEnter === 'ok') {
      if (this.onGyo) { this.gyoLogged = true; this.current = 'https://gne.edmgr.kr/taskPotlMain'; }
      else { this.loggedIn = true; this.current = this.current.includes('neis') ? this.current : 'https://gne.eduptl.kr/bpm_man_mn00_001'; }
    }
  }
  async followWindow(suffix: string) {
    if (!this.onMenu || !this.popupHost || !this.popupHost.endsWith(suffix)) return false;
    this.onGyo = true;
    this.current = this.gyoNeedsLogin ? 'https://gne.edmgr.kr/login' : 'https://gne.edmgr.kr/taskPotlMain';
    this.gyoLogged = !this.gyoNeedsLogin;
    this.clicked = 0; this.pageStart = this.t; this.selected = false;
    return true;
  }
  takeDialogs() { const d = this.dialogs; this.dialogs = []; return d; }
}


export class FakeSession extends FakePage {
  released = false;
  closedByService = false;
  focused = 0;
  alive = true;
  release() { this.released = true; }
  focusWindow() { this.focused++; }
  isAlive() { return this.alive; }
  close() { this.closedByService = true; this.alive = false; }
}
