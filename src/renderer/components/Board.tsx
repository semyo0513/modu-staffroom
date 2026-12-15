import { useMemo } from 'react';
import type { StepStatus, Task } from '@core/types';
import { actions, useStore } from '../store';
import { Avatar, Badge, STEP_STATUS } from './common';

const COLUMNS: { key: string; label: string; match: StepStatus[] }[] = [
  { key: 'todo', label: '접수', match: ['todo'] },
  { key: 'doing', label: '작성 중', match: ['doing'] },
  { key: 'review', label: '검수 중', match: ['review'] },
  { key: 'approval', label: '승인 대기', match: ['awaiting_approval'] },
  { key: 'blocked', label: '막힘·실패', match: ['blocked', 'failed'] },
  { key: 'done', label: '완료', match: ['done'] },
];

export function TaskCard({ task }: { task: Task }) {
  const agents = useStore((s) => s.snap?.agents);
  const retired = useStore((s) => s.snap?.retired);
  const ownerId = task.steps[0]?.agentId;
  const owner = agents?.find((a) => a.id === ownerId);
  const ownerName = owner?.name ?? (ownerId ? retired?.[ownerId] : undefined);
  return (
    <button className={`task-card st-${task.status}`} onClick={() => actions.openTask(task.id)}>
      <span className="task-title" title={task.title}>{task.title}</span>
      <span className="task-meta">
        <Badge>{task.type}</Badge>
        {task.sensitivity >= 2 && (
          <Badge kind="lock" title="학생 개인정보를 비식별 처리해 다루는 업무">
            🔒 학생 정보
          </Badge>
        )}
        {task.externalAction && <Badge kind="warn">{task.externalAction.label}</Badge>}
      </span>
      <span className="task-foot">
        {ownerName && (
          <span className="who">
            {owner && <Avatar agent={owner} size={22} />}
            <span className="who-name">{ownerName}</span>
          </span>
        )}
        <span className="steps-dots" aria-label={`단계 ${task.steps.filter((s) => s.status === 'done').length}/${task.steps.length} 완료`}>
          {task.steps.map((s) => (
            <i key={s.id} className={`dot st-${s.status}`} title={`${s.title}: ${STEP_STATUS[s.status]}`} />
          ))}
        </span>
        <span className={`status-pill st-${task.status}`}>{STEP_STATUS[task.status]}</span>
      </span>
    </button>
  );
}

export function Board() {
  const tasks = useStore((s) => s.snap?.tasks);
  const cols = useMemo(
    () => COLUMNS.map((c) => ({ ...c, items: (tasks ?? []).filter((t) => c.match.includes(t.status)).sort((a, b) => b.updatedAt - a.updatedAt) })),
    [tasks],
  );
  if (!tasks || tasks.length === 0) {
    return (
      <section className="panel empty-state">
        <h2>업무 보드</h2>
        <p>아직 접수된 업무가 없어요. 사무실 화면에서 업무를 요청하면 여기에 단계별로 나타나요.</p>
        <button className="btn primary" onClick={() => actions.setView('office')}>
          사무실로 가기
        </button>
      </section>
    );
  }
  return (
    <section className="board" aria-label="업무 보드">
      {cols.map((c) => (
        <div key={c.key} className="board-col">
          <h3>
            {c.label} <span className="count-badge">{c.items.length}</span>
          </h3>
          <div className="board-items">
            {c.items.length === 0 ? <p className="muted small">비어 있음</p> : c.items.map((t) => <TaskCard key={t.id} task={t} />)}
          </div>
        </div>
      ))}
    </section>
  );
}
