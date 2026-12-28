import { useState, type ClipboardEvent } from 'react';
import { ATTEND_KINDS, AttendInputSchema, parseAttendRows, splitPeriods, type AttendCheck, type AttendInput } from '@core/neis-work';
import { parseCells } from '@core/tab-paste';
import { errMsg } from '@core/util';
import { api, toast, useStore } from '../store';
import { NeisConnect, firstIssue, today, useNeisWork, weekday } from './NeisConnect';

interface Row {
  key: number;
  no: string;
  kind: string;
  periods: string;
  reason: string;
}
let seq = 1;
const blank = (): Row => ({ key: seq++, no: '', kind: '질병결석', periods: '', reason: '' });
const hint = (kind: string) => (kind.endsWith('결석') ? '비움' : kind.endsWith('지각') ? '마지막 교시' : kind.endsWith('조퇴') ? '첫 교시' : '예) 3,4');

/** 학생 출결 — 번호로 적고 → 나이스와 대조 → 저장 → 다시 조회 */
export default function AttendTool() {
  const { st, refresh } = useNeisWork();
  const card = useStore((s) => s.snap?.schoolCard);
  const linked = !!card?.neis;
  const [day, setDay] = useState(today());
  const [grade, setGrade] = useState(linked ? String(card.grade) : '');
  const [classNo, setClassNo] = useState(linked ? String(card.classNo) : '');
  const [rows, setRows] = useState<Row[]>([blank()]);
  const [check, setCheck] = useState<AttendCheck | null>(null);
  const [result, setResult] = useState<{ message: string; verified: boolean } | null>(null);
  const [busy, setBusy] = useState('');

  // 무엇이든 고치면 대조 결과를 버린다 — 대조한 내용만 저장할 수 있다
  const touch = () => {
    setCheck(null);
    setResult(null);
  };
  const put = (key: number, p: Partial<Row>) => {
    touch();
    setRows((l) => l.map((r) => (r.key === key ? { ...r, ...p } : r)));
  };
  const used = rows.filter((r) => r.no.trim() || r.reason.trim() || r.periods.trim());
  const input: AttendInput = {
    day,
    grade: grade ? Number(grade) : null,
    classNo: classNo ? Number(classNo) : null,
    entries: used.map((r) => ({ no: Number(r.no), kind: r.kind, periods: splitPeriods(r.periods), reason: r.reason.trim() })),
  };
  const issue = used.some((r) => !/^\d{1,2}$/.test(r.no.trim()) || Number(r.no) < 1) ? '학생 번호를 숫자로 적어 주세요.' : firstIssue(AttendInputSchema.safeParse(input));

  const onPaste = (e: ClipboardEvent) => {
    const cells = parseCells(e.clipboardData.getData('text'));
    if (cells.length < 2 && (cells[0]?.length ?? 0) < 2) return; // 한 칸짜리는 그냥 붙여 넣기
    e.preventDefault();
    const { entries, errors } = parseAttendRows(cells);
    touch();
    if (entries.length) setRows((l) => [...l.filter((r) => r.no.trim()), ...entries.map((x) => ({ key: seq++, no: String(x.no), kind: x.kind, periods: x.periods.join(','), reason: x.reason }))]);
    toast(errors.length ? 'warn' : 'ok', errors.length ? `${entries.length}명을 넣었고, ${errors.length}줄은 넣지 못했어요. ${errors[0]}` : `${entries.length}명을 넣었어요.`);
  };

  const act = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    try {
      await fn();
    } catch (e) {
      setCheck(null);
      toast('err', errMsg(e));
    } finally {
      setBusy('');
      void refresh();
    }
  };
  const on = !!st?.connected && !busy;

  return (
    <div className="tool-grid">
      <section className="panel" aria-labelledby="att-h">
        <h2 id="att-h">✅ 학생 출결 (담임 일일출결)</h2>
        <NeisConnect st={st} refresh={refresh} />
        <div className="row">
          <label className="field">
            <span>날짜 {weekday(day)}</span>
            <input className="input" type="date" value={day} max={today()} onChange={(e) => (touch(), setDay(e.target.value))} />
          </label>
          <label className="field" style={{ width: 80 }}>
            <span>학년</span>
            <input className="input" inputMode="numeric" value={grade} maxLength={1} onChange={(e) => (touch(), setGrade(e.target.value.replace(/\D/g, '')))} />
          </label>
          <label className="field" style={{ width: 80 }}>
            <span>반</span>
            <input className="input" inputMode="numeric" value={classNo} maxLength={2} onChange={(e) => (touch(), setClassNo(e.target.value.replace(/\D/g, '')))} />
          </label>
        </div>
        <div className="md-table" onPaste={onPaste}>
          <table className="table attend-table">
            <thead>
              <tr>
                <th scope="col">번호</th>
                <th scope="col">구분</th>
                <th scope="col">교시</th>
                <th scope="col">사유</th>
                <th scope="col">
                  <span className="sr-only">지우기</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.key}>
                  <td>
                    <input className="input" inputMode="numeric" aria-label={`${i + 1}번째 학생 번호`} value={r.no} maxLength={2} onChange={(e) => put(r.key, { no: e.target.value.replace(/\D/g, '') })} />
                  </td>
                  <td>
                    <select className="input" aria-label={`${i + 1}번째 구분`} value={r.kind} onChange={(e) => put(r.key, { kind: e.target.value, ...(e.target.value.endsWith('결석') ? { periods: '' } : {}) })}>
                      {ATTEND_KINDS.map((k) => (
                        <option key={k}>{k}</option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <input className="input" aria-label={`${i + 1}번째 교시`} value={r.periods} disabled={r.kind.endsWith('결석')} placeholder={hint(r.kind)} maxLength={30} onChange={(e) => put(r.key, { periods: e.target.value })} />
                  </td>
                  <td>
                    <input className="input" aria-label={`${i + 1}번째 사유`} value={r.reason} placeholder="예) 감기" maxLength={100} onChange={(e) => put(r.key, { reason: e.target.value })} />
                  </td>
                  <td>
                    <button className="icon-btn small" aria-label={`${i + 1}번째 줄 지우기`} onClick={() => (touch(), setRows((l) => (l.length > 1 ? l.filter((x) => x.key !== r.key) : [blank()])))}>
                      ✕
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="row">
          <button className="btn small" onClick={() => setRows((l) => [...l, blank()])}>
            ＋ 학생 추가
          </button>
          <span className="small muted grow">엑셀에서 ‘번호·구분·교시·사유’를 복사해 표에 붙여 넣어도 돼요. 이름은 적지 마세요.</span>
        </div>
        {used.length > 0 && issue && <p className="small warn-text">{issue}</p>}

        {check && (
          <div className="callout" role="status">
            <p>
              <strong>
                {check.classLabel} · {check.day} {weekday(check.day)}
              </strong>{' '}
              — 나이스에 아직 값이 없는 학생들이에요. 아래 내용으로 저장할까요?
            </p>
            <ul className="plain">
              {check.items.map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
          </div>
        )}
        {result && <p className={`callout${result.verified ? '' : ' warn'}`} role="status">{result.message}</p>}
        <div className="row end">
          <button className={`btn${check ? '' : ' primary'}`} disabled={!on || !!issue || !!result} onClick={() => void act('check', async () => setCheck((await api().neisAttendCheck?.(input)) ?? null))}>
            {busy === 'check' ? '대조하는 중…' : check ? '다시 대조' : '나이스와 대조'}
          </button>
          {check && (
            <button
              className="btn primary"
              disabled={!on}
              onClick={() =>
                void act('save', async () => {
                  const r = await api().neisAttendSave?.(check.token);
                  setCheck(null);
                  if (r) setResult(r);
                })
              }
            >
              {busy === 'save' ? '저장하고 다시 확인하는 중…' : `나이스에 저장 (${check.items.length}명)`}
            </button>
          )}
          {result && (
            <button className="btn" onClick={() => (setResult(null), setRows([blank()]))}>
              새로 적기
            </button>
          )}
        </div>
      </section>

      <section className="panel" aria-labelledby="att-help">
        <h2 id="att-help">🛡 알아 두세요</h2>
        <ul className="plain small">
          <li>
            <strong>교시 적는 법</strong> — 결석: 비움(하루 전체) · 지각: 마지막으로 빠진 교시(조회만 빠졌으면 ‘조회’) · 조퇴: 처음 빠진 교시 · 결과: 빠진 교시 모두(3,4)
          </li>
          <li>이미 출결 값이 있는 학생은 덮어쓰지 않아요. 한 명이라도 어긋나면 아무도 저장하지 않아요.</li>
          <li>마감된 날짜와 앞으로의 날짜에는 넣지 않아요.</li>
          <li>AI는 쓰지 않아요. 활동 기록에는 날짜와 건수만 남고 번호·사유는 남지 않아요.</li>
          <li>교과 시간별 출결은 아직 지원하지 않아요.</li>
          <li>처음에는 한 명만 저장해 보고 나이스에서 확인해 주세요.</li>
        </ul>
      </section>
    </div>
  );
}
