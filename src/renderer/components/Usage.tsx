import { useState } from 'react';
import type { SubscriptionLimits, UsageSummary } from '@core/types';
import { errMsg } from '@core/util';
import { agentName, actions, api, toast, useStore } from '../store';
import { Modal } from './common';

const compact = new Intl.NumberFormat('ko-KR', { notation: 'compact', maximumFractionDigits: 1 });
const full = new Intl.NumberFormat('ko-KR');
export const fmtTokens = (n: number): string => (n >= 10_000 ? compact.format(n) : full.format(n));

const LEVEL_TEXT: Record<UsageSummary['level'], string> = {
  none: '한도 없음',
  ok: '여유 있어요',
  warn: '곧 한도예요',
  over: '한도에 도달했어요',
};

/** 사용률 막대 — 색만으로 구분하지 않도록 단계 글자도 함께 보여 준다 */
export function Gauge({ usage, size = 'md' }: { usage: UsageSummary; size?: 'sm' | 'md' }) {
  const pct = usage.budget > 0 ? Math.min(100, Math.round(usage.ratio * 100)) : 0;
  return (
    <div className={`gauge ${size} lv-${usage.level}`} role="meter" aria-valuemin={0} aria-valuemax={usage.budget || undefined} aria-valuenow={usage.total} aria-label={`오늘 토큰 사용량 ${full.format(usage.total)}${usage.budget ? ` / ${full.format(usage.budget)}` : ''}`}>
      <div className="gauge-fill" style={{ width: usage.budget > 0 ? `${Math.max(pct, usage.total > 0 ? 3 : 0)}%` : usage.total > 0 ? '100%' : '0%' }} />
      {usage.budget > 0 && <span className="gauge-mark" style={{ left: '70%' }} aria-hidden="true" />}
    </div>
  );
}

const subLevel = (u: number) => (u >= 0.9 ? 'over' : u >= 0.7 ? 'warn' : 'ok');
const pctText = (u: number) => `${Math.round(u * 100)}%`;

function resetText(ms: number, now: number): string {
  if (!ms) return '';
  const diff = ms - now;
  if (diff <= 0) return '초기화됨';
  const h = Math.floor(diff / 3_600_000);
  const m = Math.round((diff % 3_600_000) / 60_000);
  if (h >= 24) return `${new Date(ms).toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric', weekday: 'short' })} ${new Date(ms).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })} 초기화`;
  return h > 0 ? `${h}시간 ${m}분 뒤 초기화` : `${m}분 뒤 초기화`;
}

/** Claude 구독의 실제 사용률 (Claude Code가 실행할 때마다 알려 주는 값) */
export function SubscriptionLimitsView({ limits }: { limits: SubscriptionLimits }) {
  const now = Date.now();
  const rows: [string, SubscriptionLimits['fiveHour']][] = [
    ['5시간 한도', limits.fiveHour],
    ['주간 한도', limits.sevenDay],
  ];
  const ago = Math.max(0, Math.round((now - limits.at) / 60_000));
  return (
    <div className="sub-limits">
      {rows.map(([label, w]) =>
        w ? (
          <div key={label} className="sub-row">
            <span>{label}</span>
            <span className="sub-track" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(w.utilization * 100)} aria-label={`${label} ${pctText(w.utilization)} 사용`}>
              <span className={`sub-fill lv-${subLevel(w.utilization)}`} style={{ width: `${Math.min(100, Math.max(2, w.utilization * 100))}%` }} />
            </span>
            <span>
              <strong>{pctText(w.utilization)}</strong> <span className="muted small">{resetText(w.resetsAt, now)}</span>
            </span>
          </div>
        ) : null,
      )}
      {limits.status === 'rejected' && <p className="callout warn">구독 한도에 닿았어요. 초기화될 때까지 Claude Code 작업이 거절될 수 있어요.</p>}
      <p className="small muted">Claude Code가 마지막으로 알려 준 실제 사용률이에요 ({ago < 1 ? '방금' : `${ago}분 전`} 기준). claude.ai 채팅과 함께 쓰는 한도예요.</p>
    </div>
  );
}

/** 머리글 오른쪽의 작은 게이지 버튼 */
export function UsageGauge() {
  const usage = useStore((s) => s.snap?.usage);
  const five = useStore((s) => s.snap?.limits?.fiveHour ?? null);
  if (!usage) return null;
  const pct = usage.budget > 0 ? Math.round(usage.ratio * 100) : null;
  return (
    <button className={`usage-btn lv-${usage.level}`} onClick={() => actions.setOverlay('usage')} aria-label={`오늘 토큰 사용량 ${fmtTokens(usage.total)}${pct !== null ? `, 한도의 ${pct}%` : ', 한도 없음'}. 자세히 보기`} title="오늘 사용한 토큰 — 눌러서 자세히 보기">
      <span className="usage-label">토큰</span>
      <Gauge usage={usage} size="sm" />
      <span className="usage-num">{pct !== null ? `${pct}%` : fmtTokens(usage.total)}</span>
      {usage.level === 'over' && <span aria-hidden="true">⚠</span>}
      {five && (
        <span className={`usage-sub lv-${subLevel(five.utilization)}`} title="Claude 구독 5시간 한도 사용률">
          구독 {pctText(five.utilization)}
        </span>
      )}
    </button>
  );
}

const PRESETS: { label: string; value: number }[] = [
  { label: '10만', value: 100_000 },
  { label: '30만', value: 300_000 },
  { label: '100만', value: 1_000_000 },
  { label: '무제한', value: 0 },
];

export function UsageModal() {
  const snap = useStore((s) => s.snap);
  const [custom, setCustom] = useState('');
  if (!snap) return null;
  const u = snap.usage;
  const max = Math.max(1, ...u.week.map((d) => d.total), u.budget);
  const byAgent = [...u.byAgent].filter((x) => x.total > 0).sort((a, b) => b.total - a.total);
  const top = Math.max(1, ...byAgent.map((x) => x.total));

  const setBudget = async (value: number) => {
    try {
      await api().updateSettings({ dailyTokenBudget: value });
      toast('ok', value > 0 ? `하루 한도를 ${full.format(value)}토큰으로 바꿨어요.` : '하루 한도를 없앴어요.');
    } catch (e) {
      toast('err', errMsg(e));
    }
  };
  const applyCustom = () => {
    const n = Math.floor(Number(custom.replace(/[,\s]/g, '')));
    if (!Number.isFinite(n) || n < 0) return toast('err', '숫자만 입력해 주세요.');
    void setBudget(n).then(() => setCustom(''));
  };

  return (
    <Modal title="오늘의 토큰 사용량" onClose={() => actions.setOverlay(null)}>
      <div className="usage-hero">
        <div>
          <strong className="usage-big">{full.format(u.total)}</strong>
          <span className="muted"> 토큰{u.budget > 0 ? ` / ${full.format(u.budget)}` : ''}</span>
        </div>
        <span className={`level-pill lv-${u.level}`}>{LEVEL_TEXT[u.level]}</span>
      </div>
      <Gauge usage={u} />
      <p className="small muted usage-split">
        입력 {full.format(u.input)} · 출력 {full.format(u.output)} · {u.date} 기준
      </p>
      {u.level === 'over' && <p className="callout warn">오늘 한도를 모두 썼어요. 새 작업은 한도를 올리기 전까지 시작하지 않아요. 진행 중이던 작업은 마무리해요.</p>}
      {u.estimated && <p className="callout">데모(모의 엔진)의 값은 글자 수로 어림한 <strong>추정치</strong>예요. 실제 AI를 연결하면 엔진이 알려 주는 값을 써요.</p>}

      <h3 className="small-h">Claude 구독 사용률</h3>
      {snap.limits ? <SubscriptionLimitsView limits={snap.limits} /> : <p className="small muted">Claude Code로 작업을 한 번 실행하면 구독의 실제 사용률(5시간·주간)이 여기에 보여요.</p>}

      <h3 className="small-h">하루 한도 (이 앱)</h3>
      <div className="row" role="group" aria-label="하루 한도 선택">
        {PRESETS.map((p) => (
          <button key={p.label} className={`chip${u.budget === p.value ? ' on' : ''}`} onClick={() => void setBudget(p.value)}>
            {p.label}
          </button>
        ))}
        <input className="input narrow" inputMode="numeric" placeholder="직접 입력" aria-label="하루 한도 직접 입력(토큰)" value={custom} onChange={(e) => setCustom(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && applyCustom()} />
        <button className="btn small" disabled={!custom.trim()} onClick={applyCustom}>
          적용
        </button>
      </div>
      <p className="small muted">이 앱이 직접 센 값이에요(입력에는 캐시에 새로 쓴 토큰 포함, 캐시 읽기는 제외). 구독의 실제 한도는 위 사용률을 보세요. 70%가 넘으면 주황색, 한도에 닿으면 빨간색으로 알려 줘요.</p>

      <h3 className="small-h">에이전트별</h3>
      {byAgent.length === 0 ? (
        <p className="muted small">오늘은 아직 사용한 토큰이 없어요.</p>
      ) : (
        <ul className="bars">
          {byAgent.map((x) => (
            <li key={x.agentId}>
              <span className="bar-name">{agentName(snap, x.agentId)}</span>
              <span className="bar-track">
                <span className="bar-fill" style={{ width: `${Math.max(3, (x.total / top) * 100)}%` }} />
              </span>
              <span className="bar-num">{fmtTokens(x.total)}</span>
            </li>
          ))}
        </ul>
      )}

      <h3 className="small-h">최근 7일</h3>
      <div className="week" role="img" aria-label={`최근 7일 사용량: ${u.week.map((d) => `${d.date.slice(5)} ${full.format(d.total)}`).join(', ')}`}>
        {u.week.map((d) => (
          <div key={d.date} className="week-col">
            <span className="week-num">{d.total > 0 ? fmtTokens(d.total) : ''}</span>
            <span className="week-bar">
              <span style={{ height: `${d.total > 0 ? Math.max(4, (d.total / max) * 100) : 0}%` }} />
            </span>
            <span className="week-day">{d.date.slice(5).replace('-', '/')}</span>
          </div>
        ))}
      </div>
    </Modal>
  );
}
