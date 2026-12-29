import { useEffect, useMemo, useRef, useState } from 'react';
import { defaultAgentById, stripCommonRules } from '@core/agents';
import { departmentOf } from '@core/departments';
import { doneCount, levelFor } from '@core/levels';
import type { Avatar as AvatarT, EngineId } from '@core/types';
import { errMsg } from '@core/util';
import { api, actions, toast, useStore } from '../store';
import { AvatarEditor, PromptEditor } from './AgentEditing';
import { AGENT_STATUS, Avatar, Badge, ENGINE_NAME, Md, Modal, PERMISSION_TEXT } from './common';

type Tab = 'profile' | 'prompt' | 'chat';
const TAB_LABEL: Record<Tab, string> = { profile: '프로필·모습', prompt: '역할 지침', chat: '대화' };

export function LevelBadge({ agentId }: { agentId: string }) {
  const tasks = useStore((s) => s.snap?.tasks);
  const lv = useMemo(() => levelFor(doneCount(tasks ?? [], agentId)), [tasks, agentId]);
  return (
    <span className={`level-badge lvl-${['새내기', '든든', '베테랑', '명예부장'].indexOf(lv.name)}`} title={`마친 업무 ${lv.done}건${lv.next !== null ? ` · 다음 단계까지 ${lv.next}건` : ' · 최고 단계'}`}>
      {lv.name}
    </span>
  );
}

export function AgentPanel({ agentId }: { agentId: string }) {
  const agent = useStore((s) => s.snap?.agents.find((a) => a.id === agentId));
  const rt = useStore((s) => s.snap?.runtime[agentId]);
  const engines = useStore((s) => s.snap?.engines);
  const mode = useStore((s) => s.snap?.mode);
  const tasks = useStore((s) => s.snap?.tasks);
  const departments = useStore((s) => s.snap?.departments) ?? [];
  const [tab, setTab] = useState<Tab>('profile');
  const [name, setName] = useState(agent?.name ?? '');
  const [role, setRole] = useState(agent?.role ?? '');
  const [skills, setSkills] = useState(agent?.skills.join(', ') ?? '');
  const [prompt, setPrompt] = useState(agent ? stripCommonRules(agent.systemPrompt) : '');
  const [avatar, setAvatar] = useState<AvatarT | null>(agent?.avatar ?? null);
  const [chat, setChat] = useState<{ me: boolean; text: string }[]>([]);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<null | 'reset' | 'delete'>(null);
  const logRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight });
  }, [chat]);

  if (!agent || !avatar) {
    return (
      <Modal title="에이전트" onClose={() => actions.openAgent(null)}>
        <p>에이전트를 찾을 수 없어요.</p>
      </Modal>
    );
  }
  const status = rt?.status ?? 'idle';
  const current = rt?.taskId ? tasks?.find((t) => t.id === rt.taskId) : undefined;
  const isCustom = agent.roleKey === 'custom';
  const isReview = agent.roleKey === 'review';
  const skillList = skills.split(/[,，、\n]/).map((s) => s.trim()).filter(Boolean);
  const changed = {
    name: name.trim() !== agent.name,
    role: role.trim() !== agent.role,
    skills: JSON.stringify(skillList) !== JSON.stringify(agent.skills),
    systemPrompt: prompt.trim() !== stripCommonRules(agent.systemPrompt),
    avatar: JSON.stringify(avatar) !== JSON.stringify(agent.avatar),
  };
  const dirty = Object.values(changed).some(Boolean);
  const valid = name.trim().length > 0 && role.trim().length > 0 && prompt.trim().length >= 10;
  const def = defaultAgentById(agent.id);

  const save = async () => {
    setBusy(true);
    try {
      await api().updateAgent(agent.id, {
        ...(changed.name && { name: name.trim() }),
        ...(changed.role && { role: role.trim() }),
        ...(changed.skills && { skills: skillList }),
        ...(changed.systemPrompt && { systemPrompt: prompt.trim() }),
        ...(changed.avatar && { avatar }),
      });
      toast('ok', '저장했어요.');
    } catch (e) {
      toast('err', errMsg(e));
    } finally {
      setBusy(false);
    }
  };
  const setEngine = async (v: string) => {
    try {
      await api().updateAgent(agent.id, { engine: v === '' ? null : (v as EngineId) });
    } catch (e) {
      toast('err', errMsg(e));
    }
  };
  const setDept = async (deptId: string) => {
    try {
      await api().updateAgent(agent.id, { deptId });
    } catch (e) {
      toast('err', errMsg(e));
    }
  };
  const doConfirmed = async () => {
    const kind = confirm;
    setConfirm(null);
    try {
      if (kind === 'reset') {
        await api().resetAgent(agent.id);
        if (def) {
          setName(def.name);
          setRole(def.role);
          setSkills(def.skills.join(', '));
          setPrompt(stripCommonRules(def.systemPrompt));
          setAvatar({ ...def.avatar });
        }
        toast('ok', '처음 상태로 되돌렸어요.');
      } else if (kind === 'delete') {
        await api().deleteAgent(agent.id);
        toast('ok', `${agent.name}을(를) 삭제했어요. 지난 업무 기록에는 이름이 남아요.`);
        actions.openAgent(null);
      }
    } catch (e) {
      toast('err', errMsg(e));
    }
  };
  const send = async () => {
    const text = msg.trim();
    if (!text || busy) return;
    setChat((c) => [...c, { me: true, text }]);
    setMsg('');
    setBusy(true);
    try {
      const reply = await api().chat(agent.id, text);
      setChat((c) => [...c, { me: false, text: reply }]);
    } catch (e) {
      setChat((c) => [...c, { me: false, text: `(${errMsg(e)})` }]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={`${agent.name} · ${agent.role}`} wide onClose={() => actions.openAgent(null)}>
      <div className="agent-head">
        <Avatar agent={{ avatar }} size={64} />
        <div className="agent-head-text">
          <div className="row tight">
            <Badge kind={status === 'blocked' ? 'err' : status === 'working' ? 'ok' : status === 'awaiting_approval' ? 'warn' : 'info'}>{AGENT_STATUS[status]}</Badge>
            <LevelBadge agentId={agent.id} />
            {isCustom && <Badge>직접 만든 에이전트</Badge>}
          </div>
          {current && (
            <p className="small">
              <button className="link" onClick={() => actions.openTask(current.id)}>
                {current.title}
              </button>
            </p>
          )}
        </div>
      </div>

      <div className="subtabs" role="tablist" aria-label="에이전트 설정">
        {(Object.keys(TAB_LABEL) as Tab[]).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={`subtab${tab === t ? ' on' : ''}`} onClick={() => setTab(t)}>
            {TAB_LABEL[t]}
            {t !== 'chat' && (t === 'profile' ? changed.name || changed.role || changed.skills || changed.avatar : changed.systemPrompt) && <span className="dirty-dot" aria-label="저장하지 않은 변경" />}
          </button>
        ))}
      </div>

      {tab === 'profile' && (
        <div className="tab-body">
          <div className="grid-2">
            <label className="field">
              <span>이름 (12자 이내)</span>
              <input className="input" value={name} maxLength={12} onChange={(e) => setName(e.target.value)} />
            </label>
            <label className="field">
              <span>한 줄 역할 (20자 이내)</span>
              <input className="input" value={role} maxLength={20} onChange={(e) => setRole(e.target.value)} />
            </label>
          </div>
          <label className="field">
            <span>담당 영역 (쉼표로 구분)</span>
            <input className="input" value={skills} onChange={(e) => setSkills(e.target.value)} />
          </label>
          <label className="field">
            <span>소속 부서 (고르면 바로 자리를 옮겨요)</span>
            <select className="input" value={departments.length ? departmentOf(agent, departments) : ''} onChange={(e) => void setDept(e.target.value)}>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>사용할 AI 엔진</span>
            <select className="input" value={agent.engine ?? ''} onChange={(e) => void setEngine(e.target.value)} disabled={mode === 'demo'}>
              <option value="">기본 엔진 따르기</option>
              {(['claude-cli', 'codex', 'gemini', 'ollama', 'mock'] as const).map((id) => (
                <option key={id} value={id}>
                  {ENGINE_NAME[id]}
                  {engines && !engines[id]?.ok ? ' (연결 안 됨)' : ''}
                </option>
              ))}
            </select>
            {mode === 'demo' && <small className="muted">데모 모드에서는 모든 에이전트가 모의 엔진을 써요.</small>}
          </label>
          <h3 className="small-h">모습 바꾸기</h3>
          <AvatarEditor value={avatar} onChange={setAvatar} />
          <h3 className="small-h">권한과 한도</h3>
          <ul className="perm-list">
            {agent.permissions.map((p) => (
              <li key={p}>{PERMISSION_TEXT[p]}</li>
            ))}
            <li className="muted">발송·상신·나이스 입력 같은 외부 쓰기는 이 에이전트가 직접 하지 못하고, 교사의 승인을 받은 뒤에만 실행돼요.</li>
          </ul>
          <p className="small muted">
            작업당 최대 {agent.budget.maxTokens.toLocaleString('ko-KR')}토큰 · {agent.budget.maxMinutes}분 (넘으면 자동으로 멈춰요). 권한과 한도는 화면에서 바꿀 수 없어요.
          </p>
          {isReview && <p className="callout">검수 담당은 다른 에이전트의 결과를 <strong>읽기만</strong> 해요. 작성 업무를 직접 맡길 수 없어요.</p>}
        </div>
      )}

      {tab === 'prompt' && (
        <div className="tab-body">
          {mode === 'demo' && <p className="callout">데모 모드에서는 모의 엔진이 답해서, 지침을 바꿔도 결과 글은 달라지지 않아요. 실제 AI(Claude Code 등)를 연결하면 지침이 반영돼요.</p>}
          <PromptEditor key={agent.id} name={name} role={role} value={prompt} onChange={setPrompt} />
          {def && changed.systemPrompt && (
            <div className="row">
              <button className="btn ghost small" onClick={() => setPrompt(stripCommonRules(def.systemPrompt))}>
                이 칸만 기본 지침으로
              </button>
            </div>
          )}
        </div>
      )}

      {tab === 'chat' && (
        <div className="tab-body">
          <div className="chat" ref={logRef} aria-live="polite">
            {chat.length === 0 && <p className="muted small">업무와 상관없이 가볍게 물어볼 수 있어요. 비밀번호·API 키는 입력하지 마세요.</p>}
            {chat.map((c, i) => (
              <div key={i} className={`bubble ${c.me ? 'me' : 'ai'}`}>
                {c.me ? c.text : <Md text={c.text} />}
              </div>
            ))}
            {busy && <div className="bubble ai muted">생각하는 중…</div>}
          </div>
          <form
            className="row nowrap"
            onSubmit={(e) => {
              e.preventDefault();
              void send();
            }}
          >
            <input className="input grow" value={msg} maxLength={2000} placeholder="메시지를 입력하세요" aria-label="에이전트에게 보낼 메시지" onChange={(e) => setMsg(e.target.value)} />
            <button className="btn" type="submit" disabled={busy || !msg.trim()}>
              보내기
            </button>
          </form>
        </div>
      )}

      {tab !== 'chat' && (
        <div className="savebar">
          <div className="row tight">
            {def && (
              <button className="btn ghost small" onClick={() => setConfirm('reset')}>
                기본값으로 되돌리기
              </button>
            )}
            {isCustom && (
              <button className="btn ghost small danger" onClick={() => setConfirm('delete')}>
                삭제
              </button>
            )}
          </div>
          <div className="row tight">
            {dirty && <span className="small muted">저장하지 않은 변경이 있어요</span>}
            <button className="btn primary" disabled={!dirty || !valid || busy} onClick={() => void save()}>
              저장
            </button>
          </div>
        </div>
      )}

      {confirm && (
        <div className="confirm" role="alertdialog" aria-label="확인">
          <p>
            {confirm === 'reset' ? `${agent.name}의 이름·역할·지침·모습을 처음 상태로 되돌릴까요? 지금까지 고친 내용은 사라져요.` : `${agent.name}을(를) 삭제할까요? 지난 업무 기록에는 이름이 남지만 다시 불러올 수는 없어요.`}
          </p>
          <div className="row end">
            <button className="btn ghost" onClick={() => setConfirm(null)}>
              취소
            </button>
            <button className={`btn${confirm === 'delete' ? ' danger-solid' : ' primary'}`} onClick={() => void doConfirmed()}>
              {confirm === 'reset' ? '되돌리기' : '삭제'}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
