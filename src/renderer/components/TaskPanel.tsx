import { useEffect, useMemo, useState } from 'react';
import { errMsg } from '@core/util';
import { api, actions, toast, useStore } from '../store';
import { ApprovalCard } from './Approvals';
import { Badge, Md, Modal, STEP_STATUS, dateTimeText } from './common';

const STEP_ICON: Record<string, string> = { todo: '○', doing: '◔', review: '◑', awaiting_approval: '✋', blocked: '⚠', failed: '✕', done: '✓' };

function download(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name.replace(/[\\/:*?"<>|]+/g, '_');
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function TaskPanel({ taskId }: { taskId: string }) {
  const task = useStore((s) => s.snap?.tasks.find((t) => t.id === taskId));
  const agents = useStore((s) => s.snap?.agents);
  const approvals = useStore((s) => s.snap?.approvals);
  const [outPath, setOutPath] = useState<string | null>(null);
  const [content, setContent] = useState('');
  const [raw, setRaw] = useState(false);
  const [busy, setBusy] = useState(false);

  const outputs = task?.outputs ?? [];
  const wanted = useMemo(() => outPath ?? outputs.find((o) => o.final)?.path ?? outputs[outputs.length - 1]?.path ?? null, [outPath, outputs]);

  useEffect(() => {
    let cancel = false;
    if (!wanted) {
      setContent('');
      return;
    }
    api()
      .readOutput(wanted, true)
      .then((t) => !cancel && setContent(t))
      .catch((e) => !cancel && setContent(`(불러오지 못했어요: ${errMsg(e)})`));
    return () => {
      cancel = true;
    };
  }, [wanted, task?.updatedAt]);

  if (!task) {
    return (
      <Modal title="업무" onClose={() => actions.openTask(null)}>
        <p>업무를 찾을 수 없어요.</p>
      </Modal>
    );
  }
  const name = (id: string) => agents?.find((a) => a.id === id)?.name ?? id;
  const pending = (approvals ?? []).filter((a) => a.taskId === task.id && a.status === 'pending');
  const canRetry = task.status === 'blocked' || task.status === 'failed';
  const canCancel = task.status !== 'done' && task.summary !== '취소되었습니다.';
  const act = async (fn: () => Promise<void>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      toast('ok', ok);
    } catch (e) {
      toast('err', errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={task.title} wide onClose={() => actions.openTask(null)}>
      <div className="task-head">
        <Badge>{task.type}</Badge>
        <Badge kind={task.status === 'done' ? 'ok' : task.status === 'blocked' || task.status === 'failed' ? 'err' : 'info'}>{STEP_STATUS[task.status]}</Badge>
        {task.sensitivity >= 2 && <Badge kind="lock">🔒 학생 정보 · 비식별 처리됨</Badge>}
        <span className="muted small">접수 {dateTimeText(task.createdAt)}</span>
      </div>
      {task.summary && <p className="summary">{task.summary}</p>}
      <details className="request">
        <summary>요청 내용</summary>
        <p>{task.request}</p>
      </details>

      <h3 className="small-h">진행 단계</h3>
      <ol className="timeline">
        {task.steps.map((s) => (
          <li key={s.id} className={`st-${s.status}`}>
            <span className="tl-icon" aria-hidden="true">
              {STEP_ICON[s.status]}
            </span>
            <div>
              <strong>{s.title}</strong> <span className="muted small">· {name(s.agentId)} · {STEP_STATUS[s.status]}{s.attempts > 1 ? ` · ${s.attempts}회 시도` : ''}</span>
              {s.note && <p className="small note">{s.note}</p>}
            </div>
          </li>
        ))}
      </ol>

      {pending.map((a) => (
        <ApprovalCard key={a.id} approval={a} />
      ))}

      {outputs.length > 0 && (
        <>
          <h3 className="small-h">결과물</h3>
          <div className="out-tabs" role="tablist">
            {outputs.map((o) => (
              <button key={o.path} role="tab" aria-selected={o.path === wanted} className={`chip${o.path === wanted ? ' on' : ''}`} onClick={() => setOutPath(o.path)}>
                {o.containsPii ? '🔒 ' : ''}
                {o.label}
              </button>
            ))}
          </div>
          <div className="row">
            <button className="btn ghost small" onClick={() => setRaw(!raw)}>
              {raw ? '미리보기' : '원문 보기'}
            </button>
            <button
              className="btn ghost small"
              onClick={() => {
                void navigator.clipboard?.writeText(content).then(
                  () => toast('ok', '복사했어요.'),
                  () => toast('err', '복사하지 못했어요.'),
                );
              }}
            >
              복사
            </button>
            <button className="btn ghost small" onClick={() => download(`${task.title}.md`, content)}>
              내려받기
            </button>
          </div>
          {outputs.find((o) => o.path === wanted)?.containsPii && <p className="small warn-text">이 파일에는 학생 실명이 들어 있어요. 이 컴퓨터에만 보관되며 AI에게 전달되지 않았어요.</p>}
          <div className="viewer">{raw ? <pre>{content}</pre> : <Md text={content} />}</div>
        </>
      )}

      <div className="row end">
        {canRetry && (
          <button className="btn" disabled={busy} onClick={() => void act(() => api().retryTask(task.id), '다시 시작했어요.')}>
            다시 시도
          </button>
        )}
        {canCancel && (
          <button className="btn ghost" disabled={busy} onClick={() => void act(() => api().cancelTask(task.id), '취소했어요.')}>
            업무 취소
          </button>
        )}
      </div>
    </Modal>
  );
}
