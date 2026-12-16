/**
 * 교무 스킬 관리 — 기본 스킬 켜고 끄기, 직접 만든 스킬 추가·고치기·지우기.
 * 스킬은 업무 종류나 요청문의 낱말이 맞으면 작성 에이전트에게 지침으로 붙는다(한 업무에 최대 2개).
 */
import { useEffect, useState } from 'react';
import type { Skill, SkillInput } from '@core/skills';
import { TaskTypeSchema, type TaskType } from '@core/types';
import { errMsg } from '@core/util';
import { api, toast } from '../store';
import { Badge } from './common';

const TYPES = TaskTypeSchema.options;
const EMPTY: SkillInput = { name: '', description: '', types: [], keywords: [], body: '' };

function SkillEditor({ initial, onDone }: { initial: SkillInput; onDone: (list?: Skill[]) => void }) {
  const [v, setV] = useState<SkillInput>(initial);
  const [words, setWords] = useState(initial.keywords.join(', '));
  const [busy, setBusy] = useState(false);
  const toggleType = (t: TaskType) => setV({ ...v, types: v.types.includes(t) ? v.types.filter((x) => x !== t) : [...v.types, t] });
  const save = async () => {
    setBusy(true);
    try {
      const keywords = words.split(',').map((w) => w.trim()).filter(Boolean);
      const list = await api().saveSkill({ ...v, keywords });
      toast('ok', '스킬을 저장했어요.');
      onDone(list);
    } catch (e) {
      toast('err', errMsg(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="skill-editor">
      <label className="field">
        <span>이름</span>
        <input className="input" maxLength={30} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} placeholder="예) 학년 협의록" />
      </label>
      <label className="field">
        <span>설명 (선택)</span>
        <input className="input" maxLength={120} value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} placeholder="언제 쓰는 스킬인지 한 줄로" />
      </label>
      <div className="field">
        <span>붙일 업무 종류</span>
        <div className="row" role="group" aria-label="붙일 업무 종류">
          {TYPES.map((t) => (
            <button key={t} type="button" className={`chip${v.types.includes(t) ? ' on' : ''}`} aria-pressed={v.types.includes(t)} onClick={() => toggleType(t)}>
              {t}
            </button>
          ))}
        </div>
      </div>
      <label className="field">
        <span>요청문에 이 낱말이 있으면 붙이기 (쉼표로 구분)</span>
        <input className="input" value={words} onChange={(e) => setWords(e.target.value)} placeholder="예) 협의록, 협의회, 회의록" />
      </label>
      <label className="field">
        <span>지침</span>
        <textarea className="input" rows={8} maxLength={6000} value={v.body} onChange={(e) => setV({ ...v, body: e.target.value })} placeholder={'에이전트가 따를 작성 방법을 적어요.\n예) 1. 일시·장소·참석자 2. 안건별 논의 내용 3. 결정 사항과 담당…'} />
      </label>
      <p className="small muted">지침은 AI에게 그대로 전달돼요. 학생 이름·연락처 같은 개인정보는 넣지 마세요.</p>
      <div className="row end">
        <button className="btn ghost small" onClick={() => onDone()}>
          닫기
        </button>
        <button className="btn primary small" disabled={busy || !v.name.trim() || v.body.trim().length < 10} onClick={() => void save()}>
          저장
        </button>
      </div>
    </div>
  );
}

export function SkillsPanel() {
  const [list, setList] = useState<Skill[] | null>(null);
  const [edit, setEdit] = useState<SkillInput | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    api()
      .listSkills()
      .then(setList)
      .catch((e) => toast('err', errMsg(e)));
  }, []);

  const run = async (fn: () => Promise<Skill[]>, ok?: string) => {
    try {
      setList(await fn());
      if (ok) toast('ok', ok);
    } catch (e) {
      toast('err', errMsg(e));
    }
  };

  return (
    <section className="panel">
      <h2>교무 스킬</h2>
      <p className="small muted">업무 종류나 요청문 낱말이 맞으면 작성 에이전트에게 작성 방법을 붙여 줘요(한 업무에 최대 2개). 작업 화면에 "스킬 적용"으로 표시돼요.</p>
      {!list ? (
        <p className="muted small">불러오는 중…</p>
      ) : (
        <ul className="skill-list">
          {list.map((s) => (
            <li key={s.id}>
              <label className="switch-row">
                <input type="checkbox" checked={s.enabled} onChange={(e) => void run(() => api().setSkillEnabled(s.id, e.target.checked), e.target.checked ? `${s.name} 스킬을 켰어요.` : `${s.name} 스킬을 껐어요.`)} />
                <span>
                  <strong>
                    {s.name} {s.builtin ? <Badge>기본</Badge> : <Badge kind="info">직접 만듦</Badge>}
                  </strong>
                  <small>
                    {s.description || '설명 없음'}
                    {(s.types.length > 0 || s.keywords.length > 0) && ` · ${[...s.types, ...s.keywords].slice(0, 6).join(', ')}`}
                  </small>
                </span>
              </label>
              <div className="row">
                <button className="link small" onClick={() => setOpen(open === s.id ? null : s.id)} aria-expanded={open === s.id}>
                  {open === s.id ? '지침 접기' : '지침 보기'}
                </button>
                {!s.builtin && (
                  <>
                    <button className="link small" onClick={() => setEdit({ id: s.id, name: s.name, description: s.description, types: s.types, keywords: s.keywords, body: s.body })}>
                      고치기
                    </button>
                    <button
                      className="link small"
                      onClick={() => {
                        if (confirm(`"${s.name}" 스킬을 지울까요?`)) void run(() => api().deleteSkill(s.id), '스킬을 지웠어요.');
                      }}
                    >
                      지우기
                    </button>
                  </>
                )}
              </div>
              {open === s.id && <pre className="skill-body">{s.body}</pre>}
            </li>
          ))}
        </ul>
      )}
      {edit ? (
        <SkillEditor
          key={edit.id ?? 'new'}
          initial={edit}
          onDone={(l) => {
            if (l) setList(l);
            setEdit(null);
          }}
        />
      ) : (
        <div className="row">
          <button className="btn small" onClick={() => setEdit({ ...EMPTY })}>
            + 새 스킬 만들기
          </button>
        </div>
      )}
    </section>
  );
}
