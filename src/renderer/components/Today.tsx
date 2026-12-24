import { useMemo, useState } from 'react';
import type { ArrangeAction, Task } from '@core/types';
import { errMsg } from '@core/util';
import { compareQueue, currentStep, groupOf, isCancelled, publicTitle } from '@core/workload';
import { actions, agentName, api, toast, useStore } from '../store';
import { STEP_STATUS } from './common';

const arrange = async (id: string, a: ArrangeAction) => {
  try {
    await api().arrangeTask(id, a);
  } catch (e) {
    toast('err', errMsg(e));
  }
};

function Item({ task, children }: { task: Task; children?: React.ReactNode }) {
  const step = currentStep(task);
  const who = useStore((s) => (step ? agentName(s.snap, step.agentId) : ''));
  return (
    <li className={task.urgent && task.status !== 'done' ? 'urgent' : ''}>
      <button className="today-title" title={publicTitle(task)} onClick={() => actions.openTask(task.id)}>
        {task.urgent && task.status !== 'done' && <span className="urgent-tag">급함</span>}
        {publicTitle(task)}
      </button>
      <span className="today-who">
        {who && `${who} · `}
        {task.paused ? '멈춤' : isCancelled(task) ? '취소' : STEP_STATUS[task.status]}
      </span>
      {children}
    </li>
  );
}

/** 대기 중인 업무의 순서 바꾸기·급한 일 표시·넘기기 */
function QueueTools({ task, first, last }: { task: Task; first: boolean; last: boolean }) {
  const agents = useStore((s) => s.snap?.agents);
  const step = currentStep(task);
  const canGive = step?.key === 'execute' && step.attempts === 0;
  return (
    <span className="queue-tools">
      <button className="btn ghost small" disabled={first} aria-label="먼저 하기" title="같은 직원의 대기줄에서 앞으로" onClick={() => void arrange(task.id, { kind: 'move', dir: 'up' })}>
        ▲
      </button>
      <button className="btn ghost small" disabled={last} aria-label="나중에 하기" title="같은 직원의 대기줄에서 뒤로" onClick={() => void arrange(task.id, { kind: 'move', dir: 'down' })}>
        ▼
      </button>
      <button className={`btn ghost small${task.urgent ? ' on' : ''}`} aria-pressed={!!task.urgent} onClick={() => void arrange(task.id, { kind: 'urgent', on: !task.urgent })}>
        급함
      </button>
      {canGive && (
        <select className="input small" value={step.agentId} aria-label="다른 직원에게 넘기기" onChange={(e) => void arrange(task.id, { kind: 'assign', agentId: e.target.value })}>
          {agents
            ?.filter((a) => a.roleKey !== 'review')
            .map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
        </select>
      )}
    </span>
  );
}

const WAITING_SHOWN = 8;
const OPEN_KEY = 'modu-staffroom-today';
const readOpen = (): boolean => {
  try {
    return localStorage.getItem(OPEN_KEY) !== 'closed';
  } catch {
    return true;
  }
};

/** 오늘의 작업 — 확인할 일은 접어도 항상 보인다 */
export function TodayPanel() {
  const tasks = useStore((s) => s.snap?.tasks);
  const [open, setOpen] = useState(readOpen);
  const [allWaiting, setAllWaiting] = useState(false);
  const g = useMemo(() => {
    const all = tasks ?? [];
    const today = new Date().toDateString();
    const isToday = (n: number) => new Date(n).toDateString() === today;
    const agentOf = (t: Task) => currentStep(t)?.agentId ?? '';
    const waiting = all.filter((t) => groupOf(t) === 'waiting').sort((a, b) => agentOf(a).localeCompare(agentOf(b)) || compareQueue(a, b));
    const sameLine = (a?: Task, b?: Task) => !!a && !!b && agentOf(a) === agentOf(b) && !!a.urgent === !!b.urgent;
    return {
      asked: all.filter((t) => isToday(t.createdAt)).length,
      check: all.filter((t) => groupOf(t) === 'check').sort(compareQueue),
      doing: all.filter((t) => groupOf(t) === 'doing').sort(compareQueue),
      waiting: waiting.map((t, i) => ({ t, first: !sameLine(waiting[i - 1], t), last: !sameLine(t, waiting[i + 1]) })),
      done: all.filter((t) => groupOf(t) === 'done' && isToday(t.updatedAt)).sort((a, b) => b.updatedAt - a.updatedAt),
    };
  }, [tasks]);

  const toggle = () => {
    try {
      localStorage.setItem(OPEN_KEY, open ? 'closed' : 'open');
    } catch {
      /* 저장하지 못해도 동작에는 문제가 없다 */
    }
    setOpen(!open);
  };

  return (
    <section className="panel today" aria-label="오늘의 작업">
      <div className="row between">
        <h2>오늘의 작업</h2>
        <button className="link small" aria-expanded={open} onClick={toggle}>
          {open ? '접기' : '펼치기'}
        </button>
      </div>
      <p className="today-sum">
        맡긴 일 {g.asked} · 진행 {g.doing.length} · 대기 {g.waiting.length} · 확인 {g.check.length} · 끝 {g.done.length}
      </p>
      {g.check.length > 0 && (
        <div>
          <h3 className="small-h">확인해 주세요</h3>
          <ul className="today-list check">
            {g.check.map((t) => (
              <Item key={t.id} task={t} />
            ))}
          </ul>
        </div>
      )}
      {open && g.doing.length > 0 && (
        <div>
          <h3 className="small-h">진행 중</h3>
          <ul className="today-list">
            {g.doing.map((t) => (
              <Item key={t.id} task={t} />
            ))}
          </ul>
        </div>
      )}
      {open && g.waiting.length > 0 && (
        <div>
          <h3 className="small-h">차례를 기다리는 일</h3>
          <ul className="today-list">
            {(allWaiting ? g.waiting : g.waiting.slice(0, WAITING_SHOWN)).map(({ t, first, last }) => (
              <Item key={t.id} task={t}>
                <QueueTools task={t} first={first} last={last} />
              </Item>
            ))}
          </ul>
          {g.waiting.length > WAITING_SHOWN && (
            <button className="link small" onClick={() => setAllWaiting(!allWaiting)}>
              {allWaiting ? '줄여 보기' : `${g.waiting.length - WAITING_SHOWN}건 더 보기`}
            </button>
          )}
        </div>
      )}
      {open && g.done.length > 0 && (
        <div>
          <h3 className="small-h">오늘 끝난 일</h3>
          <ul className="today-list">
            {g.done.slice(0, 5).map((t) => (
              <Item key={t.id} task={t} />
            ))}
          </ul>
        </div>
      )}
      {open && !tasks?.length && <p className="muted small">아직 맡긴 일이 없어요. 작성창에서 업무를 요청하거나 작업 가이드에서 골라 보세요.</p>}
      {open && !!tasks?.length && (
        <button className="link small" onClick={() => actions.setView('board')}>
          업무 보드에서 모두 보기 →
        </button>
      )}
    </section>
  );
}
