import { useEffect, useMemo, useState } from 'react';
import { errMsg } from '@core/util';
import { agentName, api, actions, toast, useStore } from '../store';
import { copyRich, printHtml, styledHtml } from '../richcopy';
import { ApprovalCard } from './Approvals';
import { TaskTrace } from './TaskTrace';
import { diffLines } from '@core/diff';
import { markdownToDocx } from '@core/docx';
import { Badge, Md, Modal, STEP_STATUS, dateTimeText } from './common';

const STEP_ICON: Record<string, string> = { todo: '○', doing: '◔', review: '◑', awaiting_approval: '✋', blocked: '⚠', failed: '✕', done: '✓' };

function download(name: string, text: string | Uint8Array, type = 'text/markdown;charset=utf-8'): void {
  const url = URL.createObjectURL(new Blob([text as BlobPart], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name.replace(/[\\/:*?"<>|]+/g, '_');
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function DiffView({ before, after, beforeLabel, afterLabel }: { before: string; after: string; beforeLabel: string; afterLabel: string }) {
  const { lines, truncated } = useMemo(() => diffLines(before, after), [before, after]);
  const added = lines.filter((l) => l.op === 'add').length;
  const removed = lines.filter((l) => l.op === 'del').length;
  return (
    <div className="diff">
      <p className="small muted">
        {beforeLabel} → {afterLabel}: <span className="diff-add-text">+{added}줄</span> · <span className="diff-del-text">−{removed}줄</span>
        {truncated && ' (앞부분 1,500줄만 비교)'}
      </p>
      <ol className="diff-lines">
        {lines.map((l, i) => (
          <li key={i} className={`diff-${l.op}`}>
            <span className="diff-mark" aria-label={l.op === 'add' ? '더한 줄' : l.op === 'del' ? '지운 줄' : undefined}>
              {l.op === 'add' ? '+' : l.op === 'del' ? '−' : ' '}
            </span>
            <span className="diff-text">{l.text || ' '}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

export function TaskPanel({ taskId }: { taskId: string }) {
  const task = useStore((s) => s.snap?.tasks.find((t) => t.id === taskId));
  const snap = useStore((s) => s.snap);
  const approvals = snap?.approvals;
  const [outPath, setOutPath] = useState<string | null>(null);
  const [content, setContent] = useState('');
  const [raw, setRaw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [compare, setCompare] = useState(false);
  const [prevContent, setPrevContent] = useState('');
  const [exported, setExported] = useState<{ file: string; name: string } | null>(null);
  const [exporting, setExporting] = useState<'docx' | 'hwp' | null>(null);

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

  const wantedIdx = outputs.findIndex((o) => o.path === wanted);
  const prevOut = wantedIdx > 0 ? outputs[wantedIdx - 1] : undefined;
  useEffect(() => {
    let cancel = false;
    if (!compare || !prevOut) return;
    api()
      .readOutput(prevOut.path, true)
      .then((t) => !cancel && setPrevContent(t))
      .catch(() => !cancel && setPrevContent(''));
    return () => {
      cancel = true;
    };
  }, [compare, prevOut?.path]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!task) {
    return (
      <Modal title="업무" onClose={() => actions.openTask(null)}>
        <p>업무를 찾을 수 없어요.</p>
      </Modal>
    );
  }
  const name = (id: string) => agentName(snap, id);
  const pending = (approvals ?? []).filter((a) => a.taskId === task.id && a.status === 'pending');
  const canRetry = (task.status === 'blocked' || task.status === 'failed') && !task.paused && task.summary !== '취소되었습니다.';
  const canCancel = task.status !== 'done' && task.summary !== '취소되었습니다.';
  const saveAs = async (format: 'docx' | 'hwp') => {
    if (!wanted || !api().exportOutput) return;
    setExporting(format);
    setExported(null);
    try {
      const r = await api().exportOutput!(wanted, format);
      setExported(r);
      toast('ok', format === 'hwp' ? '한글 파일로 저장했어요.' : 'Word 파일로 저장했어요.');
    } catch (e) {
      toast('err', errMsg(e));
    } finally {
      setExporting(null);
    }
  };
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
        {task.usage && <span className="muted small" title={task.usage.estimated ? '모의 엔진: 글자 수로 어림한 값' : '엔진이 알려 준 값'}>· 토큰 {(task.usage.input + task.usage.output).toLocaleString('ko-KR')}{task.usage.estimated ? '(추정)' : ''}</span>}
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

      {(task.parentId || task.childIds?.length) && (
        <div className="team-links">
          {task.parentId && (
            <p className="small">
              팀 분담으로 맡은 업무예요 · 상위 업무:{' '}
              <button className="link small" onClick={() => actions.openTask(task.parentId!)}>
                {snap?.tasks.find((t) => t.id === task.parentId)?.title ?? '보기'}
              </button>
            </p>
          )}
          {!!task.childIds?.length && (
            <>
              <h3 className="small-h">나눠 맡긴 업무</h3>
              <ul className="team-kids">
                {task.childIds.map((id) => {
                  const c = snap?.tasks.find((t) => t.id === id);
                  if (!c) return null;
                  return (
                    <li key={id}>
                      <span className={`status-pill st-${c.status}`}>{STEP_STATUS[c.status]}</span>{' '}
                      <button className="link small" onClick={() => actions.openTask(id)}>
                        {c.title}
                      </button>{' '}
                      <span className="muted small">· {name(c.steps.find((x) => x.key === 'execute')?.agentId ?? '')}</span>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>
      )}

      <TaskTrace task={task} />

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
            {prevOut && (
              <button className="btn ghost small" aria-pressed={compare} onClick={() => setCompare(!compare)}>
                {compare ? '비교 닫기' : `${prevOut.label}과 비교`}
              </button>
            )}
            <button
              className="btn ghost small"
              onClick={() => {
                void navigator.clipboard?.writeText(content).then(
                  () => toast('ok', '글자만 복사했어요.'),
                  () => toast('err', '복사하지 못했어요.'),
                );
              }}
            >
              글자 복사
            </button>
            <button
              className="btn ghost small"
              title="표·제목 서식을 유지한 채 복사해요. 한글·워드·메일에 붙여 넣어 보세요."
              onClick={() => {
                copyRich(styledHtml(content), content).then(
                  () => toast('ok', '서식 그대로 복사했어요. 한글·워드·메일에 붙여 넣어 보세요.'),
                  (e: unknown) => toast('err', errMsg(e)),
                );
              }}
            >
              서식 그대로 복사
            </button>
            <button className="btn ghost small" onClick={() => printHtml(styledHtml(content), task.title)}>
              인쇄·PDF
            </button>
            <button className="btn ghost small" onClick={() => download(`${task.title}.md`, content)}>
              내려받기(.md)
            </button>
            {api().exportOutput ? (
              <>
                <button className="btn ghost small" disabled={!!exporting || !wanted} onClick={() => void saveAs('docx')}>
                  {exporting === 'docx' ? '저장 중…' : 'Word로 저장'}
                </button>
                <button className="btn ghost small" disabled={!!exporting || !wanted} title="한컴오피스 한글이 설치된 PC에서만 돼요" onClick={() => void saveAs('hwp')}>
                  {exporting === 'hwp' ? '한글로 바꾸는 중…' : '한글로 저장'}
                </button>
              </>
            ) : (
              <button className="btn ghost small" onClick={() => download(`${task.title}.docx`, markdownToDocx(content, task.title), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')}>
                Word 내려받기
              </button>
            )}
          </div>
          {exporting === 'hwp' && <p className="small muted">한글이 "접근 허용" 창을 띄우면 [허용]을 눌러 주세요. (설정에서 승인 모듈을 등록하면 창 없이 바뀌어요)</p>}
          {exported && (
            <p className="small callout">
              저장했어요: <strong>{exported.name}</strong>{' '}
              <button className="link small" onClick={() => void api().showExport?.(exported.file).catch((e: unknown) => toast('err', errMsg(e)))}>
                폴더에서 보기
              </button>
            </p>
          )}
          {outputs.find((o) => o.path === wanted)?.containsPii && <p className="small warn-text">이 파일에는 학생 실명이 들어 있어요. 이 컴퓨터에만 보관되며 AI에게 전달되지 않았어요.</p>}
          {compare && prevOut ? (
            <DiffView before={prevContent} after={content} beforeLabel={prevOut.label} afterLabel={outputs[wantedIdx]?.label ?? ''} />
          ) : (
            <div className="viewer">{raw ? <pre>{content}</pre> : <Md text={content} />}</div>
          )}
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
            중단(업무 취소)
          </button>
        )}
      </div>
    </Modal>
  );
}
