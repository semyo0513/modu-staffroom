/**
 * 작업 화면 — 에이전트가 지금 무엇을 하는지 실시간으로 보여 주고, 교사가 끼어들 수 있게 한다.
 * - 진행 기록: 상태·도구 사용·써지는 글·토큰
 * - 지시 추가: 작성 중이면 끝난 뒤 바로 반영, 아니면 다시 작성
 * - 이번 단계 끝나면 멈춤 / 이어서 진행 / 중단
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Task, TraceEntry } from '@core/types';
import { errMsg } from '@core/util';
import { actions, agentName, api, toast, useStore } from '../store';

const KIND_ICON: Record<TraceEntry['kind'], string> = { status: '•', tool: '🔧', text: '✍', note: '📌', usage: '📊', error: '⚠' };
const TEXT_TAIL = 1500;
const EMPTY: TraceEntry[] = [];

const timeText = (ts: number) => new Date(ts).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

function TraceText({ text, live }: { text: string; live: boolean }) {
  const [all, setAll] = useState(false);
  const long = text.length > TEXT_TAIL;
  const shown = all || !long ? text : `…${text.slice(-TEXT_TAIL)}`;
  return (
    <div className="trace-text">
      <pre>
        {shown}
        {live && <span className="trace-caret" aria-hidden="true" />}
      </pre>
      {long && (
        <button className="link small" onClick={() => setAll(!all)}>
          {all ? '끝부분만 보기' : `전체 보기 (${text.length.toLocaleString('ko-KR')}자)`}
        </button>
      )}
    </div>
  );
}

export function TaskTrace({ task }: { task: Task }) {
  const snap = useStore((s) => s.snap);
  const trace = useStore((s) => s.traces[task.id]) ?? EMPTY;
  const [big, setBig] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  // 창을 열 때 저장된 기록 전체를 받아 온다 (이후는 이벤트로 이어 붙음)
  useEffect(() => {
    let cancel = false;
    api()
      .getTaskTrace(task.id)
      .then((list) => !cancel && actions.setTrace(task.id, list))
      .catch(() => undefined);
    return () => {
      cancel = true;
    };
  }, [task.id]);

  // 맨 아래를 보고 있을 때만 자동으로 따라 내려간다
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [trace]);

  const working = task.steps.some((s) => s.status === 'doing');
  const execDoing = task.steps.some((s) => s.key === 'execute' && s.status === 'doing');
  const cancelled = task.summary === '취소되었습니다.';
  const open = task.status !== 'done' && !cancelled;
  const lastText = [...trace].reverse().find((e) => e.kind === 'text');

  const act = async (fn: () => Promise<void>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      toast('ok', ok);
      return true;
    } catch (e) {
      toast('err', errMsg(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const send = async () => {
    const t = note.trim();
    if (t.length < 2) return;
    const ok = await act(() => api().steerTask(task.id, t), execDoing ? '지시를 받았어요. 지금 작성이 끝나면 바로 반영해요.' : '지시를 반영해 다시 작성해요.');
    if (ok) setNote('');
  };
  const who = (id: string) => (id === 'teacher' ? '교사' : agentName(snap, id));

  return (
    <section className={`trace${big ? ' big' : ''}`} aria-label="작업 화면">
      <div className="trace-head">
        <h3 className="small-h">작업 화면</h3>
        {working && (
          <span className="live-pill" aria-live="polite">
            <span className="live-dot" aria-hidden="true" /> 작업 중
          </span>
        )}
        {task.hold && <span className="muted small">· 이번 단계가 끝나면 멈춰요</span>}
        {task.paused && <span className="warn-text small">· 멈춰 둔 업무</span>}
        <span className="grow" />
        <button className="btn ghost small" onClick={() => setBig(!big)} aria-pressed={big}>
          {big ? '작게 보기' : '크게 보기'}
        </button>
      </div>

      <div
        className="trace-box"
        ref={boxRef}
        role="log"
        aria-live="off"
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
      >
        {trace.length === 0 ? (
          <p className="muted small">아직 기록이 없어요. 에이전트가 일을 시작하면 여기에 실시간으로 보여요.</p>
        ) : (
          <ol className="trace-list">
            {trace.map((e, i) => (
              <li key={`${e.at}-${i}`} className={`tr-${e.kind}`}>
                <span className="tr-time">{timeText(e.at)}</span>
                <span className="tr-who">
                  <span aria-hidden="true">{KIND_ICON[e.kind]}</span> {who(e.agentId)}
                </span>
                {e.kind === 'text' ? <TraceText text={e.text} live={execDoing && e === lastText && i === trace.length - 1} /> : <span className="tr-body">{e.text}</span>}
              </li>
            ))}
          </ol>
        )}
      </div>

      {open && (
        <div className="trace-ctl">
          <label className="sr-only" htmlFor={`steer-${task.id}`}>
            에이전트에게 지시 추가
          </label>
          <textarea
            id={`steer-${task.id}`}
            className="input"
            rows={2}
            maxLength={1000}
            placeholder={execDoing ? '작성 중에 더할 지시 (예: 표로 정리해 줘, 학부모용 말투로)…' : '고칠 점을 적으면 다시 작성해요 (검수·승인은 새로 받아요)…'}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void send();
            }}
          />
          <div className="row">
            <button className="btn primary small" disabled={busy || note.trim().length < 2} onClick={() => void send()}>
              지시 보내기
            </button>
            {task.paused ? (
              <button className="btn small" disabled={busy} onClick={() => void act(() => api().holdTask(task.id, false), '이어서 진행해요.')}>
                이어서 진행
              </button>
            ) : (
              <button className="btn ghost small" disabled={busy} aria-pressed={!!task.hold} onClick={() => void act(() => api().holdTask(task.id, !task.hold), task.hold ? '멈춤 예약을 취소했어요.' : '이번 단계가 끝나면 멈춰요.')}>
                {task.hold ? '멈춤 예약 취소' : '이번 단계 끝나면 멈춤'}
              </button>
            )}
            <span className="muted small">Ctrl+Enter로 보내기</span>
          </div>
        </div>
      )}
    </section>
  );
}
