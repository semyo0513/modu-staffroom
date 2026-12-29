import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { departmentOf } from '@core/departments';
import { MAX_ACTIVE_AGENTS, type AgentProfile, type EngineId } from '@core/types';
import { errMsg } from '@core/util';
import { workloads, type AgentLoad } from '@core/workload';
import { deptColor } from '../office/layout';
import { OfficeScene, type AgentCard } from '../office/scene';
import { actions, getState, sceneBus, useStore } from '../store';
import { LevelBadge } from './AgentPanel';
import { AGENT_STATUS, Avatar } from './common';

const ENGINE_TAG: Record<EngineId, { label: string; color: number }> = {
  mock: { label: '모의', color: 0x6d6250 },
  'claude-cli': { label: 'Claude', color: 0xa8542f },
  codex: { label: 'Codex', color: 0x2f6f62 },
  gemini: { label: 'Gemini', color: 0x3b6fb6 },
  ollama: { label: 'Ollama', color: 0x44505c },
};

const NARROW = '(max-width: 720px)';
/** 휴대폰 너비에서는 그림 대신 부서별 목록만 보여 준다 */
function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => matchMedia(NARROW).matches);
  useEffect(() => {
    const m = matchMedia(NARROW);
    const on = () => setNarrow(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return narrow;
}

function LoadBadges({ load }: { load?: AgentLoad }) {
  if (!load) return null;
  return (
    <span className="load-badges">
      {load.doing > 0 && <i className="doing">진행 {load.doing}</i>}
      {load.waiting > 0 && <i className="waiting">대기 {load.waiting}</i>}
      {load.check > 0 && <i className="check">확인 {load.check}</i>}
    </span>
  );
}

function RosterItem({ agent, load }: { agent: AgentProfile; load?: AgentLoad }) {
  const st = useStore((s) => s.snap?.runtime[agent.id]?.status ?? 'idle');
  return (
    <li>
      <button className={`roster-item st-${st}`} onClick={() => actions.openAgent(agent.id)}>
        <Avatar agent={agent} size={34} />
        <span className="roster-text">
          <strong>{agent.name}</strong>
          <small title={load?.title || agent.role}>{load?.title || agent.role}</small>
        </span>
        <span className="roster-badges">
          {load ? <LoadBadges load={load} /> : <span className={`status-pill st-${st}`}>{AGENT_STATUS[st]}</span>}
          <LevelBadge agentId={agent.id} />
        </span>
      </button>
    </li>
  );
}

/** children(작성창)은 그림과 명단 사이에 놓인다 */
export function OfficeView({ children }: { children?: ReactNode }) {
  const theme = useStore((s) => s.theme);
  const agents = useStore((s) => s.snap?.agents);
  const departments = useStore((s) => s.snap?.departments);
  const tasks = useStore((s) => s.snap?.tasks);
  const demo = useStore((s) => s.snap?.mode !== 'live' || s.snap.settings.demoMode);
  const defaultEngine = useStore((s) => s.snap?.settings.defaultEngine);
  const hostRef = useRef<HTMLDivElement>(null);
  const [scene, setScene] = useState<OfficeScene | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [ratio, setRatio] = useState('1250 / 792');
  const [focus, setFocus] = useState<string | null>(null);
  const narrow = useNarrow();

  const loads = useMemo(() => workloads(tasks ?? []), [tasks]);
  const groups = useMemo(
    () => (departments ?? []).map((d) => ({ ...d, members: (agents ?? []).filter((a) => departmentOf(a, departments!) === d.id) })),
    [agents, departments],
  );
  const cards = useMemo(() => {
    const out: Record<string, AgentCard> = {};
    for (const a of agents ?? []) {
      const e = ENGINE_TAG[demo ? 'mock' : (a.engine ?? defaultEngine ?? 'mock')];
      out[a.id] = { load: loads[a.id], engine: e.label, engineColor: e.color };
    }
    return out;
  }, [agents, loads, demo, defaultEngine]);
  // 업무 이벤트는 자주 오지만 이름표에 보이는 내용이 바뀔 때만 다시 그린다
  const cardsKey = JSON.stringify(cards);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || narrow) return;
    let disposed = false;
    let made: OfficeScene | null = null;
    let off: (() => void) | null = null;
    void (async () => {
      try {
        const s = await OfficeScene.create(host, {
          theme: getState().theme,
          reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
          still: new URLSearchParams(location.search).has('still'),
          onSelectAgent: (id) => actions.openAgent(id),
          onSelectCheck: (id) => actions.openTask(workloads(getState().snap?.tasks ?? [])[id]?.checkTaskId ?? null),
          onWorldResize: (w, h) => setRatio(`${w} / ${h}`),
        });
        if (disposed) {
          s.destroy();
          return;
        }
        made = s;
        for (const [id, rt] of Object.entries(getState().snap?.runtime ?? {})) s.setRuntime(id, rt);
        off = sceneBus.on((e) => {
          if (e.type === 'agent') s.setRuntime(e.agentId, e.runtime);
          else if (e.type === 'speech') s.speech(e.agentId, e.text, e.ttlMs);
          else if (e.type === 'message') s.envelope(e.message.from, e.message.to);
        });
        setScene(s);
      } catch (e) {
        setFailed(errMsg(e));
      }
    })();
    return () => {
      disposed = true;
      off?.();
      made?.destroy();
      setScene(null);
    };
  }, [narrow]);

  useEffect(() => scene?.setTheme(theme), [scene, theme]);
  useEffect(() => {
    if (scene && agents && departments) scene.setOffice(agents, departments);
  }, [scene, agents, departments]);
  useEffect(() => {
    scene?.setCards(cards);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene, cardsKey]);

  const goto = (id: string | null) => {
    setFocus(id);
    if (id) scene?.focusDept(id);
    else scene?.fit();
  };
  const shown = focus ? groups.filter((g) => g.id === focus) : groups;

  return (
    <section className={`office${narrow ? ' narrow' : ''}`} aria-label="사무실">
      <div className="dept-bar" role="group" aria-label="부서 고르기">
        <button className={`chip${focus === null ? ' on' : ''}`} aria-pressed={focus === null} onClick={() => goto(null)}>
          전체
        </button>
        {groups.map((g) => {
          const check = g.members.reduce((n, a) => n + (loads[a.id]?.check ?? 0), 0);
          return (
            <button key={g.id} className={`chip${focus === g.id ? ' on' : ''}`} aria-pressed={focus === g.id} onClick={() => goto(g.id)}>
              {g.name}
              {check > 0 && (
                <span className="count-badge warn" title="확인할 일">
                  {check}
                </span>
              )}
            </button>
          );
        })}
        {!narrow && !failed && (
          <div className="stage-tools" role="group" aria-label="화면 조절">
            <button className="icon-btn" aria-label="확대" onClick={() => scene?.zoomBy(1.25)}>
              ＋
            </button>
            <button className="icon-btn" aria-label="축소" onClick={() => scene?.zoomBy(1 / 1.25)}>
              －
            </button>
            <button className="icon-btn" aria-label="전체 보기" onClick={() => goto(null)}>
              ⤢
            </button>
          </div>
        )}
      </div>
      {!narrow && (
        <div className="stage-frame">
          <div className="stage" ref={hostRef} style={{ aspectRatio: ratio }} />
          {failed && (
            <div className="stage-fallback" role="status">
              그래픽을 표시할 수 없어 명단으로 대신 보여드려요. (이 브라우저에서 WebGL을 쓸 수 없는 것 같아요.)
            </div>
          )}
        </div>
      )}
      <div className="office-composer">{children}</div>
      <div className="dept-groups">
        {shown.map((g) => (
          <section key={g.id} className="dept-group" aria-label={g.name}>
            <h3>
              <i style={{ background: `#${deptColor(groups.indexOf(g)).toString(16).padStart(6, '0')}` }} aria-hidden="true" />
              {g.name}
            </h3>
            {g.members.length ? (
              <ul className="roster">
                {g.members.map((a) => (
                  <RosterItem key={a.id} agent={a} load={loads[a.id]} />
                ))}
              </ul>
            ) : (
              <button className="dept-empty" disabled={(agents?.length ?? 0) >= MAX_ACTIVE_AGENTS} onClick={() => actions.setOverlay('newAgent', g.id)}>
                ＋ 직원 두기
              </button>
            )}
          </section>
        ))}
      </div>
      {(agents?.length ?? 0) < MAX_ACTIVE_AGENTS && (
        <button className="btn ghost new-agent-btn" onClick={() => actions.setOverlay('newAgent', focus)}>
          ＋ 새 에이전트 만들기
        </button>
      )}
    </section>
  );
}
