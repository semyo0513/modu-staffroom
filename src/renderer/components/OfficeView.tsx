import { useEffect, useRef, useState } from 'react';
import { errMsg } from '@core/util';
import { OfficeScene } from '../office/scene';
import { actions, getState, sceneBus, useStore } from '../store';
import { MAX_ACTIVE_AGENTS } from '@core/types';
import { LevelBadge } from './AgentPanel';
import { AGENT_STATUS, Avatar } from './common';

export function OfficeView() {
  const theme = useStore((s) => s.theme);
  const agents = useStore((s) => s.snap?.agents);
  const runtime = useStore((s) => s.snap?.runtime);
  const hostRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<OfficeScene | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [ratio, setRatio] = useState('1040 / 680');

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let disposed = false;
    let scene: OfficeScene | null = null;
    let off: (() => void) | null = null;
    void (async () => {
      try {
        scene = await OfficeScene.create(host, {
          theme: getState().theme,
          reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
          still: new URLSearchParams(location.search).has('still'),
          onSelectAgent: (id) => actions.openAgent(id),
          onWorldResize: (w, h) => setRatio(`${w} / ${h}`),
        });
        if (disposed) {
          scene.destroy();
          return;
        }
        sceneRef.current = scene;
        const snap = getState().snap;
        if (snap) {
          scene.setAgents(snap.agents);
          for (const [id, rt] of Object.entries(snap.runtime)) scene.setRuntime(id, rt);
        }
        const s = scene;
        off = sceneBus.on((e) => {
          if (e.type === 'agents') s.setAgents(e.agents);
          else if (e.type === 'agent') s.setRuntime(e.agentId, e.runtime);
          else if (e.type === 'speech') s.speech(e.agentId, e.text, e.ttlMs);
          else if (e.type === 'message') s.envelope(e.message.from, e.message.to);
        });
      } catch (e) {
        setFailed(errMsg(e));
      }
    })();
    return () => {
      disposed = true;
      off?.();
      scene?.destroy();
      sceneRef.current = null;
    };
  }, []);

  useEffect(() => {
    sceneRef.current?.setTheme(theme);
  }, [theme]);

  return (
    <section className="office" aria-label="사무실">
      <div className="stage-frame">
        <div className="stage" ref={hostRef} style={{ aspectRatio: ratio }} />
        {failed && (
          <div className="stage-fallback" role="status">
            그래픽을 표시할 수 없어 명단으로 대신 보여드려요. (이 브라우저에서 WebGL을 쓸 수 없는 것 같아요.)
          </div>
        )}
        <div className="stage-tools" role="group" aria-label="화면 조절">
          <button className="icon-btn" aria-label="확대" onClick={() => sceneRef.current?.zoomBy(1.25)}>
            ＋
          </button>
          <button className="icon-btn" aria-label="축소" onClick={() => sceneRef.current?.zoomBy(1 / 1.25)}>
            －
          </button>
          <button className="icon-btn" aria-label="전체 보기" onClick={() => sceneRef.current?.fit()}>
            ⤢
          </button>
        </div>
      </div>
      <ul className="roster" aria-label="에이전트 명단">
        {agents?.map((a) => {
          const st = runtime?.[a.id]?.status ?? 'idle';
          return (
            <li key={a.id}>
              <button className={`roster-item st-${st}`} onClick={() => actions.openAgent(a.id)}>
                <Avatar agent={a} size={34} />
                <span className="roster-text">
                  <strong>{a.name}</strong>
                  <small>{a.role}</small>
                </span>
                <span className="roster-badges">
                  <span className={`status-pill st-${st}`}>{AGENT_STATUS[st]}</span>
                  <LevelBadge agentId={a.id} />
                </span>
              </button>
            </li>
          );
        })}
        {(agents?.length ?? 0) < MAX_ACTIVE_AGENTS && (
          <li>
            <button className="roster-item add" onClick={() => actions.setOverlay('newAgent')}>
              <span className="add-plus" aria-hidden="true">
                ＋
              </span>
              <span className="roster-text">
                <strong>새 에이전트</strong>
                <small>이름·역할·지침을 정해 만들어요</small>
              </span>
            </button>
          </li>
        )}
      </ul>
    </section>
  );
}
