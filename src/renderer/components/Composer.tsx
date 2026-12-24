import { useEffect, useRef, useState } from 'react';
import type { DemoScenario } from '@core/scenarios';
import type { AttachmentKind } from '@core/types';
import { errMsg } from '@core/util';
import { actions, api, toast, useStore } from '../store';

interface Att {
  name: string;
  kind: AttachmentKind;
  content: string;
}

const MAX_FILES = 5;
const MAX_CHARS = 400_000;

async function readAttachment(f: File): Promise<Att> {
  if (!/\.(csv|txt|md)$/i.test(f.name)) throw new Error('CSV·텍스트·마크다운 파일만 올릴 수 있어요. 엑셀은 CSV로 저장해서 올려 주세요.');
  const buf = await f.arrayBuffer();
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    text = new TextDecoder('euc-kr').decode(buf); // 엑셀에서 저장한 한글 CSV(CP949) 대응
  }
  if (text.length > MAX_CHARS) throw new Error(`'${f.name}'은(는) 너무 커요. 40만 자 이하로 나눠서 올려 주세요.`);
  const kind: AttachmentKind = /\.csv$/i.test(f.name) ? 'csv' : /\.md$/i.test(f.name) ? 'md' : 'text';
  return { name: f.name, kind, content: text };
}

export function Composer() {
  const scenarios = useStore((s) => s.scenarios);
  const agents = useStore((s) => s.snap?.agents);
  const draft = useStore((s) => s.draft);
  const [owner, setOwner] = useState('');
  const [team, setTeam] = useState(false);
  const [text, setText] = useState('');
  const [atts, setAtts] = useState<Att[]>([]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const seen = useRef(draft.nonce);

  // 레시피·명령창에서 보낸 초안을 받는다
  useEffect(() => {
    if (draft.nonce === seen.current) return;
    seen.current = draft.nonce;
    setText(draft.text);
    if (draft.agentId) setOwner(draft.agentId);
    setNote('초안을 넣었어요. 빈칸이나 내용을 확인하고 업무 요청을 눌러 주세요.');
    requestAnimationFrame(() => taRef.current?.focus());
  }, [draft]);

  // 담당으로 고른 에이전트가 삭제되면 자동 배정으로
  useEffect(() => {
    if (owner && !agents?.some((a) => a.id === owner)) setOwner('');
  }, [agents, owner]);

  const load = (s: DemoScenario) => {
    setText(s.text);
    setAtts(s.attachments.map((a) => ({ ...a })));
    setNote(`예시를 불러왔어요: ${s.description}`);
  };

  const addFiles = async (files: FileList | null) => {
    if (!files) return;
    try {
      const next = [...atts];
      for (const f of Array.from(files)) {
        if (next.length >= MAX_FILES) throw new Error(`첨부는 ${MAX_FILES}개까지 올릴 수 있어요.`);
        next.push(await readAttachment(f));
      }
      setAtts(next);
    } catch (e) {
      toast('err', errMsg(e));
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const submit = async () => {
    if (busy || text.trim().length < 2) return;
    setBusy(true);
    try {
      const t = await api().submitTask({ text, attachments: atts, ...(owner ? { agentId: owner } : {}), ...(team ? { team: true } : {}) });
      toast('ok', `접수했어요 (${t.type}${t.sensitivity >= 2 ? ' · 학생 정보 비식별 처리' : ''})`);
      setText('');
      setAtts([]);
      setNote('');
    } catch (e) {
      toast('err', errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="composer"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="chips" role="group" aria-label="예시 업무">
        <span className="chips-label">예시</span>
        {scenarios.map((s) => (
          <button key={s.id} type="button" className="chip" onClick={() => load(s)} title={s.description}>
            {s.label}
          </button>
        ))}
        <button type="button" className="chip accent" onClick={() => actions.setOverlay('recipes')} title="상황을 고르면 맡길 직원과 요청문을 준비해 드려요">
          📋 작업 가이드
        </button>
      </div>
      <label className="sr-only" htmlFor="task-text">
        업무 요청
      </label>
      <textarea
        ref={taRef}
        id="task-text"
        value={text}
        maxLength={4000}
        rows={2}
        placeholder="어떤 일을 맡길까요? 예) 2학기 말하기 수행평가 채점 기준표를 만들어줘. 만점은 100점이야."
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
            e.preventDefault();
            void submit();
          }
        }}
      />
      {atts.length > 0 && (
        <ul className="att-list" aria-label="첨부 파일">
          {atts.map((a, i) => (
            <li key={`${a.name}-${i}`}>
              <span>📎 {a.name}</span>
              <button type="button" className="icon-btn small" aria-label={`${a.name} 첨부 제거`} onClick={() => setAtts(atts.filter((_, k) => k !== i))}>
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="composer-row">
        <input ref={fileRef} type="file" accept=".csv,.txt,.md" multiple hidden onChange={(e) => void addFiles(e.target.files)} />
        <button type="button" className="btn ghost" onClick={() => fileRef.current?.click()}>
          파일 첨부
        </button>
        <label className="owner-pick">
          <span className="sr-only">담당 에이전트</span>
          <select className="input" value={owner} onChange={(e) => setOwner(e.target.value)} title="맡길 에이전트를 직접 고를 수 있어요. 글 앞에 @이름 을 써도 돼요.">
            <option value="">담당: 자동 배정</option>
            {agents
              ?.filter((a) => a.roleKey !== 'review')
              .map((a) => (
                <option key={a.id} value={a.id}>
                  담당: {a.name} · {a.role}
                </option>
              ))}
          </select>
        </label>
        <label className="team-pick small" title="팀장이 요청을 2~4개로 나눠 동료들에게 맡기고, 모두 끝나면 한 편으로 합쳐요. 큰 업무(행사 계획·학기 정리 등)에 좋아요.">
          <input type="checkbox" checked={team} onChange={(e) => setTeam(e.target.checked)} /> 팀으로 나눠 맡기기
        </label>
        <span className="hint" aria-live="polite">
          {note || '학생 이름·학번·연락처는 자동으로 비식별 처리돼요. 비밀번호·API 키는 입력하지 마세요. (Ctrl+K: 빠른 명령)'}
        </span>
        <span className="grow" />
        <span className="count">{text.length}/4000</span>
        <button type="submit" className="btn primary" disabled={busy || text.trim().length < 2}>
          {busy ? '접수 중…' : '업무 요청'}
        </button>
      </div>
    </form>
  );
}
