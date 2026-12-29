import { useState } from 'react';
import { AGENT_TEMPLATES, composePrompt } from '@core/agents';
import { MAX_ACTIVE_AGENTS, type Avatar as AvatarT, type EngineId } from '@core/types';
import { errMsg } from '@core/util';
import { actions, api, toast, useStore } from '../store';
import { AvatarEditor, PromptEditor, randomAvatar } from './AgentEditing';
import { ENGINE_NAME, Modal } from './common';

/** 새 에이전트 만들기 — 템플릿을 고르면 모든 칸이 채워지고, 그대로 만들거나 고쳐서 만들 수 있다. */
export function NewAgentModal() {
  const snap = useStore((s) => s.snap);
  const [name, setName] = useState('');
  const [role, setRole] = useState('');
  const [skills, setSkills] = useState('');
  const [prompt, setPrompt] = useState('');
  const [avatar, setAvatar] = useState<AvatarT>(randomAvatar);
  const [engine, setEngine] = useState<string>('');
  const arg = useStore((s) => s.overlayArg);
  const [dept, setDept] = useState(() => (snap?.departments.some((d) => d.id === arg) ? arg! : (snap?.departments[0]?.id ?? '')));
  const [tpl, setTpl] = useState<string | null>(null);
  const [tplKey, setTplKey] = useState(0);
  const [busy, setBusy] = useState(false);
  if (!snap) return null;
  const active = snap.agents.length;
  const full = active >= MAX_ACTIVE_AGENTS;
  const t = AGENT_TEMPLATES.find((x) => x.id === tpl);

  const applyTemplate = (id: string | null) => {
    setTpl(id);
    setTplKey((k) => k + 1);
    const x = AGENT_TEMPLATES.find((a) => a.id === id);
    if (!x) {
      setName('');
      setRole('');
      setSkills('');
      setPrompt('');
      setAvatar(randomAvatar());
      return;
    }
    const taken = new Set(snap.agents.map((a) => a.name));
    let n = x.name;
    for (let i = 2; taken.has(n); i++) n = `${x.name}${i}`;
    setName(n);
    setRole(x.role);
    setSkills(x.skills.join(', '));
    setPrompt(composePrompt({ name: n, role: x.role, tone: x.tone, duties: x.duties, avoid: x.avoid }));
    setAvatar({ ...x.avatar });
  };

  const create = async () => {
    setBusy(true);
    try {
      const a = await api().createAgent({
        name: name.trim(),
        role: role.trim(),
        skills: skills.split(/[,，、\n]/).map((s) => s.trim()).filter(Boolean),
        systemPrompt: prompt.trim(),
        avatar,
        engine: engine === '' ? null : (engine as EngineId),
        ...(dept && { deptId: dept }),
      });
      toast('ok', `${a.name}이(가) 교무실에 합류했어요!`);
      actions.setOverlay(null);
      actions.openAgent(a.id);
    } catch (e) {
      toast('err', errMsg(e));
    } finally {
      setBusy(false);
    }
  };
  const ready = name.trim().length > 0 && role.trim().length > 0 && prompt.trim().length >= 10;

  return (
    <Modal title="새 에이전트 만들기" wide onClose={() => actions.setOverlay(null)}>
      {full && <p className="callout warn">에이전트는 {MAX_ACTIVE_AGENTS}명까지 만들 수 있어요. 안 쓰는 에이전트를 삭제한 뒤 다시 만들어 주세요.</p>}
      <h3 className="small-h">1. 비슷한 역할을 골라 시작하기 (건너뛰어도 돼요)</h3>
      <div className="tpl-grid" role="radiogroup" aria-label="에이전트 템플릿">
        <button type="button" role="radio" aria-checked={tpl === null} className={`tpl${tpl === null ? ' on' : ''}`} onClick={() => applyTemplate(null)}>
          <strong>빈 에이전트 (직접 작성)</strong>
          <small>이름과 역할 지침을 처음부터 직접 정해요</small>
        </button>
        {AGENT_TEMPLATES.filter((x) => x.id !== 'blank').map((x) => (
          <button key={x.id} type="button" role="radio" aria-checked={tpl === x.id} className={`tpl${tpl === x.id ? ' on' : ''}`} onClick={() => applyTemplate(x.id)}>
            <strong>{x.title}</strong>
            <small>{x.blurb}</small>
          </button>
        ))}
      </div>

      <h3 className="small-h">2. 기본 정보</h3>
      <div className="grid-2">
        <label className="field">
          <span>이름 (12자 이내)</span>
          <input className="input" value={name} maxLength={12} placeholder="예) 소담" onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="field">
          <span>한 줄 역할 (20자 이내)</span>
          <input className="input" value={role} maxLength={20} placeholder="예) 학급 운영" onChange={(e) => setRole(e.target.value)} />
        </label>
      </div>
      <label className="field">
        <span>담당 영역 (쉼표로 구분, 8개까지)</span>
        <input className="input" value={skills} placeholder="예) 알림장, 학급 안내문, 상담 일지" onChange={(e) => setSkills(e.target.value)} />
      </label>
      <label className="field">
        <span>소속 부서</span>
        <select className="input" value={dept} onChange={(e) => setDept(e.target.value)}>
          {snap.departments.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>사용할 AI 엔진</span>
        <select className="input" value={engine} onChange={(e) => setEngine(e.target.value)} disabled={snap.mode === 'demo'}>
          <option value="">기본 엔진 따르기</option>
          {(['claude-cli', 'codex', 'gemini', 'ollama'] as const).map((id) => (
            <option key={id} value={id}>
              {ENGINE_NAME[id]}
            </option>
          ))}
        </select>
      </label>

      <h3 className="small-h">3. 모습</h3>
      <AvatarEditor value={avatar} onChange={setAvatar} />

      <h3 className="small-h">4. 역할 지침</h3>
      <PromptEditor key={tplKey} name={name} role={role} value={prompt} onChange={setPrompt} initialTone={t?.tone} initialDuties={t?.duties} initialAvoid={t?.avoid} />

      <p className="callout">새 에이전트는 <strong>파일 읽기와 작업 폴더 쓰기</strong>만 할 수 있어요. 발송·상신·나이스 입력 같은 외부 작업은 항상 교사의 승인을 거쳐요.{snap.mode === 'demo' ? ' 데모 모드에서는 모의 엔진이 답하므로 지침이 결과 글에는 반영되지 않아요.' : ''}</p>
      <div className="row end">
        <button className="btn ghost" onClick={() => actions.setOverlay(null)}>
          취소
        </button>
        <button className="btn primary" disabled={!ready || busy || full} onClick={() => void create()}>
          {busy ? '만드는 중…' : '에이전트 만들기'}
        </button>
      </div>
    </Modal>
  );
}
