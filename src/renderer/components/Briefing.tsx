import { useMemo } from 'react';
import type { Task } from '@core/types';
import { actions, useStore } from '../store';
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
    </section>
  );
}
