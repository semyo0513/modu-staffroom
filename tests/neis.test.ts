import { describe, expect, it } from 'vitest';
import {
  CachedNeis,
  DEMO_SCHOOL,
  DemoNeis,
  NeisClient,
  academicYear,
  addDaysYmd,
  parseDish,
  parseResponse,
  weekRange,
  type FetchLike,
} from '../src/core/neis';

const head = (total: number, code = 'INFO-000') => ({ head: [{ list_total_count: total }, { RESULT: { CODE: code, MESSAGE: 'x' } }] });
const body = (service: string, rows: unknown[], total = rows.length) => ({ [service]: [head(total), { row: rows }] });

function fakeFetch(respond: (url: URL) => unknown, calls: URL[] = []): FetchLike {
  return async (u) => {
    const url = new URL(u);
    calls.push(url);
    return { ok: true, status: 200, json: async () => respond(url) };
  };
}

describe('급식 메뉴 해석', () => {
  it('알레르기 번호를 분리한다', () => {
    expect(parseDish('달걀국 (1.5.6.13)')).toEqual({ name: '달걀국', allergens: [1, 5, 6, 13] });
    expect(parseDish('쌀밥')).toEqual({ name: '쌀밥', allergens: [] });
    expect(parseDish('쌀밥(현미) (5)')).toEqual({ name: '쌀밥(현미)', allergens: [5] });
    expect(parseDish('이상한 (99)')).toEqual({ name: '이상한', allergens: [] }); // 범위 밖 번호는 버린다
    expect(parseDish('이상한 (99.100)').name).toBe('이상한 (99.100)'); // 해석할 수 없으면 원문 그대로
    expect(parseDish('중복 (2.2.1)').allergens).toEqual([1, 2]);
  });
});

describe('응답 해석', () => {
  it('데이터 없음은 빈 목록, 오류 코드는 사용자 문장', () => {
    expect(parseResponse('x', { RESULT: { CODE: 'INFO-200', MESSAGE: '없음' } }).rows).toEqual([]);
    expect(() => parseResponse('x', { RESULT: { CODE: 'ERROR-290', MESSAGE: 'k' } })).toThrow(/인증키/);
    expect(() => parseResponse('x', { RESULT: { CODE: 'ERROR-999', MESSAGE: 'k' } })).toThrow(/ERROR-999/);
    expect(() => parseResponse('x', 'nope')).toThrow(/읽지 못/);
    expect(() => parseResponse('x', { other: [] })).toThrow(/형식/);
    expect(parseResponse('x', body('x', [{ a: 1 }, 'bad', null], 3)).rows).toEqual([{ a: 1 }]);
  });
});

describe('NeisClient', () => {
  it('학교 검색: 인증키가 없으면 5건 제한을 알리고, 주소·코드 형식을 거른다', async () => {
    const calls: URL[] = [];
    const c = new NeisClient(
      fakeFetch(() => body('schoolInfo', [
        { ATPT_OFCDC_SC_CODE: 'S10', ATPT_OFCDC_SC_NM: '경상남도교육청', SD_SCHUL_CODE: '1234567', SCHUL_NM: '가나중학교', SCHUL_KND_SC_NM: '중학교', ORG_RDNMA: '<b>어딘가</b> 1', HMPG_ADRES: 'http://a.kr' },
        { ATPT_OFCDC_SC_CODE: '???', SD_SCHUL_CODE: 'abc', SCHUL_NM: '이상한학교' },
      ], 9), calls),
      () => undefined,
    );
    const r = await c.searchSchools({ officeCode: 'S10', name: ' 가나 ' });
    expect(r.items).toHaveLength(1);
    expect(r.items[0]).toMatchObject({ schoolCode: '1234567', schoolName: '가나중학교', address: '어딘가 1' });
    expect(r.limited).toBe(true);
    expect(r.notice).toMatch(/인증키/);
    expect(calls[0]!.origin + calls[0]!.pathname).toBe('https://open.neis.go.kr/hub/schoolInfo');
    expect(calls[0]!.searchParams.get('SCHUL_NM')).toBe('가나');
    expect(calls[0]!.searchParams.get('ATPT_OFCDC_SC_CODE')).toBe('S10');
    expect(calls[0]!.searchParams.get('pSize')).toBe('5');
    expect(calls[0]!.searchParams.has('KEY')).toBe(false);
  });

  it('인증키가 있으면 전체를 요청하고, 오류 문구에 키가 섞이지 않는다', async () => {
    const calls: URL[] = [];
    const ok = new NeisClient(fakeFetch(() => body('schoolInfo', []), calls), () => 'SECRETKEY123');
    const r = await ok.searchSchools({ name: '가나' });
    expect(r.limited).toBe(false);
    expect(calls[0]!.searchParams.get('KEY')).toBe('SECRETKEY123');
    expect(calls[0]!.searchParams.get('pSize')).toBe('1000');

    const bad = new NeisClient(async () => { throw new Error('connect ECONNREFUSED https://open.neis.go.kr/hub/x?KEY=SECRETKEY123'); }, () => 'SECRETKEY123');
    const e = await bad.searchSchools({ name: '가나' }).catch((x: Error) => x);
    expect((e as Error).message).toMatch(/연결하지 못/);
    expect((e as Error).message).not.toContain('SECRETKEY123');
  });

  it('입력 검증: 짧은 이름·잘못된 코드·날짜·기간', async () => {
    const c = new NeisClient(fakeFetch(() => body('x', [])), () => 'k');
    await expect(c.searchSchools({ name: '가' })).rejects.toThrow(/2글자/);
    await expect(c.searchSchools({ name: '가나<script>' })).rejects.toThrow();
    await expect(c.meals({ officeCode: 'bad', schoolCode: '1234567', from: '20261201', to: '20261205' })).rejects.toThrow(/학교를/);
    await expect(c.meals({ officeCode: 'S10', schoolCode: '1234567', from: '2026-12-01', to: '20261205' })).rejects.toThrow(/형식/);
    await expect(c.meals({ officeCode: 'S10', schoolCode: '1234567', from: '20261302', to: '20261305' })).rejects.toThrow(/올바르지/);
    await expect(c.meals({ officeCode: 'S10', schoolCode: '1234567', from: '20261205', to: '20261201' })).rejects.toThrow(/빠릅니다/);
    await expect(c.meals({ officeCode: 'S10', schoolCode: '1234567', from: '20260101', to: '20260801' })).rejects.toThrow(/3개월/);
  });

  it('급식: 날짜·끼니 순으로 정렬하고 메뉴를 나눈다', async () => {
    const calls: URL[] = [];
    const c = new NeisClient(
      fakeFetch(() => body('mealServiceDietInfo', [
        { MLSV_YMD: '20261202', MMEAL_SC_NM: '중식', DDISH_NM: '밥<br/>국 (5.6)', CAL_INFO: '600 Kcal', ORPLC_INFO: '쌀 : 국내산<br/>', NTR_INFO: '단백질(g) : 20' },
        { MLSV_YMD: '20261201', MMEAL_SC_NM: '석식', DDISH_NM: '빵' },
        { MLSV_YMD: '20261201', MMEAL_SC_NM: '중식', DDISH_NM: '밥' },
        { MLSV_YMD: 'bad', DDISH_NM: 'x' },
      ]), calls),
      () => 'k',
    );
    const r = await c.meals({ officeCode: 'S10', schoolCode: '1234567', from: '20261201', to: '20261205' });
    expect(r.items.map((m) => `${m.ymd}${m.type}`)).toEqual(['20261201중식', '20261201석식', '20261202중식']);
    expect(r.items[2]!.dishes).toEqual([{ name: '밥', allergens: [] }, { name: '국', allergens: [5, 6] }]);
    expect(r.items[2]!.origin).toEqual(['쌀 : 국내산']);
    expect(calls[0]!.searchParams.get('MLSV_FROM_YMD')).toBe('20261201');
  });

  it('시간표: 학교 종류별 서비스·학년도·중복 교시 제거', async () => {
    const calls: URL[] = [];
    const c = new NeisClient(
      fakeFetch(() => body('misTimetable', [
        { ALL_TI_YMD: '20260203', PERIO: '2', ITRT_CNTNT: '수학' },
        { ALL_TI_YMD: '20260203', PERIO: '1', ITRT_CNTNT: '국어' },
        { ALL_TI_YMD: '20260203', PERIO: '1', ITRT_CNTNT: '중복' },
        { ALL_TI_YMD: '20260203', PERIO: '0', ITRT_CNTNT: '잘못' },
      ]), calls),
      () => 'k',
    );
    const r = await c.timetable({ officeCode: 'S10', schoolCode: '1234567', schoolKind: '중학교', grade: 1, classNo: 3, from: '20260202', to: '20260206' });
    expect(r.items).toEqual([{ ymd: '20260203', periods: [{ period: 1, subject: '국어' }, { period: 2, subject: '수학' }] }]);
    expect(calls[0]!.pathname.endsWith('/misTimetable')).toBe(true);
    expect(calls[0]!.searchParams.get('AY')).toBe('2025'); // 2월은 전 학년도
    expect(calls[0]!.searchParams.get('GRADE')).toBe('1');
    expect(calls[0]!.searchParams.get('CLASS_NM')).toBe('3');
    await expect(c.timetable({ officeCode: 'S10', schoolCode: '1234567', schoolKind: '유치원', grade: 1, classNo: 1, from: '20260202', to: '20260206' })).rejects.toThrow(/지원하지/);
    await expect(c.timetable({ officeCode: 'S10', schoolCode: '1234567', schoolKind: '중학교', grade: 9, classNo: 1, from: '20260202', to: '20260206' })).rejects.toThrow(/학년/);
  });

  it('학사일정: AA_ 날짜 변수를 쓰고 "해당없음"은 지운다', async () => {
    const calls: URL[] = [];
    const c = new NeisClient(
      fakeFetch(() => body('SchoolSchedule', [
        { AA_YMD: '20261224', EVENT_NM: '겨울방학식', SBTR_DD_SC_NM: '해당없음' },
        { AA_YMD: '20261225', EVENT_NM: '성탄절', SBTR_DD_SC_NM: '공휴일' },
        { AA_YMD: '20261225', EVENT_NM: '성탄절', SBTR_DD_SC_NM: '공휴일' },
      ]), calls),
      () => 'k',
    );
    const r = await c.schedule({ officeCode: 'S10', schoolCode: '1234567', from: '20261201', to: '20261231' });
    expect(r.items).toEqual([
      { ymd: '20261224', name: '겨울방학식', content: '', dayType: '' },
      { ymd: '20261225', name: '성탄절', content: '', dayType: '공휴일' },
    ]);
    expect(calls[0]!.searchParams.get('AA_FROM_YMD')).toBe('20261201');
    expect(calls[0]!.searchParams.get('AA_TO_YMD')).toBe('20261231');
  });

  it('HTTP 오류와 시간 초과를 사용자 문장으로 바꾼다', async () => {
    const http = new NeisClient(async () => ({ ok: false, status: 503, json: async () => ({}) }), () => 'k');
    await expect(http.searchSchools({ name: '가나' })).rejects.toThrow(/HTTP 503/);
    const slow = new NeisClient((_u, init) => new Promise((_res, rej) => init.signal.addEventListener('abort', () => rej(new Error('aborted')))), () => 'k', 20);
    await expect(slow.searchSchools({ name: '가나' })).rejects.toThrow(/늦어요/);
  });
});

describe('날짜 도우미', () => {
  it('학년도·주간·날짜 더하기', () => {
    expect(academicYear('20260301')).toBe('2026');
    expect(academicYear('20260228')).toBe('2025');
    expect(weekRange(new Date(2026, 11, 15))).toMatchObject({ from: '20261214', to: '20261218' }); // 화요일 → 그 주 월~금
    expect(weekRange(new Date(2026, 11, 20)).from).toBe('20261214'); // 일요일은 직전 월요일
    expect(addDaysYmd('20261231', 1)).toBe('20270101');
  });
});

describe('캐시와 데모', () => {
  it('같은 조회는 잠깐 다시 부르지 않는다', async () => {
    let n = 0;
    let t = 0;
    const inner = new DemoNeis();
    const spy = { kind: 'demo' as const, searchSchools: inner.searchSchools.bind(inner), meals: async (q: Parameters<DemoNeis['meals']>[0]) => (n++, inner.meals(q)), timetable: inner.timetable.bind(inner), schedule: inner.schedule.bind(inner) };
    const c = new CachedNeis(spy, () => t);
    const q = { officeCode: 'S10', schoolCode: '9999999', from: '20261214', to: '20261218' };
    await c.meals(q);
    await c.meals(q);
    expect(n).toBe(1);
    t += 31 * 60_000;
    await c.meals(q);
    expect(n).toBe(2);
    c.clear();
    await c.meals(q);
    expect(n).toBe(3);
  });

  it('데모: 예시 학교만 검색되고, 평일만 채우며, 예시 데이터임을 알린다', async () => {
    const d = new DemoNeis();
    const s = await d.searchSchools({ name: '예시' });
    expect(s.items[0]).toEqual(DEMO_SCHOOL);
    expect(s.source).toBe('demo');
    expect((await d.searchSchools({ name: '진주' })).items).toEqual([]);
    const m = await d.meals({ officeCode: 'S10', schoolCode: '9999999', from: '20261212', to: '20261220' });
    expect(m.items.map((x) => x.ymd)).toEqual(['20261214', '20261215', '20261216', '20261217', '20261218']);
    expect(m.notice).toMatch(/예시/);
    const t = await d.timetable({ officeCode: 'S10', schoolCode: '9999999', schoolKind: '중학교', grade: 1, classNo: 1, from: '20261214', to: '20261218' });
    expect(t.items).toHaveLength(5);
    expect(t.items.every((day) => day.periods.length >= 6)).toBe(true);
  });
});
