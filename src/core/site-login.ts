/**
 * 업무 사이트 자동 로그인의 "순서" — 업무포털 · 에듀파인 · 나이스 · 교데통(교육데이터통합포털).
 *
 * 이 파일은 순수 TypeScript이다. 실제 화면 조작은 PageDriver(Electron 창 래퍼)가 맡고,
 * 여기서는 "무엇을 어떤 순서로, 얼마나 기다리며, 어디서 사람에게 넘길지"만 정한다.
 * 그래서 가짜 PageDriver로 순서를 단위 테스트할 수 있다.
 *
 * 안전 원칙
 *  1. 인증서 암호는 입력 직전에만 getPassword()로 꺼내고, 이 파일 어디에도 저장·출력하지 않는다.
 *  2. 암호는 허용된 사이트 주소(isAllowedSiteUrl)에서만 입력한다. 로그인 한 번에 암호 입력은 최대 한 번(교데통은 두 번)이다.
 *     암호가 틀렸다는 알림이 보이면 다시 시도하지 않는다(인증서가 잠기는 것을 막기 위해).
 *  3. 막히면(버튼·입력칸이 안 보임, 확인 불가) 창을 그대로 열어 두고 사람에게 넘긴다("manual").
 *  4. 화면의 로딩 가림막을 강제로 걷어 내거나, 자동화 탐지를 숨기는 처리는 하지 않는다.
 */
import { z } from 'zod';
import type { LoginTarget } from './types';

export const REGIONS = [
  { code: 'sen', name: '서울', officeCode: 'B10' },
  { code: 'pen', name: '부산', officeCode: 'C10' },
  { code: 'dge', name: '대구', officeCode: 'D10' },
  { code: 'ice', name: '인천', officeCode: 'E10' },
  { code: 'gen', name: '광주', officeCode: 'F10' },
  { code: 'dje', name: '대전', officeCode: 'G10' },
  { code: 'use', name: '울산', officeCode: 'H10' },
  { code: 'sje', name: '세종', officeCode: 'I10' },
  { code: 'goe', name: '경기', officeCode: 'J10' },
  { code: 'gwe', name: '강원', officeCode: 'K10' },
  { code: 'cbe', name: '충북', officeCode: 'M10' },
  { code: 'cne', name: '충남', officeCode: 'N10' },
  { code: 'jbe', name: '전북', officeCode: 'P10' },
  { code: 'jne', name: '전남', officeCode: 'Q10' },
  { code: 'gbe', name: '경북', officeCode: 'R10' },
  { code: 'gne', name: '경남', officeCode: 'S10' },
  { code: 'jje', name: '제주', officeCode: 'T10' },
] as const;

export type RegionCode = (typeof REGIONS)[number]['code'];
const REGION_CODES = REGIONS.map((r) => r.code) as [RegionCode, ...RegionCode[]];

export const regionByOffice = (officeCode: string): RegionCode | undefined => REGIONS.find((r) => r.officeCode === officeCode)?.code;

export const LoginConfigSchema = z
  .object({
    region: z.enum(REGION_CODES),
    /** 인증서 목록에서 찾을 이름(예: 홍길동). 인증서 파일·암호는 저장하지 않는다 */
    certName: z.string().trim().min(1, '인증서 이름을 입력해 주세요.').max(30).regex(/^[가-힣A-Za-z0-9 ·_-]+$/, '인증서 이름에 쓸 수 없는 글자가 있어요.'),
  })
  .strict();
export type LoginConfig = z.infer<typeof LoginConfigSchema>;

export interface SiteUrls {
  portal: string;
  edufine: string;
  edufineMain: string;
  neis: string;
}

/** 지역별 주소. 경북만 K-에듀파인이 .go.kr 이 아니다. */
export function siteUrls(region: RegionCode): SiteUrls {
  const klef = region === 'gbe' ? 'https://klef.gbe.kr/' : `https://klef.${region}.go.kr/`;
  return {
    portal: `https://${region}.eduptl.kr/`,
    edufine: klef,
    edufineMain: `${klef}keris_ui/main.do`,
    neis: `https://${region}.neis.go.kr/`,
  };
}

const ALLOWED_SUFFIXES = ['.eduptl.kr', '.go.kr', '.edmgr.kr', '.gbe.kr'] as const;

/**
 * 로그인 창이 열거나 암호를 넣어도 되는 주소인가. https 이고, 호스트가 허용 도메인의 "끝부분"과 일치해야 한다.
 * ("들어 있다"로 보면 x.neis.go.kr.evil.example 같은 주소가 통과한다.)
 */
export function isAllowedSiteUrl(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:' || u.username || u.password) return false;
  if (u.port && u.port !== '443' && u.port !== '9443') return false;
  const h = u.hostname.toLowerCase();
  return ALLOWED_SUFFIXES.some((s) => h.endsWith(s));
}

export const hostOf = (raw: string): string => {
  try {
    return new URL(raw).hostname.toLowerCase();
  } catch {
    return '';
  }
};

/* ───────── 화면 조작 인터페이스 ───────── */

export type Query =
  | { kind: 'button'; names: readonly string[] }
  | { kind: 'password' }
  /** 인증서 창의 [확인] 버튼 */
  | { kind: 'confirm' }
  | { kind: 'cell'; text: string }
  | { kind: 'text'; text: string };

export interface PageDriver {
  url(): string;
  goto(url: string): Promise<void>;
  isVisible(q: Query): Promise<boolean>;
  click(q: Query): Promise<boolean>;
  focus(q: Query): Promise<boolean>;
  /** 지금 초점이 있는 입력칸에 글자를 넣는다. 암호는 이 메서드로만 넘어간다. */
  typeSecret(secret: string): Promise<void>;
  /** 초점이 있는 입력칸의 글자 수 (내용은 읽지 않는다). 알 수 없으면 null */
  typedLength?(): Promise<number | null>;
  /** 초점이 있는 입력칸을 비운다 */
  clearField?(): Promise<void>;
  /** 암호를 제출한다 (인증서 창의 [확인], 없으면 Enter) */
  pressEnter(): Promise<void>;
  /** 새 창이 지정 도메인으로 열리면 그 창으로 옮겨 간다 (이미 열려 있어도 된다) */
  followWindow(hostSuffix: string, timeoutMs: number): Promise<boolean>;
  /** 로그인 중에 뜬 알림창 글자 (한 번 꺼내면 비워진다) */
  takeDialogs(): string[];
  sleep(ms: number): Promise<void>;
  now(): number;
  closed(): boolean;
}

export interface LoginContext {
  region: RegionCode;
  certName: string;
  /** 암호를 입력하기 직전에만 부른다 */
  getPassword(): string | undefined;
}

export interface LoginHooks {
  progress(message: string): void;
}

export type LoginOutcome = { state: 'done' | 'manual' | 'failed'; message: string; badPassword?: boolean };

export interface Timeouts {
  button: number;
  password: number;
  cell: number;
  loggedIn: number;
  menu: number;
  window: number;
  poll: number;
  /** 로그인 버튼이 가려지지 않은 채로 이만큼 유지돼야 누른다 (가림막이 걷힌 직후에는 화면 준비가 덜 됐다) */
  settle?: number;
  /** 버튼을 눌렀는데 인증서 창이 이 시간 안에 안 뜨면 한 번 더 누른다 */
  retryClick?: number;
}

export const DEFAULT_TIMEOUTS: Timeouts = { button: 30_000, password: 40_000, cell: 15_000, loggedIn: 60_000, menu: 20_000, window: 10_000, poll: 500, settle: 1500, retryClick: 8000 };

const LOGIN_BUTTONS = ['교육행정 전자서명 인증서 로그인', '인증서 로그인'] as const;
const NEIS_BUTTONS = ['인증서 로그인'] as const;
const GYO_MENU = '교육행정데이터통합관리';
const BAD_PASSWORD = /(암호|비밀번호)[^]*(틀|잘못|올바르|일치|오류|확인)/;

async function until(drv: PageDriver, ms: number, poll: number, test: () => Promise<boolean> | boolean): Promise<boolean> {
  const end = drv.now() + ms;
  for (;;) {
    if (drv.closed()) return false;
    if (await test()) return true;
    if (drv.now() >= end) return false;
    await drv.sleep(poll);
  }
}

async function portalDone(drv: PageDriver): Promise<boolean> {
  const u = drv.url();
  return u.includes('bpm_man_mn00_001') || u.includes('main.html') || (await drv.isVisible({ kind: 'text', text: '로그아웃' }));
}

const neisDone = (drv: PageDriver) => drv.isVisible({ kind: 'text', text: '로그아웃' });

async function gyoDone(drv: PageDriver): Promise<boolean> {
  return drv.url().includes('taskPotlMain') || (hostOf(drv.url()).endsWith('.edmgr.kr') && (await drv.isVisible({ kind: 'text', text: '로그아웃' })));
}

const manual = (message: string): LoginOutcome => ({ state: 'manual', message });

/** [인증서 로그인] → 인증서 칸 고르기 → 암호 → Enter → 로그인 확인. 암호 입력은 이 함수 안에서 최대 한 번. */
async function certLogin(drv: PageDriver, ctx: LoginContext, buttons: readonly string[], done: () => Promise<boolean>, hooks: LoginHooks, t: Timeouts): Promise<LoginOutcome> {
  const btn: Query = { kind: 'button', names: buttons };
  const ready = await until(drv, t.button, t.poll, async () => (await done()) || (await drv.isVisible(btn)));
  if (!ready) return manual('로그인 버튼이 보이지 않아요. 학교 밖이면 교육청 VPN 연결을 확인하고, 열린 창에서 직접 로그인해 주세요.');
  if (await done()) return { state: 'done', message: '이미 로그인되어 있어요.' };

  if (!isAllowedSiteUrl(drv.url())) return manual('예상하지 못한 주소라서 암호를 넣지 않았어요. 열린 창을 확인해 주세요.');

  // 업무포털은 화면이 뜬 뒤 "불러오는 중" 가림막이 버튼을 덮고, 가림막이 걷힌 직후에도 준비가 덜 돼 클릭이 무시된다.
  // 버튼이 가려지지 않은 상태로 잠시 유지될 때까지 기다린 뒤 누른다.
  hooks.progress('로그인 화면이 준비되기를 기다리는 중');
  const settle = t.settle ?? 1500;
  let since = drv.now();
  const settled = await until(drv, t.button, t.poll, async () => {
    if (!(await drv.isVisible(btn))) {
      since = drv.now();
      return false;
    }
    return drv.now() - since >= settle;
  });
  if (!settled) return manual('로그인 버튼이 안내창이나 불러오는 화면에 가려져 있어요. 열린 창에서 안내를 확인하고 직접 눌러 주세요.');

  hooks.progress('인증서 로그인 창을 여는 중');
  const pw: Query = { kind: 'password' };
  const pwEnd = drv.now() + t.password;
  let opened = false;
  for (let attempt = 0; attempt < 3 && !opened && drv.now() < pwEnd; attempt++) {
    if (await drv.isVisible(btn)) {
      if (attempt > 0) hooks.progress('인증서 창이 늦어 로그인 버튼을 한 번 더 눌러요');
      if (!(await drv.click(btn)) && attempt === 0) return manual('로그인 버튼을 누르지 못했어요. 열린 창에서 직접 눌러 주세요.');
    }
    opened = await until(drv, Math.max(0, Math.min(t.retryClick ?? 8000, pwEnd - drv.now())), t.poll, () => drv.isVisible(pw));
  }
  if (!opened) {
    return manual('인증서 창이 뜨지 않았어요. 인증서 프로그램(KCaseAgent)이 설치·실행 중인지 확인해 주세요.');
  }

  hooks.progress('인증서를 고르는 중');
  const cell: Query = { kind: 'cell', text: ctx.certName };
  if (!(await until(drv, t.cell, t.poll, () => drv.isVisible(cell)))) return manual('저장한 이름과 같은 인증서 칸을 찾지 못했어요. 설정의 인증서 이름을 확인해 주세요.');
  if (!(await drv.click(cell))) return manual('인증서 칸을 누르지 못했어요. 열린 창에서 직접 골라 주세요.');
  await drv.sleep(Math.min(400, t.poll));

  // 주소를 한 번 더 확인한 뒤에만 암호를 꺼낸다
  if (!isAllowedSiteUrl(drv.url())) return manual('예상하지 못한 주소라서 암호를 넣지 않았어요. 열린 창을 확인해 주세요.');
  let secret = ctx.getPassword();
  if (!secret) return manual('저장된 인증서 암호가 없어요. 열린 창에서 직접 입력하거나, 설정에서 암호를 저장해 주세요.');
  if (!(await drv.focus(pw))) return manual('암호 입력칸에 커서를 두지 못했어요. 열린 창에서 직접 입력해 주세요.');
  hooks.progress('암호를 입력하는 중');
  const expected = secret.length;
  try {
    await drv.typeSecret(secret);
  } finally {
    secret = undefined;
  }
  // 키보드 보안 처리 등으로 글자가 덜 들어갔으면 제출하지 않는다 — 틀린 암호로 인증서가 잠기는 것을 막는다
  const typed = drv.typedLength ? await drv.typedLength() : null;
  if (typed !== null && typed !== expected) {
    await drv.clearField?.();
    return manual('암호 글자가 제대로 들어가지 않아 제출하지 않았어요. 열린 창에서 직접 입력해 주세요.');
  }
  if (!isAllowedSiteUrl(drv.url())) return manual('예상하지 못한 주소라서 암호를 제출하지 않았어요. 열린 창을 확인해 주세요.');
  await drv.pressEnter();

  hooks.progress('로그인 확인 중');
  const end = drv.now() + t.loggedIn;
  for (;;) {
    if (drv.closed()) return { state: 'failed', message: '로그인 창이 닫혔어요.' };
    if (await done()) return { state: 'done', message: '로그인했어요.' };
    for (const d of drv.takeDialogs()) {
      if (BAD_PASSWORD.test(d)) return { state: 'failed', badPassword: true, message: '인증서 암호가 맞지 않는 것 같아요. 인증서가 잠기지 않도록 다시 시도하지 않았어요. 설정에서 암호를 다시 저장해 주세요.' };
    }
    if (drv.now() >= end) return manual('로그인이 끝났는지 확인하지 못했어요. 열린 창을 확인해 주세요.');
    await drv.sleep(t.poll);
  }
}

/** 선택한 사이트까지 로그인한다. 결과는 'done' | 'manual'(사람이 이어서) | 'failed'. */
export async function runLogin(drv: PageDriver, target: LoginTarget, ctx: LoginContext, hooks: LoginHooks, t: Timeouts = DEFAULT_TIMEOUTS): Promise<LoginOutcome> {
  const urls = siteUrls(ctx.region);

  if (target === 'neis') {
    hooks.progress('나이스에 접속하는 중');
    await drv.goto(urls.neis);
    const r = await certLogin(drv, ctx, NEIS_BUTTONS, () => neisDone(drv), hooks, t);
    return r.state === 'done' ? { state: 'done', message: '나이스에 로그인했어요.' } : r;
  }

  hooks.progress('업무포털에 접속하는 중');
  await drv.goto(urls.portal);
  const first = await certLogin(drv, ctx, LOGIN_BUTTONS, () => portalDone(drv), hooks, t);
  if (first.state !== 'done') return first;
  if (target === 'portal') return { state: 'done', message: '업무포털에 로그인했어요.' };

  if (target === 'edufine') {
    hooks.progress('에듀파인으로 이동하는 중');
    await drv.goto(urls.edufineMain);
    const ok = await until(drv, t.menu, t.poll, () => hostOf(drv.url()).startsWith('klef.'));
    return ok ? { state: 'done', message: '에듀파인을 열었어요.' } : manual('에듀파인 화면이 열렸는지 확인하지 못했어요. 열린 창을 확인해 주세요.');
  }

  // 교데통: 업무포털 메뉴 → 새 창(*.edmgr.kr) → 필요하면 한 번 더 인증서 로그인
  hooks.progress('교육행정데이터통합관리 메뉴를 찾는 중');
  const menu: Query = { kind: 'text', text: GYO_MENU };
  if (!(await until(drv, t.menu, t.poll, () => drv.isVisible(menu)))) return manual("업무포털 화면에서 '교육행정데이터통합관리' 메뉴를 찾지 못했어요. 열린 창에서 직접 눌러 주세요.");
  if (!(await drv.click(menu))) return manual('교데통 메뉴를 누르지 못했어요. 열린 창에서 직접 눌러 주세요.');
  if (!(await drv.followWindow('.edmgr.kr', t.window))) return manual('교데통 창이 열렸는지 확인하지 못했어요. 열린 창을 확인해 주세요.');
  if (await gyoDone(drv)) return { state: 'done', message: '교데통을 열었어요.' };
  hooks.progress('교데통 인증서 로그인');
  const second = await certLogin(drv, ctx, LOGIN_BUTTONS, () => gyoDone(drv), hooks, t);
  return second.state === 'done' ? { state: 'done', message: '교데통에 로그인했어요.' } : second;
}

/** 인증서 파일 이름("865홍길동001_sig.cer")에서 이름만 뽑는다 (파일 내용은 읽지 않는다) */
export function certNameFromFile(file: string): string | null {
  const m = /^\d*([가-힣A-Za-z]+)\d*_sig\.cer$/i.exec(file);
  return m ? m[1]! : null;
}

/** 화면에 보여 주는 자동 로그인 준비 상태 (암호·인증서 내용은 담지 않는다) */
export interface LoginStatus {
  /** Windows 데스크톱 앱에서만 true */
  available: boolean;
  /** available=false 일 때 이유 (화면에 그대로 보여 준다) */
  reason: string;
  config: LoginConfig | null;
  hasPassword: boolean;
  /** 지난 로그인에서 암호 오류 알림이 있었다 — 암호를 다시 저장할 때까지 자동 입력하지 않는다 */
  passwordSuspect: boolean;
  /** 인증서 프로그램(KCaseAgent) 상태. 확인할 수 없으면 null */
  agent: { installed: boolean; running: boolean } | null;
  /** C:\GPKI 에서 찾은 인증서 이름 후보 (이름만, 파일 내용은 읽지 않는다) */
  certNames: string[];
  /** 지금 로그인 중인 사이트 */
  busy: LoginTarget | null;
  /** 고른 지역의 주소들 (화면 표시용) */
  urls: SiteUrls | null;
}

export const TARGET_LABEL: Record<LoginTarget, string> = {
  portal: '업무포털',
  edufine: '에듀파인',
  neis: '나이스',
  gyodetong: '교데통',
};
