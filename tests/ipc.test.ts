import { describe, expect, it, vi } from 'vitest';
import { API_METHODS } from '../src/core/api';
import { UserError } from '../src/core/util';
import { ARG_SCHEMAS, dispatch } from '../src/main/ipc';

describe('IPC 경계', () => {
  it('모든 허용 메서드에 인자 스키마가 있다', () => {
    for (const m of API_METHODS) expect(ARG_SCHEMAS[m]).toBeDefined();
  });

  it('허용되지 않은 메서드·인자 형식을 거부한다', async () => {
    const fn = vi.fn();
    const h = { getSnapshot: fn };
    for (const m of ['__proto__', 'constructor', 'eval', 'toString', 42, null, undefined]) {
      expect((await dispatch(h, m, [])).ok).toBe(false);
    }
    expect((await dispatch(h, 'getSnapshot', 'x')).ok).toBe(false);
    expect((await dispatch(h, 'getSnapshot', [1])).ok).toBe(false); // 인자가 많음
    expect(fn).not.toHaveBeenCalled();
    expect(await dispatch(h, 'getSnapshot', [])).toEqual({ ok: true, value: undefined });
  });

  it('마지막 선택 인자를 생략해도 호출된다', async () => {
    const fn = vi.fn(async () => undefined);
    const r = await dispatch({ decideApproval: fn }, 'decideApproval', ['a1', 'approved']);
    expect(r.ok).toBe(true);
    expect(fn).toHaveBeenCalledWith('a1', 'approved', undefined);
    expect((await dispatch({ decideApproval: fn }, 'decideApproval', ['a1', 'maybe'])).ok).toBe(false);
  });

  it('입력 검증 메시지는 사용자에게 보이고, 알 수 없는 키는 거부한다', async () => {
    const submit = vi.fn();
    const r = await dispatch({ submitTask: submit }, 'submitTask', [{ text: '가', attachments: [] }]);
    expect(r).toEqual({ ok: false, error: '업무 내용을 입력해 주세요.' });
    expect(submit).not.toHaveBeenCalled();

    const upd = vi.fn();
    const bad = await dispatch({ updateSettings: upd }, 'updateSettings', [{ demoMode: false, evil: 1 }]);
    expect(bad.ok).toBe(false);
    expect((await dispatch({ updateAgent: upd }, 'updateAgent', ['haedeun', { permissions: ['L3'] }])).ok).toBe(false);
    expect(upd).not.toHaveBeenCalled();
  });

  it('사용자 오류는 문장 그대로, 내부 오류는 일반 문구로 바꾼다', async () => {
    const onErr = vi.fn();
    const h = {
      getBriefing: () => {
        throw new UserError('보여도 되는 문장');
      },
      scenarios: () => {
        throw new Error('ENOENT: C:\\Users\\teacher\\secret path');
      },
    };
    expect(await dispatch(h, 'getBriefing', [], onErr)).toEqual({ ok: false, error: '보여도 되는 문장' });
    const r = await dispatch(h, 'scenarios', [], onErr);
    expect(r).toEqual({ ok: false, error: '내부 오류가 발생했습니다. 기록을 확인해 주세요.' });
    expect(JSON.stringify(r)).not.toContain('teacher');
    expect(onErr).toHaveBeenCalledTimes(1);
  });

  it('구현이 없는 기능은 지원하지 않는다고 답한다', async () => {
    expect(await dispatch({}, 'pickWorkspace', [])).toEqual({ ok: false, error: '이 환경에서는 지원하지 않는 기능입니다.' });
  });

  it('비밀 키는 gemini만, 길이 제한', async () => {
    const set = vi.fn();
    expect((await dispatch({ setSecret: set }, 'setSecret', ['claude', 'k'])).ok).toBe(false);
    expect((await dispatch({ setSecret: set }, 'setSecret', ['gemini', 'k'.repeat(401)])).ok).toBe(false);
    expect((await dispatch({ setSecret: set }, 'setSecret', ['gemini', 'abc'])).ok).toBe(true);
  });
});

describe('IPC 경계: 나이스 조회 날짜 범위', () => {
  it('화면의 주·월 범위는 dateRangeArg로 from·to만 보내야 통과한다 (식단표 "요청 형식" 오류 회귀)', async () => {
    const { weekRange, dateRangeArg } = await import('../src/core/neis');
    const fn = vi.fn(async () => ({ items: [] }));
    const h = { neisMeals: fn, neisTimetable: fn, neisSchedule: fn };
    const week = weekRange(new Date(2026, 11, 16));
    // 화면용 값(days)이 섞이면 거부된다 — 그래서 화면은 dateRangeArg를 거쳐 보낸다
    expect(await dispatch(h, 'neisMeals', [week])).toEqual({ ok: false, error: '요청 형식이 올바르지 않습니다.' });
    for (const m of ['neisMeals', 'neisTimetable', 'neisSchedule'] as const) {
      expect((await dispatch(h, m, [dateRangeArg(week)])).ok).toBe(true);
    }
    expect(fn).toHaveBeenLastCalledWith({ from: '20261214', to: '20261218' });
  });
});
