import { useMemo, useState } from 'react';
import type { MemoryHit } from '@core/api';
import { errMsg } from '@core/util';
import { api, toast } from '../store';
import { Md } from './common';
import type { Task } from '@core/types';
import { actions, useStore } from '../store';

/** 예약 브리핑(아침 브리핑) 최근 한 편 */
function ScheduledBriefing() {
  const briefing = useStore((s) => s.snap?.briefing);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const today = briefing && new Date(briefing.at).toDateString() === new Date().toDateString();
  const run = async () => {
    setBusy(true);
    try {
      await api().runTrigger('morning-brief');
      setOpen(true);
    } catch (e) {
      toast('err', errMsg(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="sched-brief">
      <div className="row between">
        <h3 className="small-h">
          아침 브리핑 {briefing && <span className="muted small">· {today ? '오늘' : new Date(briefing.at).toLocaleDateString('ko-KR')} {new Date(briefing.at).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })}</span>}
        </h3>
        <div className="row">
          {briefing && (
            <button className="link small" onClick={() => setOpen(!open)}>
              {open ? '접기' : '펼치기'}
            </button>
          )}
          <button className="btn ghost small" disabled={busy} onClick={() => void run()}>
            {busy ? '만드는 중…' : '지금 만들기'}
          </button>
        </div>
      </div>
      {briefing && open && (
        <div className="md brief-md">
          <Md text={briefing.text} />
        </div>
      )}
      {!briefing && <p className="muted small">평일 08:30에 오늘 급식·학사일정·승인 대기를 정리해 드려요. (설정 → 예약 작업)</p>}
    </div>
  );
}

/** 지난 업무 결과물 찾기 (이 컴퓨터의 작업 폴더 안에서만, AI 없이) */
function MemorySearch() {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<MemoryHit[] | null>(null);
  const [busy, setBusy] = useState(false);
  const search = async () => {
    if (q.trim().length < 2) return;
    setBusy(true);
    try {
      setHits(await api().searchMemory(q.trim()));
    } catch (e) {
      toast('err', errMsg(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mem-search">
      <h3 className="small-h">지난 업무 찾기</h3>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          void search();
        }}
      >
        <input className="input grow" value={q} maxLength={100} placeholder="예: 체험학습 가정통신문" aria-label="지난 업무 검색어" onChange={(e) => setQ(e.target.value)} />
        <button className="btn ghost small" disabled={busy || q.trim().length < 2}>
          찾기
        </button>
      </form>
      {hits && hits.length === 0 && <p className="muted small">찾는 말이 들어간 결과물이 없어요.</p>}
      {hits && hits.length > 0 && (
        <ul className="mem-hits">
          {hits.slice(0, 8).map((h) => (
            <li key={h.path}>
              <button className="link" onClick={() => actions.openTask(h.taskId)}>
                {h.title}
              </button>{' '}
              <span className="muted small">
                {h.label} · {new Date(h.updatedAt).toLocaleDateString('ko-KR')}
              </span>
              <div className="small mem-snip">{h.snippet}</div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
import { TaskCard } from './Board';

export function Briefing() {
  const tasks = useStore((s) => s.snap?.tasks);
  const approvals = useStore((s) => s.snap?.approvals);
  const lines = useMemo(() => {
    const t = tasks ?? [];
    const c = (f: (x: Task) => boolean) => t.filter(f).length;
    const active = c((x) => ['todo', 'doing', 'review'].includes(x.status));
    const pending = (approvals ?? []).filter((a) => a.status === 'pending').length;
    const blocked = c((x) => x.status === 'blocked');
    const failed = c((x) => x.status === 'failed');
    const done = c((x) => x.status === 'done');
    const out: string[] = [];
    if (t.length === 0) out.push('아직 접수된 업무가 없어요. 아래에서 업무를 요청해 보세요.');
    if (active) out.push(`진행 중 ${active}건`);
    if (pending) out.push(`승인 대기 ${pending}건`);
    if (blocked) out.push(`막힘 ${blocked}건 — 확인이 필요해요`);
    if (failed) out.push(`실패·취소 ${failed}건`);
    if (done) out.push(`완료 ${done}건`);
    return out;
  }, [tasks, approvals]);
  const recent = useMemo(() => [...(tasks ?? [])].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 4), [tasks]);

  return (
    <section className="panel" aria-label="오늘의 브리핑">
      <h2>오늘의 브리핑</h2>
      <ScheduledBriefing />
      <ul className="brief-lines">
        {lines.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
      {recent.length > 0 && (
        <>
          <h3 className="small-h">최근 업무</h3>
          <div className="stack">
            {recent.map((t) => (
              <TaskCard key={t.id} task={t} />
            ))}
          </div>
          <button className="link small" onClick={() => actions.setView('board')}>
            업무 보드에서 모두 보기 →
          </button>
        </>
      )}
      <MemorySearch />
    </section>
  );
}
