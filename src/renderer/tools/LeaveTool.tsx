import { useEffect, useState } from 'react';
import { LEAVE_KIND_NAMES, LeaveInputSchema, NO_LEAVE, needsTime, type LeaveInput, type LeaveKind, type LeaveState } from '@core/neis-work';
import { errMsg } from '@core/util';
import { api, toast } from '../store';
import { NeisConnect, firstIssue, today, useNeisWork, weekday } from './NeisConnect';

const STEPS = [
  { id: 'none', label: '1 내용 적기' },
  { id: 'filled', label: '2 나이스에서 확인' },
  { id: 'requested', label: '3 결재선 고르기' },
  { id: 'submitted', label: '4 상신 결과' },
];

/** 복무 상신 — 적기 → 나이스 신청 창에 채우기 → 결재선 고르기 → 상신. 단계마다 선생님이 단추를 누른다. */
export default function LeaveTool() {
  const { st, refresh } = useNeisWork();
  const [leave, setLeave] = useState<LeaveState>(NO_LEAVE);
  const [f, setF] = useState<LeaveInput>({ kind: '조퇴', from: today(), to: today(), fromTime: '15:30', toTime: '16:30', reason: '' });
  const [line, setLine] = useState('');
  const [busy, setBusy] = useState('');

  // 다른 화면에 다녀와도 진행하던 신청을 이어서 보여 준다
  useEffect(() => {
    if (st && !busy) setLeave(st.leave);
  }, [st]); // eslint-disable-line react-hooks/exhaustive-deps

  const put = (p: Partial<LeaveInput>) => setF((o) => ({ ...o, ...p }));
  const issue = firstIssue(LeaveInputSchema.safeParse(f));
  const run = async (label: string, fn: () => Promise<LeaveState> | undefined) => {
    setBusy(label);
    try {
      const r = await fn();
      if (r) setLeave(r);
    } catch (e) {
      toast('err', errMsg(e));
    } finally {
      setBusy('');
      void refresh();
    }
  };
  const a = api();
  const on = !!st?.connected && !busy;

  return (
    <div className="tool-grid">
      <section className="panel" aria-labelledby="leave-h">
        <h2 id="leave-h">🗓️ 복무 상신</h2>
        <NeisConnect st={st} refresh={refresh} />
        <ol className="steps" aria-label="진행 단계">
          {STEPS.map((s) => (
            <li key={s.id} className={s.id === leave.stage ? 'on' : ''} aria-current={s.id === leave.stage ? 'step' : undefined}>
              {s.label}
            </li>
          ))}
        </ol>

        {leave.stage === 'none' && (
          <>
            {leave.message && <p className="callout warn">{leave.message}</p>}
            <div className="chips" role="group" aria-label="복무 종류">
              {LEAVE_KIND_NAMES.map((k: LeaveKind) => (
                <button key={k} className={`chip${f.kind === k ? ' on' : ''}`} aria-pressed={f.kind === k} onClick={() => put(needsTime(k) ? { kind: k, to: f.from, fromTime: f.fromTime || '15:30', toTime: f.toTime || '16:30' } : { kind: k, fromTime: '', toTime: '' })}>
                  {k}
                </button>
              ))}
            </div>
            <div className="grid-2">
              <label className="field">
                <span>시작일 {weekday(f.from)}</span>
                <input className="input" type="date" value={f.from} onChange={(e) => put(f.to < e.target.value || f.to === f.from ? { from: e.target.value, to: e.target.value } : { from: e.target.value })} />
              </label>
              <label className="field">
                <span>종료일 {weekday(f.to)}</span>
                <input className="input" type="date" value={f.to} min={f.from} onChange={(e) => put({ to: e.target.value })} />
              </label>
              <label className="field">
                <span>시작 시각{needsTime(f.kind) ? '' : ' (하루 종일이면 비움)'}</span>
                <input className="input" type="time" step={300} value={f.fromTime} onChange={(e) => put({ fromTime: e.target.value })} />
              </label>
              <label className="field">
                <span>끝 시각</span>
                <input className="input" type="time" step={300} value={f.toTime} onChange={(e) => put({ toTime: e.target.value })} />
              </label>
            </div>
            <label className="field">
              <span>사유</span>
              <input className="input" value={f.reason} maxLength={100} placeholder="예) 병원 진료" onChange={(e) => put({ reason: e.target.value })} />
            </label>
            {issue && <p className="small warn-text">{issue}</p>}
            <div className="row end">
              <button className="btn primary" disabled={!on || !!issue} onClick={() => void run('fill', () => a.neisLeaveFill?.(f))}>
                {busy ? '나이스에 채우는 중… (15초쯤)' : '나이스 신청 창에 채우기'}
              </button>
            </div>
          </>
        )}

        {(leave.stage === 'filled' || leave.stage === 'requested') && (
          <>
            <p>{leave.message}</p>
            <dl className="kv">
              {leave.view.map((v) => (
                <div key={v.label} style={{ display: 'contents' }}>
                  <dt>{v.label}</dt>
                  <dd>{v.value}</dd>
                </div>
              ))}
            </dl>
          </>
        )}
        {leave.stage === 'filled' && (
          <>
            <p className="callout">위 내용은 나이스 신청 창에서 다시 읽은 값이에요. 맞으면 다음으로 가세요. <strong>[승인요청]을 누르면 신청서가 나이스에 만들어져요.</strong></p>
            <div className="row end">
              <button className="btn" disabled={!!busy} onClick={() => void run('cancel', () => a.neisLeaveCancel?.())}>
                그만두기
              </button>
              <button className="btn primary" disabled={!on} onClick={() => void run('request', () => a.neisLeaveRequest?.(leave.token!))}>
                {busy === 'request' ? '승인요청하고 결재선을 읽는 중…' : '승인요청하고 결재선 보기'}
              </button>
            </div>
          </>
        )}
        {leave.stage === 'requested' && (
          <>
            <fieldset className="stack" style={{ border: 0, padding: 0, margin: 0 }}>
              <legend className="small-h">어느 결재선으로 상신할까요?</legend>
              {leave.lines.map((l, i) => (
                <label key={i} className="line-pick">
                  <input type="radio" name="line" checked={line === l.name} onChange={() => setLine(l.name)} />
                  <span>
                    <strong>{l.name}</strong>
                    <small>{l.people.map((p) => `${p.role} ${p.position} ${p.name}`.trim()).join(' → ')}</small>
                  </span>
                </label>
              ))}
            </fieldset>
            <div className="row end">
              <button className="btn" disabled={!!busy} onClick={() => void run('cancel', () => a.neisLeaveCancel?.())}>
                나이스에서 직접 할게요
              </button>
              <button className="btn primary" disabled={!on || !leave.lines.some((l) => l.name === line)} onClick={() => void run('submit', () => a.neisLeaveSubmit?.(leave.token!, line))}>
                {busy === 'submit' ? '상신하는 중…' : '이 결재선으로 상신'}
              </button>
            </div>
          </>
        )}
        {leave.stage === 'submitted' && (
          <>
            <p className="callout">{leave.message}</p>
            <div className="row end">
              <button className="btn" onClick={() => void run('new', () => a.neisLeaveCancel?.())}>
                새 복무 적기
              </button>
            </div>
          </>
        )}
      </section>

      <section className="panel" aria-labelledby="leave-help">
        <h2 id="leave-help">🛡 알아 두세요</h2>
        <ul className="plain small">
          <li>AI는 쓰지 않아요. 적은 내용은 이 컴퓨터와 나이스 사이에서만 오가요.</li>
          <li>[상신]은 한 번만 눌러요. 결과를 확인하지 못하면 다시 누르지 않고 알려 드려요.</li>
          <li>결재자가 부재중이거나 결재선이 달라지면 상신하지 않고 멈춰요.</li>
          <li>근무시간 경고처럼 읽고 판단할 안내가 뜨면 창을 그대로 두니, 나이스에서 직접 눌러 주세요.</li>
          <li>출장·초과근무는 아직 지원하지 않아요.</li>
          <li>처음에는 한 건만 해 보고, 나이스 근무상황목록에서 확인해 주세요.</li>
        </ul>
      </section>
    </div>
  );
}
