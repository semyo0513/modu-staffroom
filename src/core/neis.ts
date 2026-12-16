/**
 * NEIS 교육정보 개방포털(open.neis.go.kr) 조회 — 학교 검색 · 급식 식단 · 학급 시간표 · 학사일정.
 *
 * - 순수 TypeScript. 네트워크(fetch)는 주입받는다: Electron은 main 프로세스의 fetch, 웹 데모는 예시 데이터(DemoNeis).
 * - 공개 데이터만 다룬다(학교명·코드·급식·시간표·학사일정). 학생·교직원 개인정보는 다루지 않는다.
 * - 인증키(KEY)는 선택이다. 키가 없으면 NEIS가 한 번에 최대 5건만 돌려주므로 `limited`로 알린다.
 * - 응답은 신뢰하지 않는다: 모양을 확인하고, 표시용 문자열에서 HTML 태그를 지운다.
 */
import type { SchoolCard } from './types';
import { UserError } from './util';

export const NEIS_HUB = 'https://open.neis.go.kr/hub/';

export interface Office {
  /** NEIS 시도교육청 코드 (ATPT_OFCDC_SC_CODE) */
  code: string;
  name: string;
  short: string;
}

export const OFFICES: readonly Office[] = [
  { code: 'B10', name: '서울특별시교육청', short: '서울' },
  { code: 'C10', name: '부산광역시교육청', short: '부산' },
  { code: 'D10', name: '대구광역시교육청', short: '대구' },
  { code: 'E10', name: '인천광역시교육청', short: '인천' },
  { code: 'F10', name: '광주광역시교육청', short: '광주' },
  { code: 'G10', name: '대전광역시교육청', short: '대전' },
  { code: 'H10', name: '울산광역시교육청', short: '울산' },
  { code: 'I10', name: '세종특별자치시교육청', short: '세종' },
  { code: 'J10', name: '경기도교육청', short: '경기' },
  { code: 'K10', name: '강원특별자치도교육청', short: '강원' },
  { code: 'M10', name: '충청북도교육청', short: '충북' },
  { code: 'N10', name: '충청남도교육청', short: '충남' },
  { code: 'P10', name: '전북특별자치도교육청', short: '전북' },
  { code: 'Q10', name: '전라남도교육청', short: '전남' },
  { code: 'R10', name: '경상북도교육청', short: '경북' },
  { code: 'S10', name: '경상남도교육청', short: '경남' },
  { code: 'T10', name: '제주특별자치도교육청', short: '제주' },
];

export const officeByCode = (code: string): Office | undefined => OFFICES.find((o) => o.code === code);

/* ───────── 결과 형태 ───────── */

export interface NeisSchool {
  officeCode: string;
  officeName: string;
  schoolCode: string;
  schoolName: string;
  schoolKind: string;
  address: string;
  tel: string;
  homepage: string;
}

export interface NeisDish {
  name: string;
  /** 알레르기 유발 식재료 번호 (1~19) */
  allergens: number[];
}

export interface NeisMeal {
  ymd: string;
  /** 조식 · 중식 · 석식 */
  type: string;
  dishes: NeisDish[];
  calories: string;
  origin: string[];
  nutrition: string[];
}

export interface NeisPeriod {
  period: number;
  subject: string;
}

export interface NeisTimetableDay {
  ymd: string;
  periods: NeisPeriod[];
}

export interface NeisEvent {
  ymd: string;
  name: string;
  content: string;
  /** 휴업일·공휴일 등 (해당 없으면 빈 문자열) */
  dayType: string;
}

export interface NeisPage<T> {
  items: T[];
  source: 'neis' | 'demo';
  /** 인증키가 없어 일부만 받았을 가능성이 있다 */
  limited: boolean;
  notice?: string;
}

export const ALLERGENS: Readonly<Record<number, string>> = {
  1: '난류',
  2: '우유',
  3: '메밀',
  4: '땅콩',
  5: '대두',
  6: '밀',
  7: '고등어',
  8: '게',
  9: '새우',
  10: '돼지고기',
  11: '복숭아',
  12: '토마토',
  13: '아황산류',
  14: '호두',
  15: '닭고기',
  16: '쇠고기',
  17: '오징어',
  18: '조개류',
  19: '잣',
};

/* ───────── 입력 검증 ───────── */

export const YMD = /^\d{8}$/;
const OFFICE = /^[A-Z]\d{2}$/;
const SCHOOL = /^\d{7}$/;

function assertYmd(v: string, label: string): void {
  if (!YMD.test(v)) throw new UserError(`${label} 날짜 형식이 올바르지 않습니다.`);
  const y = +v.slice(0, 4);
  const m = +v.slice(4, 6);
  const d = +v.slice(6, 8);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (y < 2000 || y > 2100 || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) throw new UserError(`${label} 날짜가 올바르지 않습니다.`);
}

function assertRange(from: string, to: string): void {
  assertYmd(from, '시작');
  assertYmd(to, '끝');
  if (to < from) throw new UserError('끝 날짜가 시작 날짜보다 빠릅니다.');
  const days = (Date.UTC(+to.slice(0, 4), +to.slice(4, 6) - 1, +to.slice(6, 8)) - Date.UTC(+from.slice(0, 4), +from.slice(4, 6) - 1, +from.slice(6, 8))) / 86_400_000;
  if (days > 92) throw new UserError('한 번에 조회할 수 있는 기간은 최대 3개월입니다.');
}

function assertSchool(officeCode: string, schoolCode: string): void {
  if (!OFFICE.test(officeCode) || !SCHOOL.test(schoolCode)) throw new UserError('먼저 학교를 검색해서 선택해 주세요.');
}

/** 3월에 시작하는 학년도 — 1~2월은 전년도에 속한다 */
export function academicYear(ymd: string): string {
  const y = +ymd.slice(0, 4);
  const m = +ymd.slice(4, 6);
  return String(m >= 3 ? y : y - 1);
}

/* ───────── 응답 해석 ───────── */

type Row = Record<string, unknown>;

const str = (v: unknown, max = 400): string => (typeof v === 'string' ? v.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '');

const lines = (v: unknown): string[] =>
  typeof v === 'string'
    ? v
        .split(/<br\s*\/?>/i)
        .map((x) => str(x, 200))
        .filter(Boolean)
    : [];

/** "달걀국 (1.5.6)" → { name: '달걀국', allergens: [1,5,6] } */
export function parseDish(raw: string): NeisDish {
  const m = /^(.*?)\s*\(((?:\d{1,2}\.)*\d{1,2})\)\s*$/.exec(raw);
  if (!m) return { name: raw.trim(), allergens: [] };
  const allergens = [...new Set(m[2]!.split('.').map(Number).filter((n) => n >= 1 && n <= 19))].sort((a, b) => a - b);
  return { name: (m[1] ?? '').trim() || raw.trim(), allergens };
}

const ERROR_TEXT: Record<string, string> = {
  'ERROR-290': 'NEIS 인증키가 올바르지 않아요. 설정에서 인증키를 다시 확인해 주세요.',
  'ERROR-300': '조회에 필요한 값이 빠졌어요. 학교를 다시 선택해 주세요.',
  'ERROR-310': '없는 조회 항목이에요. 앱을 최신 버전으로 업데이트해 주세요.',
  'ERROR-333': '조회 값 형식이 올바르지 않아요.',
  'ERROR-336': 'NEIS가 한 번에 돌려줄 수 있는 건수를 넘었어요. 기간을 줄여 주세요.',
  'ERROR-337': '오늘 NEIS 조회 횟수를 모두 썼어요. 내일 다시 시도해 주세요.',
  'ERROR-500': 'NEIS 서버에 일시적인 문제가 있어요. 잠시 후 다시 시도해 주세요.',
  'ERROR-600': 'NEIS 데이터베이스 연결에 문제가 있어요. 잠시 후 다시 시도해 주세요.',
  'ERROR-601': 'NEIS SQL 처리에 문제가 있어요. 잠시 후 다시 시도해 주세요.',
  'INFO-300': 'NEIS 인증키 사용이 제한되었어요. 인증키를 확인해 주세요.',
};

interface Parsed {
  rows: Row[];
  total: number | null;
}

/** 개방포털 응답 → 행 목록. 데이터 없음(INFO-200)은 빈 목록, 그 외 오류는 사용자 문장으로 바꿔 던진다. */
export function parseResponse(service: string, data: unknown): Parsed {
  if (!data || typeof data !== 'object') throw new UserError('NEIS 응답을 읽지 못했어요.');
  const obj = data as Record<string, unknown>;
  const top = obj.RESULT as { CODE?: unknown; MESSAGE?: unknown } | undefined;
  if (top && typeof top.CODE === 'string') {
    if (top.CODE === 'INFO-200') return { rows: [], total: 0 };
    throw new UserError(ERROR_TEXT[top.CODE] ?? `NEIS가 조회를 거절했어요 (${top.CODE}).`);
  }
  const block = obj[service];
  if (!Array.isArray(block)) throw new UserError('NEIS 응답 형식이 예상과 달라요.');
  let total: number | null = null;
  let rows: Row[] = [];
  for (const part of block as unknown[]) {
    if (!part || typeof part !== 'object') continue;
    const p = part as { head?: unknown; row?: unknown };
    if (Array.isArray(p.head)) {
      for (const h of p.head as unknown[]) {
        const c = (h as { list_total_count?: unknown } | null)?.list_total_count;
        if (typeof c === 'number') total = c;
        const code = (h as { RESULT?: { CODE?: unknown } } | null)?.RESULT?.CODE;
        if (typeof code === 'string' && code !== 'INFO-000') {
          if (code === 'INFO-200') return { rows: [], total: 0 };
          throw new UserError(ERROR_TEXT[code] ?? `NEIS가 조회를 거절했어요 (${code}).`);
        }
      }
    }
    if (Array.isArray(p.row)) rows = (p.row as unknown[]).filter((r): r is Row => !!r && typeof r === 'object');
  }
  return { rows, total };
}

/* ───────── 조회 원본(진짜/데모 공통) ───────── */

export interface NeisSource {
  readonly kind: 'neis' | 'demo';
  searchSchools(q: { officeCode?: string; name: string }): Promise<NeisPage<NeisSchool>>;
  meals(q: { officeCode: string; schoolCode: string; from: string; to: string }): Promise<NeisPage<NeisMeal>>;
  timetable(q: { officeCode: string; schoolCode: string; schoolKind: string; grade: number; classNo: number; from: string; to: string }): Promise<NeisPage<NeisTimetableDay>>;
  schedule(q: { officeCode: string; schoolCode: string; from: string; to: string }): Promise<NeisPage<NeisEvent>>;
}

export type FetchLike = (url: string, init: { signal: AbortSignal; headers?: Record<string, string> }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

const TIMETABLE_SERVICE: Record<string, string> = {
  초등학교: 'elsTimetable',
  중학교: 'misTimetable',
  고등학교: 'hisTimetable',
  특수학교: 'spsTimetable',
};

export class NeisClient implements NeisSource {
  readonly kind = 'neis' as const;

  constructor(
    private readonly fetchFn: FetchLike,
    private readonly getKey: () => string | undefined,
    private readonly timeoutMs = 10_000,
  ) {}

  private async call(service: string, params: Record<string, string>): Promise<Parsed & { keyed: boolean }> {
    const key = this.getKey()?.trim();
    const q = new URLSearchParams({ Type: 'json', pIndex: '1', pSize: key ? '1000' : '5', ...params });
    if (key) q.set('KEY', key);
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), this.timeoutMs);
    try {
      // Accept: application/json 을 보내면 개방포털이 HTTP 500을 돌려준다(2026-12 확인) — 형식은 Type=json으로만 정한다.
      const res = await this.fetchFn(`${NEIS_HUB}${service}?${q.toString()}`, { signal: ac.signal, headers: { Accept: '*/*' } });
      if (!res.ok) throw new UserError(`NEIS 서버가 오류를 돌려줬어요 (HTTP ${res.status}).`);
      return { ...parseResponse(service, await res.json()), keyed: !!key };
    } catch (e) {
      if (e instanceof UserError) throw e;
      // 주소(인증키 포함)가 오류 메시지에 섞이지 않도록 원문은 버린다
      throw new UserError(ac.signal.aborted ? 'NEIS 응답이 너무 늦어요. 잠시 후 다시 시도해 주세요.' : 'NEIS에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.');
    } finally {
      clearTimeout(timer);
    }
  }

  private page<T>(r: Parsed & { keyed: boolean }, items: T[]): NeisPage<T> {
    const limited = !r.keyed && (r.total !== null ? r.total > r.rows.length : r.rows.length >= 5);
    return { items, source: 'neis', limited, notice: limited ? 'NEIS 인증키가 없어 일부만 보일 수 있어요. 설정에서 인증키를 등록하면 전체를 볼 수 있어요.' : undefined };
  }

  async searchSchools(q: { officeCode?: string; name: string }): Promise<NeisPage<NeisSchool>> {
    const name = q.name.trim();
    if (name.length < 2 || name.length > 30 || /[<>{}\\]/.test(name)) throw new UserError('학교 이름을 2글자 이상 입력해 주세요.');
    if (q.officeCode && !OFFICE.test(q.officeCode)) throw new UserError('교육청 선택이 올바르지 않습니다.');
    const r = await this.call('schoolInfo', { SCHUL_NM: name, ...(q.officeCode ? { ATPT_OFCDC_SC_CODE: q.officeCode } : {}) });
    const items = r.rows
      .map((x): NeisSchool => ({
        officeCode: str(x.ATPT_OFCDC_SC_CODE, 3),
        officeName: str(x.ATPT_OFCDC_SC_NM, 30),
        schoolCode: str(x.SD_SCHUL_CODE, 7),
        schoolName: str(x.SCHUL_NM, 40),
        schoolKind: str(x.SCHUL_KND_SC_NM, 20),
        address: str(x.ORG_RDNMA),
        tel: str(x.ORG_TELNO, 30),
        homepage: str(x.HMPG_ADRES, 200),
      }))
      .filter((s) => OFFICE.test(s.officeCode) && SCHOOL.test(s.schoolCode) && s.schoolName);
    return this.page(r, items);
  }

  async meals(q: { officeCode: string; schoolCode: string; from: string; to: string }): Promise<NeisPage<NeisMeal>> {
    assertSchool(q.officeCode, q.schoolCode);
    assertRange(q.from, q.to);
    const r = await this.call('mealServiceDietInfo', { ATPT_OFCDC_SC_CODE: q.officeCode, SD_SCHUL_CODE: q.schoolCode, MLSV_FROM_YMD: q.from, MLSV_TO_YMD: q.to });
    const items = r.rows
      .map((x): NeisMeal => ({
        ymd: str(x.MLSV_YMD, 8),
        type: str(x.MMEAL_SC_NM, 10) || '중식',
        dishes: lines(x.DDISH_NM).map(parseDish),
        calories: str(x.CAL_INFO, 30),
        origin: lines(x.ORPLC_INFO),
        nutrition: lines(x.NTR_INFO),
      }))
      .filter((m) => YMD.test(m.ymd))
      .sort((a, b) => a.ymd.localeCompare(b.ymd) || mealOrder(a.type) - mealOrder(b.type));
    return this.page(r, items);
  }

  async timetable(q: { officeCode: string; schoolCode: string; schoolKind: string; grade: number; classNo: number; from: string; to: string }): Promise<NeisPage<NeisTimetableDay>> {
    assertSchool(q.officeCode, q.schoolCode);
    assertRange(q.from, q.to);
    const service = TIMETABLE_SERVICE[q.schoolKind];
    if (!service) throw new UserError(`${q.schoolKind || '이 학교 종류'}는 NEIS 시간표 조회를 지원하지 않아요.`);
    if (!Number.isInteger(q.grade) || q.grade < 1 || q.grade > 6 || !Number.isInteger(q.classNo) || q.classNo < 1 || q.classNo > 40) throw new UserError('학년·반을 확인해 주세요.');
    const r = await this.call(service, {
      ATPT_OFCDC_SC_CODE: q.officeCode,
      SD_SCHUL_CODE: q.schoolCode,
      AY: academicYear(q.from),
      GRADE: String(q.grade),
      CLASS_NM: String(q.classNo),
      TI_FROM_YMD: q.from,
      TI_TO_YMD: q.to,
    });
    const byDay = new Map<string, NeisPeriod[]>();
    for (const x of r.rows) {
      const ymd = str(x.ALL_TI_YMD, 8);
      const period = Number(str(x.PERIO, 3));
      const subject = str(x.ITRT_CNTNT, 60);
      if (!YMD.test(ymd) || !Number.isInteger(period) || period < 1 || !subject) continue;
      const list = byDay.get(ymd) ?? [];
      if (!list.some((p) => p.period === period)) list.push({ period, subject });
      byDay.set(ymd, list);
    }
    const items = [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([ymd, periods]) => ({ ymd, periods: periods.sort((a, b) => a.period - b.period) }));
    return this.page(r, items);
  }

  async schedule(q: { officeCode: string; schoolCode: string; from: string; to: string }): Promise<NeisPage<NeisEvent>> {
    assertSchool(q.officeCode, q.schoolCode);
    assertRange(q.from, q.to);
    const r = await this.call('SchoolSchedule', { ATPT_OFCDC_SC_CODE: q.officeCode, SD_SCHUL_CODE: q.schoolCode, AA_FROM_YMD: q.from, AA_TO_YMD: q.to });
    const seen = new Set<string>();
    const items: NeisEvent[] = [];
    for (const x of r.rows) {
      const ev: NeisEvent = {
        ymd: str(x.AA_YMD, 8),
        name: str(x.EVENT_NM, 80),
        content: str(x.EVENT_CNTNT, 200),
        dayType: str(x.SBTR_DD_SC_NM, 20).replace(/^해당\s*없음$/, ''),
      };
      const k = `${ev.ymd}|${ev.name}`;
      if (!YMD.test(ev.ymd) || !ev.name || seen.has(k)) continue;
      seen.add(k);
      items.push(ev);
    }
    items.sort((a, b) => a.ymd.localeCompare(b.ymd));
    return this.page(r, items);
  }
}

const mealOrder = (t: string): number => (t === '조식' ? 0 : t === '중식' ? 1 : t === '석식' ? 2 : 3);

/* ───────── 짧은 시간 캐시 ───────── */

/** 같은 조회를 곧바로 되풀이하지 않도록 잠깐 기억한다 (급식 30분, 시간표 10분, 검색 5분). */
export class CachedNeis implements NeisSource {
  private readonly cache = new Map<string, { at: number; value: unknown }>();

  constructor(
    private readonly inner: NeisSource,
    private readonly now: () => number = Date.now,
  ) {}

  get kind(): 'neis' | 'demo' {
    return this.inner.kind;
  }

  /** 인증키가 바뀌면 이전 결과를 버린다 */
  clear(): void {
    this.cache.clear();
  }

  private async memo<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
    const hit = this.cache.get(key);
    if (hit && this.now() - hit.at < ttlMs) return hit.value as T;
    const value = await load();
    if (this.cache.size > 200) this.cache.clear();
    this.cache.set(key, { at: this.now(), value });
    return value;
  }

  searchSchools(q: { officeCode?: string; name: string }) {
    return this.memo(`s|${q.officeCode ?? ''}|${q.name.trim()}`, 300_000, () => this.inner.searchSchools(q));
  }
  meals(q: { officeCode: string; schoolCode: string; from: string; to: string }) {
    return this.memo(`m|${q.officeCode}|${q.schoolCode}|${q.from}|${q.to}`, 1_800_000, () => this.inner.meals(q));
  }
  timetable(q: { officeCode: string; schoolCode: string; schoolKind: string; grade: number; classNo: number; from: string; to: string }) {
    return this.memo(`t|${q.officeCode}|${q.schoolCode}|${q.grade}|${q.classNo}|${q.from}|${q.to}`, 600_000, () => this.inner.timetable(q));
  }
  schedule(q: { officeCode: string; schoolCode: string; from: string; to: string }) {
    return this.memo(`e|${q.officeCode}|${q.schoolCode}|${q.from}|${q.to}`, 1_800_000, () => this.inner.schedule(q));
  }
}

/* ───────── 웹 데모용 예시 데이터 ───────── */

export const DEMO_SCHOOL: NeisSchool = {
  officeCode: 'S10',
  officeName: '경상남도교육청',
  schoolCode: '9999999',
  schoolName: '예시중학교',
  schoolKind: '중학교',
  address: '(예시 주소) 데모용 가상의 학교입니다',
  tel: '',
  homepage: '',
};

const DEMO_MENUS: ReadonlyArray<readonly string[]> = [
  ['잡곡밥', '미역국 (5.6.9.13)', '닭불고기 (5.6.13.15)', '시금치나물 (5.6)', '배추김치 (9)', '요구르트 (2)'],
  ['현미밥', '된장찌개 (5.6.9.13)', '고등어구이 (7)', '콩나물무침 (5.6)', '깍두기 (9)', '사과'],
  ['쌀밥', '떡국 (5.6.16)', '돼지불고기 (5.6.10)', '브로콜리숙회 (5.6.13)', '배추김치 (9)', '우유 (2)'],
  ['보리밥', '순두부찌개 (1.5.6.9.18)', '달걀말이 (1)', '잔멸치볶음 (5.6.9)', '열무김치 (9)', '귤'],
  ['카레라이스 (5.6.13.16)', '유부된장국 (5.6.13)', '군만두 (1.5.6.10)', '양배추샐러드 (1.2.5.6.13)', '단무지', '바나나'],
];

const DEMO_SUBJECTS = ['국어', '수학', '영어', '과학', '사회', '체육', '음악', '미술', '기술가정', '도덕', '창체'];

function ymdToDate(ymd: string): Date {
  return new Date(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8));
}
const pad = (n: number) => String(n).padStart(2, '0');
export const dateToYmd = (d: Date) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;

function weekdays(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = ymdToDate(from); dateToYmd(d) <= to; d.setDate(d.getDate() + 1)) {
    if (d.getDay() !== 0 && d.getDay() !== 6) out.push(dateToYmd(d));
  }
  return out;
}

/** 웹 데모에서 쓰는 가짜 조회기 — 실제 NEIS에 접속하지 않는다. 화면에 "예시 데이터"로 표시된다. */
export class DemoNeis implements NeisSource {
  readonly kind = 'demo' as const;
  private static readonly NOTICE = '웹 데모의 예시 데이터예요. 실제 학교 정보는 데스크톱 앱에서 조회됩니다.';

  private wrap<T>(items: T[], notice = DemoNeis.NOTICE): NeisPage<T> {
    return { items, source: 'demo', limited: false, notice };
  }

  async searchSchools(q: { officeCode?: string; name: string }): Promise<NeisPage<NeisSchool>> {
    const name = q.name.trim();
    if (name.length < 2) throw new UserError('학교 이름을 2글자 이상 입력해 주세요.');
    const hit = '예시중학교'.includes(name) || name.includes('예시');
    return this.wrap(hit && (!q.officeCode || q.officeCode === DEMO_SCHOOL.officeCode) ? [DEMO_SCHOOL] : [], hit ? DemoNeis.NOTICE : "웹 데모에서는 '예시'를 검색해 보세요. (실제 학교 검색은 데스크톱 앱에서)");
  }

  async meals(q: { officeCode: string; schoolCode: string; from: string; to: string }): Promise<NeisPage<NeisMeal>> {
    assertRange(q.from, q.to);
    const items = weekdays(q.from, q.to).map((ymd, i): NeisMeal => ({
      ymd,
      type: '중식',
      dishes: DEMO_MENUS[(+ymd.slice(6, 8) + i) % DEMO_MENUS.length]!.map(parseDish),
      calories: '650.0 Kcal',
      origin: ['쌀 : 국내산', '배추김치 : 국내산'],
      nutrition: ['탄수화물(g) : 90.5', '단백질(g) : 28.1', '지방(g) : 18.4'],
    }));
    return this.wrap(items);
  }

  async timetable(q: { officeCode: string; schoolCode: string; schoolKind: string; grade: number; classNo: number; from: string; to: string }): Promise<NeisPage<NeisTimetableDay>> {
    assertRange(q.from, q.to);
    const items = weekdays(q.from, q.to).map((ymd): NeisTimetableDay => {
      const wd = ymdToDate(ymd).getDay();
      const count = wd === 3 ? 6 : 7;
      return { ymd, periods: Array.from({ length: count }, (_, i) => ({ period: i + 1, subject: DEMO_SUBJECTS[(wd * 3 + i * 2 + q.grade + q.classNo) % DEMO_SUBJECTS.length]! })) };
    });
    return this.wrap(items);
  }

  async schedule(q: { officeCode: string; schoolCode: string; from: string; to: string }): Promise<NeisPage<NeisEvent>> {
    assertRange(q.from, q.to);
    const first = weekdays(q.from, q.to)[0];
    return this.wrap(first ? [{ ymd: first, name: '예시 학교 행사', content: '데모용 예시 일정입니다.', dayType: '' }] : []);
  }
}

/* ───────── 날짜 도우미 (화면·테스트 공용) ───────── */

/** 기준일이 속한 주의 월요일~금요일 (YYYYMMDD) */
/**
 * 조회 요청에 넘길 날짜 범위만 뽑는다.
 * 데스크톱 앱의 IPC 검사는 정해진 항목(from·to) 밖의 값이 섞이면 요청을 거부하므로,
 * weekRange()의 days, monthRange()의 label 같은 화면용 값은 빼고 보낸다.
 */
export function dateRangeArg(r: { from: string; to: string }): { from: string; to: string } {
  return { from: r.from, to: r.to };
}

export function weekRange(base: Date): { from: string; to: string; days: string[] } {
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate());
  const shift = (d.getDay() + 6) % 7; // 월요일=0
  d.setDate(d.getDate() - shift);
  const days: string[] = [];
  for (let i = 0; i < 5; i++) {
    days.push(dateToYmd(d));
    d.setDate(d.getDate() + 1);
  }
  return { from: days[0]!, to: days[4]!, days };
}

export function addDaysYmd(ymd: string, n: number): string {
  const d = ymdToDate(ymd);
  d.setDate(d.getDate() + n);
  return dateToYmd(d);
}

export const formatYmd = (ymd: string): string => `${+ymd.slice(4, 6)}월 ${+ymd.slice(6, 8)}일`;
export const WEEKDAY_KO = ['일', '월', '화', '수', '목', '금', '토'] as const;
export const weekdayOf = (ymd: string): string => WEEKDAY_KO[ymdToDate(ymd).getDay()]!;

/* ───────── 화면용 조회 API (선택한 학교 기준) ───────── */

export interface NeisApi {
  neisSearchSchools(q: { officeCode?: string; name: string }): Promise<NeisPage<NeisSchool>>;
  neisMeals(q: { from: string; to: string }): Promise<NeisPage<NeisMeal>>;
  neisTimetable(q: { from: string; to: string }): Promise<NeisPage<NeisTimetableDay>>;
  neisSchedule(q: { from: string; to: string }): Promise<NeisPage<NeisEvent>>;
}

/** 학교 정보 카드에 고른 NEIS 학교를 기준으로 조회한다. 학교를 아직 안 골랐으면 안내 문장으로 거절한다. */
export function createNeisApi(source: NeisSource, getCard: () => SchoolCard): NeisApi {
  const school = () => {
    const ref = getCard().neis;
    if (!ref) throw new UserError('먼저 학교를 검색해서 선택해 주세요.');
    return ref;
  };
  return {
    neisSearchSchools: (q) => source.searchSchools(q),
    neisMeals: (q) => source.meals({ officeCode: school().officeCode, schoolCode: school().schoolCode, ...q }),
    neisTimetable: (q) => {
      const ref = school();
      const card = getCard();
      return source.timetable({ officeCode: ref.officeCode, schoolCode: ref.schoolCode, schoolKind: ref.schoolKind, grade: card.grade, classNo: card.classNo, ...q });
    },
    neisSchedule: (q) => source.schedule({ officeCode: school().officeCode, schoolCode: school().schoolCode, ...q }),
  };
}
