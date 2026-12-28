import { describe, expect, it } from 'vitest';
import { AttendInputSchema, LeaveInputSchema, attendCells, parseAttendRows, type AttendInput, type LeaveInput } from '../src/core/neis-work';
import { NeisWork } from '../src/main/neis-work';
import { fakeNeis, type FakeOpts } from './helpers/fake-neis';

function setup(o: FakeOpts = {}) {
  const page = fakeNeis(o);
  let t = 1_000_000;
  const logs: string[] = [];
  const work = new NeisWork({ findPage: async () => page, now: () => t, sleep: async (ms) => void (t += ms), today: () => '2026-12-28', log: (e, d) => logs.push(`${e} ${d}`) });
  return { page, work, logs, pass: (ms: number) => (t += ms) };
}
const LEAVE: LeaveInput = { kind: '조퇴', from: '2026-12-28', to: '2026-12-28', fromTime: '15:30', toTime: '16:30', reason: '병원 진료' };
const ATT: AttendInput = { day: '2026-12-28', grade: 2, classNo: 3, entries: [{ no: 1, kind: '질병결석', periods: [], reason: '감기' }, { no: 3, kind: '질병조퇴', periods: ['5'], reason: '' }] };

describe('입력값 규칙', () => {
  it('복무: 시각·날짜가 어긋나면 받지 않는다', () => {
    const bad = (p: Partial<LeaveInput>) => LeaveInputSchema.safeParse({ ...LEAVE, ...p }).success;
    expect(bad({})).toBe(true);
    expect(bad({ fromTime: '' })).toBe(false);
    expect(bad({ toTime: '15:30' })).toBe(false);
    expect(bad({ toTime: '16:33' })).toBe(false);
    expect(bad({ from: '2026-02-30', to: '2026-02-30' })).toBe(false);
    expect(bad({ to: '2026-12-27' })).toBe(false);
    expect(bad({ kind: '연가', fromTime: '', toTime: '' })).toBe(true);
  });

  it('출결: 구분마다 교시 규칙이 다르다', () => {
    expect(attendCells('질병결석', [])).toEqual([4]);
    expect(attendCells('질병지각', ['조회'])).toEqual([4]);
    expect(attendCells('질병조퇴', ['5'])).toEqual([9]);
    expect(attendCells('질병결과', ['3', '4'])).toEqual([7, 8]);
    for (const [k, p] of [['질병결석', ['1']], ['질병지각', []], ['질병조퇴', ['3', '4']], ['질병결과', ['3', '3']], ['질병결과', ['11']], ['무단결석', []]] as const) expect(typeof attendCells(k, [...p])).toBe('string');
    expect(AttendInputSchema.safeParse({ ...ATT, entries: [ATT.entries[0], ATT.entries[0]] }).success).toBe(false);
    expect(AttendInputSchema.safeParse({ ...ATT, entries: [{ no: 1, kind: '기타결석', periods: [], reason: '' }] }).success).toBe(false);
  });

  it('엑셀에서 붙여 넣은 표를 읽고, 못 읽은 줄은 이유를 알려 준다', () => {
    const r = parseAttendRows([['번호', '구분', '교시', '사유'], ['3', '질병 결석', '', '감기'], ['5번', '질병결과', '3,4', ''], ['x', '질병결석', '', ''], ['7', '질병지각', '', '']]);
    expect(r.entries.map((e) => [e.no, e.kind, e.periods.join()])).toEqual([[3, '질병결석', ''], [5, '질병결과', '3,4']]);
    expect(r.errors).toHaveLength(2);
    expect(r.errors[1]).toContain('지각');
  });
});

describe('복무 상신 (가짜 나이스)', () => {
  it('채우기 → 승인요청 → 결재선 → 상신 → 목록 확인', async () => {
    const { page, work, logs } = setup({ warn: '승인요청 하시겠습니까?' });
    const a = await work.leaveFill(LEAVE);
    expect(a.stage).toBe('filled');
    expect(page.log()).toEqual([]);
    const b = await work.leaveRequest(a.token!);
    expect(b.lines.map((l) => [l.name, l.people[0]!.name])).toEqual([['기본결재선', '갑1'], ['출장', '갑2']]);
    expect(page.log()).toEqual(['aprv']);
    const c = await work.leaveSubmit(a.token!, '출장');
    expect(c.stage).toBe('submitted');
    expect(c.message).toContain('결재중');
    expect(page.log()).toEqual(['aprv', 'drft', 'submitted']);
    await expect(work.leaveSubmit(a.token!, '출장')).rejects.toThrow(); // 두 번 상신하지 않는다
    expect(logs.join()).not.toMatch(/병원|갑/);
  });

  it('다른 확인표·없는 결재선은 거부한다', async () => {
    const { page, work } = setup();
    const a = await work.leaveFill(LEAVE);
    await expect(work.leaveRequest('x')).rejects.toThrow('확인한');
    await work.leaveRequest(a.token!);
    await expect(work.leaveSubmit(a.token!, '없는 결재선')).rejects.toThrow('목록에 없는');
    expect(page.log()).not.toContain('drft');
  });

  it.each([
    ['결재자가 바뀜', { wrongPerson: true }],
    ['결재자 부재', { absent: true }],
  ])('%s → 상신 단추를 누르지 않는다', async (_n, o) => {
    const { page, work } = setup(o);
    const a = await work.leaveFill(LEAVE);
    await work.leaveRequest(a.token!);
    await expect(work.leaveSubmit(a.token!, '출장')).rejects.toThrow('상신하지 않았');
    expect(page.log()).not.toContain('drft');
  });

  it('근무시간 경고는 누르지 않고 그대로 두며, 승인요청을 두 번 누르지 않는다', async () => {
    const { page, work } = setup({ warn: '하루 최소 근무시간은 4시간 이상이어야 합니다. 계속하시겠습니까?' });
    const a = await work.leaveFill(LEAVE);
    await expect(work.leaveRequest(a.token!)).rejects.toThrow('직접 눌러');
    await expect(work.leaveRequest(a.token!)).rejects.toThrow('이미 한 번');
    expect(page.log()).toEqual(['aprv']);
  });

  it('예상 밖 상신 확인창은 취소한다', async () => {
    const { page, work } = setup({ submitMsg: '결재자가 부재중입니다. 그래도 상신 하시겠습니까? 아래 결재자를 다시 확인해 주시기 바랍니다.' });
    const a = await work.leaveFill(LEAVE);
    await work.leaveRequest(a.token!);
    await expect(work.leaveSubmit(a.token!, '출장')).rejects.toThrow('취소');
    expect(page.log()).toContain('cancel');
    expect(page.log()).not.toContain('submitted');
  });

  it('완료 알림이 안 뜨면 "확인하지 못함"으로 끝내고 다시 누를 수 없다', async () => {
    const { page, work } = setup({ silent: true });
    const a = await work.leaveFill(LEAVE);
    await work.leaveRequest(a.token!);
    const r = await work.leaveSubmit(a.token!, '출장');
    expect(r.message).toContain('확인하지 못했');
    await expect(work.leaveSubmit(a.token!, '출장')).rejects.toThrow();
    expect(page.log().filter((x) => x === 'drft')).toHaveLength(1);
  });

  it('승인요청 전에 그만두면 신청 창을 닫는다', async () => {
    const { page, work } = setup();
    await work.leaveFill(LEAVE);
    expect((await work.leaveCancel()).stage).toBe('none');
    expect(page.log()).toEqual(['formClosed']);
  });
});

describe('학생 출결 (가짜 나이스)', () => {
  it('대조 → 저장 → 다시 조회', async () => {
    const { page, work, logs } = setup();
    const c = await work.attendCheck(ATT);
    expect(c.classLabel).toBe('2학년 3반');
    expect(c.items).toEqual(['1번 질병결석 — 감기', '3번 질병조퇴 (5교시)']);
    expect(page.log()).toEqual([]); // 대조는 읽기만
    const r = await work.attendSave(c.token);
    expect(r.verified).toBe(true);
    const s = page.server();
    expect([s[1]!.gb, s[1]!.rmk, s[2]!.gb, s[3]!.gb]).toEqual(['질병결석', '감기', '', '질병조퇴']);
    expect(s[3]!.cells).toEqual({ p5: '/' });
    await expect(work.attendSave(c.token)).rejects.toThrow('먼저');
    expect(logs).toHaveLength(1);
    expect(logs[0]).not.toMatch(/감기|\d번/);
    expect(page.seen.join()).not.toContain('비밀이름'); // 학생 이름은 읽지도 않는다
  });

  it.each([
    ['이미 값이 있는 학생', { existing: 3 }, ATT, '덮어쓰지'],
    ['마감된 날짜', { closed: true }, ATT, '마감'],
    ['다른 반', {}, { ...ATT, classNo: 4 }, '달라요'],
    ['없는 번호', {}, { ...ATT, entries: [{ no: 40, kind: '질병결석', periods: [], reason: '' }] }, '없어요'],
    ['앞으로의 날짜', {}, { ...ATT, day: '2026-12-29' }, '앞으로'],
  ] as [string, FakeOpts, AttendInput, string][])('%s → 대조에서 멈춘다', async (_n, o, input, msg) => {
    const { page, work } = setup(o);
    await expect(work.attendCheck(input)).rejects.toThrow(msg);
    expect(page.log()).toEqual([]);
  });

  it('적지 않은 학생까지 바뀌면 되돌리고 저장하지 않는다', async () => {
    const { page, work } = setup({ spill: true });
    const c = await work.attendCheck({ ...ATT, entries: [ATT.entries[0]!] });
    await expect(work.attendSave(c.token)).rejects.toThrow('저장하지 않았');
    expect(page.log()).toEqual([]);
    expect(page.dirty()).toBe(0);
  });

  it('예상 밖 확인창·저장 거부면 멈추고, 반영되지 않으면 확인 필요로 알린다', async () => {
    const a = setup({ saveMsg: '그래도 저장하시겠습니까?' });
    await expect(a.work.attendSave((await a.work.attendCheck(ATT)).token)).rejects.toThrow('취소');
    expect(a.page.log()).toEqual(['cancel']);
    const b = setup({ saveAlert: '저장에 실패했습니다.' });
    await expect(b.work.attendSave((await b.work.attendCheck(ATT)).token)).rejects.toThrow('실패');
    const c = setup({ lost: true });
    expect((await c.work.attendSave((await c.work.attendCheck(ATT)).token)).verified).toBe(false);
  });

  it('대조한 지 오래되면 다시 대조하게 한다', async () => {
    const { work, pass } = setup();
    const c = await work.attendCheck(ATT);
    pass(16 * 60_000);
    await expect(work.attendSave(c.token)).rejects.toThrow('15분');
  });

  it('나이스 창이 없으면 안내한다', async () => {
    const work = new NeisWork({ findPage: async () => null, today: () => '2026-12-28' });
    await expect(work.attendCheck(ATT)).rejects.toThrow('로그인');
  });
});
