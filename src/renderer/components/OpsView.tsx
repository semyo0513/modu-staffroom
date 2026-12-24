import { useEffect, useMemo, useState } from 'react';
import { departmentOf } from '@core/departments';
import type { TriggerView } from '@core/triggers';
import { errMsg } from '@core/util';
import { opsSummary, publicTitle, workloads } from '@core/workload';
import { actions, agentName, api, toast, useStore } from '../store';
import { when } from './TriggersPanel';
import { STEP_STATUS, dateTimeText } from './common';

const minutes = (m: number): string => (m < 1 ? '1분 미만' : m < 60 ? `${Math.round(m)}분` : `${Math.floor(m / 60)}시간 ${Math.round(m % 60)}분`);

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="ops-stat">
      <span>{label}</span>
      <strong>{value}</strong>
      {note && <small>{note}</small>}
    </div>
  );
}

/** 운영 관제 — 지금 상황과 최근 7일의 흐름을 한눈에 본다 */
export function OpsView() {
  const snap = useStore((s) => s.snap)!;
  const [triggers, setTriggers] = useState<TriggerView[] | null>(null);
  useEffect(() => {
    void api()
      .listTriggers()
      .then(setTriggers, (e) => toast('err', errMsg(e)));
  }, []);
  const ops = useMemo(() => opsSummary(snap.tasks, Date.now()), [snap.tasks]);
  const loads = useMemo(() => workloads(snap.tasks), [snap.tasks]);
  const sampleNote = ops.sample ? `최근 7일 ${ops.sample}건 기준` : '최근 7일에 끝난 일이 없어요';

  return (
    <div className="ops">
      <section className="panel">
        <h2>지금 상황</h2>
        <div className="ops-stats">
          <Stat label="진행 중" value={`${ops.doing}건`} note={`동시에 최대 ${snap.settings.maxConcurrent}건`} />
          <Stat label="차례 대기" value={`${ops.waiting}건`} />
          <Stat label="확인 필요" value={`${ops.check.length}건`} />
          <Stat label="오늘 끝낸 일" value={`${ops.doneToday}건`} />
          <Stat label="평균 작업 시간" value={ops.avgMinutes === null ? '—' : minutes(ops.avgMinutes)} note={sampleNote} />
          <Stat label="검수 후 다시 쓴 비율" value={ops.rewriteRate === null ? '—' : `${Math.round(ops.rewriteRate * 100)}%`} note={sampleNote} />
        </div>
        <label className="field ops-limit">
          <span>동시에 처리할 업무 수</span>
          <select
            className="input"
            value={snap.settings.maxConcurrent}
            onChange={(e) =>
              void api()
                .updateSettings({ maxConcurrent: Number(e.target.value) })
                .catch((err) => toast('err', errMsg(err)))
            }
          >
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <option key={n} value={n}>
                {n}건
              </option>
            ))}
          </select>
          <small className="muted">줄이면 컴퓨터가 덜 느려지고 AI 사용량이 천천히 늘어요. 이미 돌고 있는 일은 멈추지 않아요.</small>
        </label>
      </section>

      <section className="panel">
        <h2>확인이 필요한 일</h2>
        {ops.check.length === 0 ? (
          <p className="muted small">확인할 일이 없어요.</p>
        ) : (
          <ul className="today-list check">
            {ops.check.map((t) => (
              <li key={t.id}>
                <button className="today-title" onClick={() => actions.openTask(t.id)}>
                  {publicTitle(t)}
                </button>
                <span className="today-who">
                  {STEP_STATUS[t.status]} · {dateTimeText(t.updatedAt)}부터
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="panel">
        <h2>직원별 현황</h2>
        <div className="table-scroll">
          <table className="table">
            <thead>
              <tr>
                <th>직원</th>
                <th>부서</th>
                <th>진행</th>
                <th>대기</th>
                <th>확인</th>
                <th>오늘 토큰</th>
              </tr>
            </thead>
            <tbody>
              {snap.agents.map((a) => {
                const l = loads[a.id];
                return (
                  <tr key={a.id}>
                    <td>
                      <button className="link" onClick={() => actions.openAgent(a.id)}>
                        {a.name}
                      </button>
                    </td>
                    <td>{snap.departments.find((d) => d.id === departmentOf(a, snap.departments))?.name}</td>
                    <td>{l?.doing ?? 0}</td>
                    <td>{l?.waiting ?? 0}</td>
                    <td>{l?.check ?? 0}</td>
                    <td>{(snap.usage.byAgent.find((x) => x.agentId === a.id)?.total ?? 0).toLocaleString('ko-KR')}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <button className="link small" onClick={() => actions.setOverlay('usage')}>
          토큰 사용량 자세히 보기 →
        </button>
      </section>

      <section className="panel">
        <h2>예약 작업</h2>
        {triggers?.length ? (
          <ul className="today-list">
            {triggers.map((t) => (
              <li key={t.id}>
                <span className="today-title">{t.name}</span>
                <span className="today-who">
                  {t.enabled ? when(t) : '꺼져 있음'}
                  {t.agentId && ` · ${agentName(snap, t.agentId)}`} · {t.lastRun ? `마지막 실행 ${dateTimeText(t.lastRun)}` : '아직 실행한 적 없음'}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted small">{triggers ? '예약 작업이 없어요.' : '불러오는 중…'}</p>
        )}
        <button className="link small" onClick={() => actions.setView('settings')}>
          설정에서 예약 바꾸기 →
        </button>
      </section>
    </div>
  );
}
