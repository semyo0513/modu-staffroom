import { useEffect, useMemo, useRef, useState } from 'react';
import { ALLERGENS, addDaysYmd, dateRangeArg, formatYmd, weekRange, weekdayOf, type NeisEvent, type NeisMeal, type NeisPage, type NeisTimetableDay } from '@core/neis';
import { errMsg } from '@core/util';
import { eventsToIcs } from '@core/ics';
import { actions, api, toast, useStore, type SchoolSub } from '../store';
import { Badge } from './common';

const SUBS: { id: SchoolSub; label: string }[] = [
  { id: 'meal', label: '급식' },
  { id: 'timetable', label: '시간표' },
  { id: 'schedule', label: '학사일정' },
];

const ymdOf = (d: Date): string => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
const dateOf = (ymd: string): Date => new Date(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8));
const monthRange = (base: Date): { from: string; to: string; label: string } => ({
  from: ymdOf(new Date(base.getFullYear(), base.getMonth(), 1)),
  to: ymdOf(new Date(base.getFullYear(), base.getMonth() + 1, 0)),
  label: `${base.getFullYear()}년 ${base.getMonth() + 1}월`,
});
const dayLabel = (ymd: string) => `${formatYmd(ymd)} (${weekdayOf(ymd)})`;

/** NEIS 키가 없을 때 안내 + 입력 (데스크톱에서만 저장 가능) */
function KeyHint({ onSaved }: { onSaved(): void }) {
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const canSave = !!api().setSecret;
  return (
    <div className="callout warn">
      <p>
        <strong>인증키 없이 조회 중이라 한 번에 최대 5건만 받아요.</strong> 급식·시간표가 일부만 보일 수 있어요.
      </p>
      {canSave ? (
        <div className="row nowrap">
          <input className="input grow" type="password" autoComplete="off" value={key} placeholder="NEIS 교육정보 개방포털 인증키" aria-label="NEIS 인증키" onChange={(e) => setKey(e.target.value)} />
          <button
            className="btn"
            disabled={!key.trim() || busy}
            onClick={() => {
              setBusy(true);
              void api()
                .setSecret?.('neisKey', key.trim())
                .then(() => {
                  setKey('');
                  toast('ok', '인증키를 저장했어요. 다시 조회해 주세요.');
                  onSaved();
                })
                .catch((e) => toast('err', errMsg(e)))
                .finally(() => setBusy(false));
            }}
          >
            저장
          </button>
        </div>
      ) : (
        <p className="small">인증키는 데스크톱 앱에서 입력할 수 있어요. (open.neis.go.kr 에서 무료로 발급)</p>
      )}
    </div>
  );
}

function MealView({ items, showAllergen }: { items: NeisMeal[]; showAllergen: boolean }) {
  const days = [...new Set(items.map((m) => m.ymd))];
  const today = ymdOf(new Date());
  if (items.length === 0) return <p className="muted empty-line">이 기간의 급식 정보가 없어요. (방학·휴일이거나 아직 등록되지 않았을 수 있어요)</p>;
  return (
    <div className="meal-grid">
      {days.map((d) => (
        <article key={d} className={`meal-card${d === today ? ' today' : ''}`}>
          <h3>
            {dayLabel(d)} {d === today && <Badge kind="ok">오늘</Badge>}
          </h3>
          {items
            .filter((m) => m.ymd === d)
            .map((m) => (
              <div key={m.type} className="meal">
                <div className="meal-type">
                  <strong>{m.type}</strong>
                  {m.calories && <span className="muted small nowrap">{m.calories}</span>}
                </div>
                <ul className="dishes">
                  {m.dishes.map((dish, i) => (
                    <li key={i}>
                      <span className="dish-name">{dish.name}</span>
                      {showAllergen && dish.allergens.length > 0 && (
                        <span className="allergen" title={dish.allergens.map((n) => ALLERGENS[n] ?? n).join(', ')}>
                          {dish.allergens.join('·')}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
                {showAllergen && m.dishes.some((x) => x.allergens.length > 0) && (
                  <p className="small muted allergen-legend">
                    알레르기:{' '}
                    {[...new Set(m.dishes.flatMap((x) => x.allergens))]
                      .sort((a, b) => a - b)
                      .map((n) => `${n} ${ALLERGENS[n] ?? ''}`)
                      .join(' · ')}
                  </p>
                )}
                {(m.origin.length > 0 || m.nutrition.length > 0) && (
                  <details className="small">
                    <summary>원산지·영양 정보</summary>
                    {m.nutrition.length > 0 && <p>{m.nutrition.join(' · ')}</p>}
                    {m.origin.length > 0 && <p className="muted">{m.origin.join(' · ')}</p>}
                  </details>
                )}
              </div>
            ))}
        </article>
      ))}
    </div>
  );
}

function TimetableView({ items, label }: { items: NeisTimetableDay[]; label: string }) {
  const today = ymdOf(new Date());
  const days = items.map((d) => d.ymd);
  const rows = Math.max(0, ...items.map((d) => Math.max(0, ...d.periods.map((p) => p.period))));
  if (items.length === 0 || rows === 0) return <p className="muted empty-line">이 주의 시간표가 아직 없어요. (학기 초이거나 NEIS에 등록되지 않았을 수 있어요)</p>;
  const cell = (d: NeisTimetableDay, n: number) => d.periods.find((p) => p.period === n)?.subject ?? '';
  return (
    <div className="tt-wrap">
      <table className="tt" aria-label={`${label} 시간표`}>
        <thead>
          <tr>
            <th scope="col">교시</th>
            {days.map((d) => (
              <th scope="col" key={d} className={d === today ? 'today' : ''}>
                {weekdayOf(d)}
                <small>{formatYmd(d)}</small>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: rows }, (_, i) => i + 1).map((n) => (
            <tr key={n}>
              <th scope="row">{n}</th>
              {items.map((d) => (
                <td key={d.ymd} className={d.ymd === today ? 'today' : ''}>
                  {cell(d, n) || <span className="muted">–</span>}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ScheduleView({ items }: { items: NeisEvent[] }) {
  if (items.length === 0) return <p className="muted empty-line">이 달의 학사일정이 없어요.</p>;
  return (
    <ul className="events">
      {items.map((e, i) => (
        <li key={`${e.ymd}-${i}`} className={e.dayType ? 'off' : ''}>
          <span className="ev-date nowrap">{dayLabel(e.ymd)}</span>
          <span className="ev-name">
            {e.name}
            {e.dayType && <Badge kind="warn">{e.dayType}</Badge>}
          </span>
          {e.content && <span className="ev-content muted small">{e.content}</span>}
        </li>
      ))}
    </ul>
  );
}

type Loaded = { sub: SchoolSub; page: NeisPage<NeisMeal> | NeisPage<NeisTimetableDay> | NeisPage<NeisEvent> };

/** 급식·학급 시간표·학사일정 — 우리 학교 카드에서 고른 NEIS 학교 기준 */
export function NeisPanel() {
  const sub = useStore((s) => s.schoolSub);
  const card = useStore((s) => s.snap?.schoolCard);
  const [base, setBase] = useState(() => new Date());
  const [data, setData] = useState<Loaded | null>(null);
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(false);
  const [showAllergen, setShowAllergen] = useState(true);
  const [reload, setReload] = useState(0);
  const req = useRef(0);

  const week = useMemo(() => weekRange(base), [base]);
  const month = useMemo(() => monthRange(base), [base]);
  const range = sub === 'schedule' ? month : week;
  const rangeLabel = sub === 'schedule' ? month.label : `${formatYmd(week.from)} ~ ${formatYmd(week.to)}`;
  const neis = card?.neis ?? null;
  const key = `${neis?.schoolCode ?? ''}|${card?.grade}|${card?.classNo}`;

  useEffect(() => {
    if (!neis) {
      setData(null);
      return;
    }
    const id = ++req.current;
    setLoading(true);
    setErr('');
    const a = api();
    const arg = dateRangeArg(range);
    const call = sub === 'meal' ? a.neisMeals(arg) : sub === 'timetable' ? a.neisTimetable(arg) : a.neisSchedule(arg);
    void Promise.resolve(call)
      .then((page) => id === req.current && setData({ sub, page } as Loaded))
      .catch((e) => id === req.current && (setData(null), setErr(errMsg(e))))
      .finally(() => id === req.current && setLoading(false));
  }, [sub, range.from, range.to, key, reload]); // eslint-disable-line react-hooks/exhaustive-deps

  const shift = (n: number) => {
    if (sub === 'schedule') setBase(new Date(base.getFullYear(), base.getMonth() + n, 1));
    else setBase(dateOf(addDaysYmd(week.from, n * 7)));
  };
  const page = data && data.sub === sub ? data.page : null;

  return (
    <section className="panel neis-panel" aria-labelledby="neis-h">
      <div className="neis-head">
        <h2 id="neis-h">📚 나이스 정보</h2>
        {page?.source === 'demo' && <Badge kind="warn">예시 데이터</Badge>}
        {page?.source === 'neis' && <Badge kind="ok">나이스 연동</Badge>}
      </div>

      {!neis ? (
        <div className="empty-state">
          <p>
            <strong>먼저 학교를 선택해 주세요.</strong>
          </p>
          <p className="muted small">‘우리 학교’에서 교육청을 고르고 학교를 검색하면 급식·시간표·학사일정을 바로 보여 드려요.</p>
        </div>
      ) : (
        <>
          <div className="subtabs" role="tablist" aria-label="나이스 정보 종류">
            {SUBS.map((s) => (
              <button key={s.id} role="tab" aria-selected={sub === s.id} className={`subtab${sub === s.id ? ' on' : ''}`} onClick={() => actions.openSchool(s.id)}>
                {s.label}
              </button>
            ))}
          </div>
          <div className="range-bar">
            <button className="icon-btn" aria-label={sub === 'schedule' ? '이전 달' : '이전 주'} onClick={() => shift(-1)}>
              ‹
            </button>
            <strong className="range-label" aria-live="polite">
              {rangeLabel}
            </strong>
            <button className="icon-btn" aria-label={sub === 'schedule' ? '다음 달' : '다음 주'} onClick={() => shift(1)}>
              ›
            </button>
            <button className="btn ghost small" onClick={() => setBase(new Date())}>
              {sub === 'schedule' ? '이번 달' : '이번 주'}
            </button>
            <span className="grow" />
            {sub === 'meal' && (
              <label className="check small">
                <input type="checkbox" checked={showAllergen} onChange={(e) => setShowAllergen(e.target.checked)} /> 알레르기 표시
              </label>
            )}
            <button className="btn ghost small" disabled={loading} onClick={() => setReload((n) => n + 1)}>
              새로고침
            </button>
          </div>
          {sub === 'timetable' && (
            <p className="small muted">
              {card?.grade}학년 {card?.classNo}반 <strong>학급 시간표</strong>예요. (교사 개인 시간표가 아니에요. 학급은 ‘우리 학교’에서 바꿀 수 있어요.)
            </p>
          )}

          {page?.limited && <KeyHint onSaved={() => setReload((n) => n + 1)} />}
          {page?.notice && page.source === 'demo' && <p className="small muted">{page.notice}</p>}
          {page?.notice && page.source === 'neis' && <p className="small muted">{page.notice}</p>}
          {err && (
            <p className="callout warn" role="alert">
              {err}
            </p>
          )}
          <div className={`neis-body${loading ? ' loading' : ''}`} aria-busy={loading}>
            {loading && !page && <p className="muted empty-line">불러오는 중…</p>}
            {page && sub === 'meal' && <MealView items={page.items as NeisMeal[]} showAllergen={showAllergen} />}
            {page && sub === 'timetable' && <TimetableView items={page.items as NeisTimetableDay[]} label={`${card?.grade}학년 ${card?.classNo}반`} />}
            {page && sub === 'schedule' && <ScheduleView items={page.items as NeisEvent[]} />}
            {page && sub === 'schedule' && page.items.length > 0 && (
              <button
                className="btn ghost small"
                title="구글·네이버·아웃룩 캘린더의 '가져오기'로 넣을 수 있어요. 같은 일정은 다시 가져와도 겹치지 않아요."
                onClick={() => {
                  const school = card?.schoolName || "학교";
                  const ics = eventsToIcs(
                    (page.items as NeisEvent[]).map((e) => ({ ymd: e.ymd, title: e.name, description: [e.dayType, e.content].filter(Boolean).join(' · ') })),
                    `${school} 학사일정`,
                  );
                  const url = URL.createObjectURL(new Blob([ics], { type: 'text/calendar;charset=utf-8' }));
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `${school} 학사일정 ${month.label}.ics`;
                  a.click();
                  setTimeout(() => URL.revokeObjectURL(url), 1000);
                }}
              >
                캘린더 파일(.ics)로 받기
              </button>
            )}
          </div>
          <p className="small muted">출처: 교육정보 개방포털(NEIS Open API). 급식·시간표·학사일정은 학교가 등록한 내용이고, 변경될 수 있어요.</p>
        </>
      )}
    </section>
  );
}
