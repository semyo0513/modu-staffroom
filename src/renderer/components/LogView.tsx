import { useMemo, useState } from 'react';
import { useStore } from '../store';
import { Md, timeText } from './common';

type Filter = 'all' | 'warn' | 'pii' | 'messages';

export function LogView() {
  const log = useStore((s) => s.snap?.log);
  const messages = useStore((s) => s.snap?.messages);
  const agents = useStore((s) => s.snap?.agents);
  const [filter, setFilter] = useState<Filter>('all');
  const name = (id: string) => agents?.find((a) => a.id === id)?.name ?? id;
  const rows = useMemo(() => {
    const l = [...(log ?? [])].reverse();
    if (filter === 'warn') return l.filter((e) => e.level !== 'info');
    if (filter === 'pii') return l.filter((e) => e.piiAccess);
    return l;
  }, [log, filter]);

  return (
    <section className="panel" aria-label="활동 기록">
      <h2>활동 기록</h2>
      <p className="small muted">누가 언제 무엇을 했는지 남아요. 학생 개인정보 값 자체는 기록하지 않고, 다뤘는지 여부(🔒)만 표시해요.</p>
      <div className="out-tabs" role="tablist">
        {([['all', '전체'], ['warn', '주의·오류'], ['pii', '🔒 학생 정보'], ['messages', '에이전트 메시지']] as const).map(([k, t]) => (
          <button key={k} role="tab" aria-selected={filter === k} className={`chip${filter === k ? ' on' : ''}`} onClick={() => setFilter(k)}>
            {t}
          </button>
        ))}
      </div>
      {filter === 'messages' ? (
        <ul className="log-list">
          {[...(messages ?? [])].reverse().map((m) => (
            <li key={m.id}>
              <time>{timeText(m.ts)}</time>
              <strong>
                {name(m.from)} → {name(m.to)}
              </strong>
              <Md text={m.body} />
            </li>
          ))}
          {(messages ?? []).length === 0 && <li className="muted">아직 메시지가 없어요.</li>}
        </ul>
      ) : (
        <ul className="log-list">
          {rows.map((e) => (
            <li key={e.id} className={`lv-${e.level}`}>
              <time>{timeText(e.ts)}</time>
              <strong>{e.actor}</strong>
              <span className="ev">{e.event}</span>
              {e.piiAccess && <span title="학생 정보를 다룬 작업">🔒</span>}
              <span className="detail">{e.detail}</span>
            </li>
          ))}
          {rows.length === 0 && <li className="muted">기록이 없어요.</li>}
        </ul>
      )}
    </section>
  );
}
