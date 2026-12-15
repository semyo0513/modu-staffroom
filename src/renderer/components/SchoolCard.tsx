import { useEffect, useState } from 'react';
import { OFFICES, type NeisSchool } from '@core/neis';
import { EMPTY_SCHOOL_CARD, type SchoolCard } from '@core/types';
import { errMsg } from '@core/util';
import { actions, api, toast, useStore } from '../store';
import { Badge } from './common';

const TONES: { v: SchoolCard['tone']; t: string }[] = [
  { v: 'formal', t: '단정하게' },
  { v: 'friendly', t: '따뜻하게' },
  { v: 'concise', t: '간결하게' },
];

/** 학교 정보 카드 — 교육청을 고르고 학교를 검색하면 나이스 코드가 자동으로 채워진다. 에이전트에게는 학교명·담당·말투만 전달된다. */
export function SchoolCardPanel() {
  const saved = useStore((s) => s.snap?.schoolCard ?? EMPTY_SCHOOL_CARD);
  const snap = useStore((s) => s.snap);
  const [card, setCard] = useState<SchoolCard>(saved);
  const [office, setOffice] = useState(saved.neis?.officeCode ?? '');
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<NeisSchool[] | null>(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [searching, setSearching] = useState(false);

  useEffect(() => setCard(saved), [saved]);
  const dirty = JSON.stringify(card) !== JSON.stringify(saved);

  const persist = async (next: SchoolCard, okText: string) => {
    setBusy(true);
    try {
      const out = await api().setSchoolCard(next);
      if (snap) actions.replaceSnapshot({ ...snap, schoolCard: out });
      toast('ok', okText);
    } catch (e) {
      toast('err', errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const search = async () => {
    setSearching(true);
    setNotice('');
    try {
      const page = await api().neisSearchSchools({ ...(office ? { officeCode: office } : {}), name: query.trim() });
      setFound(page.items);
      setNotice(page.items.length === 0 ? '검색 결과가 없어요. 학교 이름을 줄여서 다시 찾아보세요. (예: 삼현)' : (page.notice ?? ''));
    } catch (e) {
      setFound(null);
      setNotice(errMsg(e));
    } finally {
      setSearching(false);
    }
  };

  const pick = (s: NeisSchool) => {
    const next: SchoolCard = {
      ...card,
      schoolName: s.schoolName,
      neis: { officeCode: s.officeCode, officeName: s.officeName, schoolCode: s.schoolCode, schoolName: s.schoolName, schoolKind: s.schoolKind },
    };
    setCard(next);
    setFound(null);
    setQuery('');
    void persist(next, `${s.schoolName}을(를) 선택했어요. 나이스 코드가 자동으로 입력됐어요.`);
  };

  return (
    <section className="panel" aria-labelledby="school-card-h">
      <h2 id="school-card-h">🏫 우리 학교</h2>

      {card.neis ? (
        <div className="school-picked">
          <div>
            <strong className="school-name">{card.neis.schoolName}</strong>
            <span className="muted small">
              {' '}
              · {card.neis.schoolKind} · {card.neis.officeName}
            </span>
          </div>
          <dl className="codes">
            <div>
              <dt>교육청 코드</dt>
              <dd>
                <code>{card.neis.officeCode}</code>
              </dd>
            </div>
            <div>
              <dt>학교 코드</dt>
              <dd>
                <code>{card.neis.schoolCode}</code>
              </dd>
            </div>
          </dl>
          <button className="btn ghost small" onClick={() => setCard({ ...card, neis: null })}>
            다른 학교 고르기
          </button>
        </div>
      ) : (
        <div className="school-search">
          <p className="muted small">교육청을 고르고 학교 이름을 검색하면 나이스 코드가 자동으로 들어가요.</p>
          <div className="row school-search-row">
            <label className="field office-pick">
              <span className="sr-only">교육청</span>
              <select className="input" value={office} onChange={(e) => setOffice(e.target.value)} aria-label="교육청 선택">
                <option value="">전체 교육청</option>
                {OFFICES.map((o) => (
                  <option key={o.code} value={o.code}>
                    {o.short} · {o.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field grow">
              <span className="sr-only">학교 이름</span>
              <input
                className="input"
                value={query}
                placeholder={snap?.mode === 'demo' && snap.platform === 'web' ? '학교 이름 (데모: 예시)' : '학교 이름 (예: 삼현여자중학교)'}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && query.trim().length >= 2 && void search()}
              />
            </label>
            <button className="btn primary" disabled={searching || query.trim().length < 2} onClick={() => void search()}>
              {searching ? '찾는 중…' : '검색'}
            </button>
          </div>
          {notice && (
            <p className="small muted" role="status">
              {notice}
            </p>
          )}
          {found && found.length > 0 && (
            <ul className="school-results" aria-label="검색 결과">
              {found.map((s) => (
                <li key={`${s.officeCode}-${s.schoolCode}`}>
                  <button className="school-hit" onClick={() => pick(s)}>
                    <strong>{s.schoolName}</strong>
                    <small>
                      {s.schoolKind} · {s.officeName}
                      {s.address ? ` · ${s.address}` : ''}
                    </small>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="stack">
        <label className="field">
          <span>내 담당 (선택)</span>
          <input className="input" maxLength={80} value={card.myRole} placeholder="예) 1학년 국어 · 교육연구부" onChange={(e) => setCard({ ...card, myRole: e.target.value })} />
        </label>
        <div className="field">
          <span>시간표를 볼 학급</span>
          <div className="row nowrap">
            <select className="input" aria-label="학년" value={card.grade} onChange={(e) => setCard({ ...card, grade: Number(e.target.value) })}>
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <option key={n} value={n}>
                  {n}학년
                </option>
              ))}
            </select>
            <input className="input" type="number" min={1} max={40} aria-label="반" value={card.classNo} onChange={(e) => setCard({ ...card, classNo: Math.max(1, Math.min(40, Math.floor(Number(e.target.value)) || 1)) })} />
            <span className="small muted nowrap">반</span>
          </div>
        </div>
      </div>
      <div className="field">
        <span>문서 말투</span>
        <div className="row" role="radiogroup" aria-label="문서 말투">
          {TONES.map((t) => (
            <button key={t.v} type="button" role="radio" aria-checked={card.tone === t.v} className={`chip${card.tone === t.v ? ' on' : ''}`} onClick={() => setCard({ ...card, tone: t.v })}>
              {t.t}
            </button>
          ))}
        </div>
      </div>
      <label className="field">
        <span>에이전트가 알아 두면 좋은 점 (선택)</span>
        <textarea className="input" rows={2} maxLength={500} value={card.notes} placeholder="예) 공문 끝에 ‘끝.’을 붙인다 / 학교 행사 이름은 ‘배움중심수업’으로 쓴다" onChange={(e) => setCard({ ...card, notes: e.target.value })} />
      </label>
      <div className="row end">
        {dirty && <Badge kind="warn">저장 전</Badge>}
        <button className="btn primary" disabled={!dirty || busy} onClick={() => void persist(card, '학교 정보를 저장했어요.')}>
          저장
        </button>
      </div>
      <p className="small muted">에이전트에게는 학교 이름·담당·말투·메모만 전달돼요. 나이스 코드와 학급 번호는 조회에만 쓰고 전달하지 않아요. 비밀번호·연락처는 저장되지 않아요.</p>
    </section>
  );
}
