import { useEffect, useRef, useState } from 'react';
import type { Avatar as AvatarT, EngineId } from '@core/types';
import { errMsg } from '@core/util';
import { api, actions, toast, useStore } from '../store';
import { AGENT_STATUS, Avatar, Badge, ENGINE_NAME, Md, Modal, PERMISSION_TEXT } from './common';

const SKINS = ['#f8dcc2', '#f1c9a5', '#e0ac85', '#c68b64', '#8d5a3c'];
const HAIRS = ['#1f1a17', '#2b2118', '#4a2f27', '#7a4a2a', '#b5762d', '#8a8a8a'];
const TOPS = ['#2f6f4f', '#c8553d', '#3d6fb0', '#8a5ab0', '#d49a2a', '#4a4a4a', '#2a8a8a', '#b04a7a'];
const STYLES: { v: AvatarT['hairStyle']; t: string }[] = [
  { v: 'short', t: '짧은 머리' },
  { v: 'bun', t: '묶음 머리' },
  { v: 'long', t: '긴 머리' },
  { v: 'curly', t: '곱슬' },
  { v: 'cap', t: '모자' },
];

function Swatches(props: { label: string; value: string; options: string[]; onPick(v: string): void }) {
  return (
    <div className="swatches" role="radiogroup" aria-label={props.label}>
      <span className="muted small">{props.label}</span>
      {props.options.map((c) => (
        <button key={c} type="button" role="radio" aria-checked={c === props.value} aria-label={c} className={`swatch${c === props.value ? ' on' : ''}`} style={{ background: c }} onClick={() => props.onPick(c)} />
      ))}
    </div>
  );
}

export function AgentPanel({ agentId }: { agentId: string }) {
  const agent = useStore((s) => s.snap?.agents.find((a) => a.id === agentId));
  const rt = useStore((s) => s.snap?.runtime[agentId]);
  const engines = useStore((s) => s.snap?.engines);
  const mode = useStore((s) => s.snap?.mode);
  const tasks = useStore((s) => s.snap?.tasks);
  const [name, setName] = useState(agent?.name ?? '');
  const [avatar, setAvatar] = useState<AvatarT | null>(agent?.avatar ?? null);
  const [chat, setChat] = useState<{ me: boolean; text: string }[]>([]);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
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
  const dirty = name.trim() !== agent.name || JSON.stringify(avatar) !== JSON.stringify(agent.avatar);

  const save = async () => {
    try {
      await api().updateAgent(agent.id, { name: name.trim(), avatar });
      toast('ok', '저장했어요.');
    } catch (e) {
      toast('err', errMsg(e));
    }
  };
  const setEngine = async (v: string) => {
    try {
      await api().updateAgent(agent.id, { engine: v === '' ? null : (v as EngineId) });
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
    <Modal title={`${agent.name} · ${agent.role}`} onClose={() => actions.openAgent(null)}>
      <div className="agent-head">
        <Avatar agent={{ avatar }} size={64} />
        <div>
          <Badge kind={status === 'blocked' ? 'err' : status === 'working' ? 'ok' : status === 'awaiting_approval' ? 'warn' : 'info'}>{AGENT_STATUS[status]}</Badge>
          {current && (
            <p className="small">
              <button className="link" onClick={() => actions.openTask(current.id)}>
                {current.title}
              </button>
            </p>
          )}
        </div>
      </div>

      <div className="grid-2">
        <label className="field">
          <span>이름 (12자 이내)</span>
          <input className="input" value={name} maxLength={12} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="field">
          <span>사용할 AI 엔진</span>
          <select className="input" value={agent.engine ?? ''} onChange={(e) => void setEngine(e.target.value)} disabled={mode === 'demo'}>
            <option value="">기본 엔진 따르기</option>
            {(['claude-cli', 'gemini', 'ollama', 'mock'] as const).map((id) => (
              <option key={id} value={id}>
                {ENGINE_NAME[id]}
                {engines && !engines[id]?.ok ? ' (연결 안 됨)' : ''}
              </option>
            ))}
          </select>
          {mode === 'demo' && <small className="muted">데모 모드에서는 모든 에이전트가 모의 엔진을 써요.</small>}
        </label>
      </div>

      <h3 className="small-h">모습 바꾸기</h3>
      <div className="avatar-edit">
        <label className="field inline">
          <span className="muted small">머리 모양</span>
          <select className="input" value={avatar.hairStyle} onChange={(e) => setAvatar({ ...avatar, hairStyle: e.target.value as AvatarT['hairStyle'] })}>
            {STYLES.map((s) => (
              <option key={s.v} value={s.v}>
                {s.t}
              </option>
            ))}
          </select>
        </label>
        <Swatches label="피부" value={avatar.skin} options={SKINS} onPick={(skin) => setAvatar({ ...avatar, skin })} />
        <Swatches label="머리색" value={avatar.hair} options={HAIRS} onPick={(hair) => setAvatar({ ...avatar, hair })} />
        <Swatches label="옷" value={avatar.top} options={TOPS} onPick={(top) => setAvatar({ ...avatar, top })} />
        <label className="check">
          <input type="checkbox" checked={avatar.glasses} onChange={(e) => setAvatar({ ...avatar, glasses: e.target.checked })} /> 안경
        </label>
      </div>
      <div className="row end">
        <button className="btn primary" disabled={!dirty || name.trim().length === 0} onClick={() => void save()}>
          저장
        </button>
      </div>

      <h3 className="small-h">하는 일과 권한</h3>
      <p className="small">{agent.skills.join(' · ')}</p>
      <ul className="perm-list">
        {agent.permissions.map((p) => (
          <li key={p}>{PERMISSION_TEXT[p]}</li>
        ))}
        <li className="muted">발송·상신·나이스 입력 같은 외부 쓰기는 이 에이전트가 직접 하지 못하고, 교사의 승인을 받은 뒤에만 실행돼요.</li>
      </ul>
      <p className="small muted">
        작업당 최대 {agent.budget.maxTokens.toLocaleString()}토큰 · {agent.budget.maxMinutes}분 (넘으면 자동으로 멈춰요)
      </p>

      <h3 className="small-h">{agent.name}에게 물어보기</h3>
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
        className="row"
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
    </Modal>
  );
}
