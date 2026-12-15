import { useState } from 'react';
import type { Approval } from '@core/types';
import { errMsg } from '@core/util';
import { api, actions, toast, useStore } from '../store';
import { Badge, Md, dateTimeText } from './common';

export function ApprovalCard({ approval }: { approval: Approval }) {
  const task = useStore((s) => s.snap?.tasks.find((t) => t.id === approval.taskId));
  const agent = useStore((s) => s.snap?.agents.find((a) => a.id === approval.agentId));
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const decide = async (d: 'approved' | 'rejected') => {
    if (busy) return;
    setBusy(true);
    try {
      await api().decideApproval(approval.id, d, note.trim() || undefined);
      toast('ok', d === 'approved' ? '승인했어요.' : '승인하지 않았어요.');
    } catch (e) {
      toast('err', errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const long = approval.preview.length > 500;
  return (
    <article className="approval" aria-label={`승인 요청: ${approval.action}`}>
      <header>
        <Badge kind="warn">L3 · 외부 작업</Badge>
        <strong>{approval.action}</strong>
        <time>{dateTimeText(approval.createdAt)}</time>
      </header>
      {task && (
        <button className="link" onClick={() => actions.openTask(task.id)}>
          {task.title}
        </button>
      )}
      <p className="small muted">
        요청자 {agent?.name ?? approval.agentId} · 대상 {approval.target}
      </p>
      <div className={`approval-preview${open ? ' open' : ''}`}>
        <Md text={open || !long ? approval.preview : approval.preview.slice(0, 500) + '\n\n…'} />
      </div>
      {long && (
        <button className="link small" onClick={() => setOpen(!open)}>
          {open ? '접기' : '전체 미리보기'}
        </button>
      )}
      <p className="small warn-text">승인하면 위 내용이 그대로 실행돼요. 되돌릴 수 없는 작업일 수 있으니 미리보기를 확인하세요.</p>
      <input className="input" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder="메모 (선택)" aria-label="승인 메모" />
      <div className="row end">
        <button className="btn ghost" disabled={busy} onClick={() => void decide('rejected')}>
          승인하지 않음
        </button>
        <button className="btn primary" disabled={busy} onClick={() => void decide('approved')}>
          승인하고 실행
        </button>
      </div>
    </article>
  );
}

export function ApprovalList() {
  const approvals = useStore((s) => s.snap?.approvals);
  const pending = (approvals ?? []).filter((a) => a.status === 'pending');
  if (pending.length === 0) return null;
  return (
    <section className="panel" aria-label="승인 대기">
      <h2>
        승인 대기 <span className="count-badge warn">{pending.length}</span>
      </h2>
      {pending.map((a) => (
        <ApprovalCard key={a.id} approval={a} />
      ))}
    </section>
  );
}
