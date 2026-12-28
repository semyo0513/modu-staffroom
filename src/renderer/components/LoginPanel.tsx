import { useCallback, useEffect, useState } from 'react';
import { REGIONS, TARGET_LABEL, regionByOffice, type LoginStatus, type RegionCode } from '@core/site-login';
import type { LoginTarget } from '@core/types';
import { errMsg } from '@core/util';
import { api, toast, useStore } from '../store';
import { Badge } from './common';

const TARGETS: { id: LoginTarget; desc: string }[] = [
  { id: 'portal', desc: '교육청 업무포털' },
  { id: 'edufine', desc: 'K-에듀파인 (결재·공람)' },
  { id: 'neis', desc: '나이스 (학생부·성적)' },
  { id: 'gyodetong', desc: '교육행정데이터통합관리' },
];

const STATE_TEXT = { running: '진행 중', manual: '직접 이어서', done: '로그인됨', failed: '실패' } as const;
const STATE_KIND = { running: 'info', manual: 'warn', done: 'ok', failed: 'err' } as const;

/**
 * 업무 사이트 자동 로그인 — 인증서(KCaseAgent) 로그인까지만 해 준다. (복무·출결 입력은 '도구' 탭에서 따로)
 * Windows 데스크톱 앱에서만 동작하고, 웹 데모와 다른 운영체제에서는 이유를 보여 준다.
 */
export function LoginPanel() {
  const card = useStore((s) => s.snap?.schoolCard);
  const progress = useStore((s) => s.login);
  const [st, setSt] = useState<LoginStatus | null>(null);
  const [region, setRegion] = useState<RegionCode>('gne');
  const [cert, setCert] = useState('');
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [launching, setLaunching] = useState<LoginTarget | null>(null);

  const refresh = useCallback(async () => {
    try {
      const s = await api().getLoginStatus();
      setSt(s);
      if (s.config) {
        setRegion(s.config.region);
        setCert(s.config.certName);
      }
      return s;
    } catch (e) {
      toast('err', errMsg(e));
      return null;
    }
  }, []);

  useEffect(() => {
    void refresh().then((s) => {
      // 처음이면 학교 카드에서 고른 교육청으로 지역을 맞춘다
      if (s && !s.config && card?.neis) {
        const r = regionByOffice(card.neis.officeCode);
        if (r) setRegion(r);
      }
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // 로그인 진행이 끝날 때마다 상태(암호 의심·실행 중)를 다시 읽는다
  const lastAt = Math.max(0, ...Object.values(progress).map((p) => p?.at ?? 0));
  useEffect(() => {
    if (lastAt > 0) void refresh();
  }, [lastAt, refresh]);

  if (!st) return null;
  const on = st.available;
  const saved = st.config !== null && st.config.region === region && st.config.certName === cert.trim();

  const save = async () => {
    setBusy(true);
    try {
      const s = await api().saveLoginConfig({ region, certName: cert.trim() });
      if (pw) {
        await api().setSecret?.('certPassword', pw);
        setPw('');
      }
      setSt(await api().getLoginStatus().catch(() => s));
      toast('ok', pw ? '설정과 암호를 안전하게 저장했어요.' : '설정을 저장했어요.');
    } catch (e) {
      toast('err', errMsg(e));
    } finally {
      setBusy(false);
    }
  };
  const clearPw = async () => {
    try {
      await api().setSecret?.('certPassword', '');
      await refresh();
      toast('ok', '저장된 암호를 지웠어요.');
    } catch (e) {
      toast('err', errMsg(e));
    }
  };
  const launch = async (t: LoginTarget) => {
    setLaunching(t);
    try {
      await api().launchSite(t);
    } catch (e) {
      toast('err', errMsg(e));
    } finally {
      setLaunching(null);
      void refresh();
    }
  };

  return (
    <section className="panel" aria-labelledby="login-h">
      <h2 id="login-h">🔐 업무 시스템 바로가기</h2>
      {!on && (
        <p className="callout" role="note">
          {st.reason || '이 환경에서는 자동 로그인을 쓸 수 없어요.'}
        </p>
      )}

      <div className="login-grid" role="group" aria-label="업무 사이트 열기">
        {TARGETS.map((t) => {
          const p = progress[t.id];
          const running = launching === t.id || st.busy === t.id;
          return (
            <div key={t.id} className="login-card">
              <div className="login-card-head">
                <strong>{TARGET_LABEL[t.id]}</strong>
                {p && <Badge kind={STATE_KIND[p.state]}>{STATE_TEXT[p.state]}</Badge>}
              </div>
              <small className="muted">{t.desc}</small>
              <button className="btn primary" disabled={!on || !st.config || !!st.busy || launching !== null} onClick={() => void launch(t.id)}>
                {running ? '여는 중…' : `${TARGET_LABEL[t.id]} 열기`}
              </button>
              {p && (
                <small className={`login-msg ${p.state}`} role="status">
                  {p.message}
                </small>
              )}
            </div>
          );
        })}
      </div>

      {on && st.agent && (
        <p className="small">
          인증서 프로그램(KCaseAgent):{' '}
          {st.agent.running ? <Badge kind="ok">실행 중</Badge> : st.agent.installed ? <Badge kind="warn">설치됨 · 실행 안 됨</Badge> : <Badge kind="err">설치 안 됨</Badge>}
          {!st.agent.running && <span className="muted"> — {st.agent.installed ? '프로그램을 실행한 뒤 다시 눌러 주세요.' : '나이스 로그인 화면의 안내에 따라 공식 설치 파일로 설치해 주세요. 이 앱이 대신 내려받지는 않아요.'}</span>}
        </p>
      )}
      {on && st.passwordSuspect && <p className="callout warn">지난 로그인에서 인증서 암호가 맞지 않았어요. 인증서가 잠기지 않도록 <strong>암호를 다시 저장할 때까지</strong> 자동 입력을 쉬고, 창만 열어 드려요.</p>}

      <details className="setup" open={on && !st.config}>
        <summary>⚙ 로그인 설정 {st.config ? (st.hasPassword ? '· 암호 저장됨' : '· 암호 없음(직접 입력)') : '· 처음 한 번만'}</summary>
        <div className="setup-body">
          <div className="grid-2">
            <label className="field">
              <span>지역(교육청)</span>
              <select className="input" value={region} disabled={!on} onChange={(e) => setRegion(e.target.value as RegionCode)}>
                {REGIONS.map((r) => (
                  <option key={r.code} value={r.code}>
                    {r.name} ({r.code})
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>인증서 이름</span>
              <input className="input" list="cert-names" value={cert} maxLength={30} disabled={!on} placeholder="예) 홍길동" autoComplete="off" onChange={(e) => setCert(e.target.value)} />
              <datalist id="cert-names">
                {st.certNames.map((n) => (
                  <option key={n} value={n} />
                ))}
              </datalist>
              {on && st.certNames.length > 0 && <small className="muted">이 컴퓨터에서 찾은 인증서: {st.certNames.join(', ')}</small>}
            </label>
          </div>
          <label className="field">
            <span>인증서 암호 {st.hasPassword && <Badge kind="ok">저장됨</Badge>}</span>
            <div className="row nowrap">
              <input className="input grow" type="password" autoComplete="new-password" value={pw} disabled={!on} placeholder={st.hasPassword ? '바꾸려면 새 암호 입력' : '비워 두면 로그인할 때 직접 입력'} onChange={(e) => setPw(e.target.value)} />
              {st.hasPassword && (
                <button className="btn ghost small" disabled={!on} onClick={() => void clearPw()}>
                  지우기
                </button>
              )}
            </div>
            <small className="muted">이 컴퓨터의 운영체제 보안 저장소로 암호화해 보관해요. 화면·기록·AI에게는 전달되지 않아요.</small>
          </label>
          <div className="row end">
            <button className="btn primary" disabled={!on || busy || !cert.trim() || (saved && !pw)} onClick={() => void save()}>
              {busy ? '저장 중…' : '저장'}
            </button>
          </div>
        </div>
      </details>

      <details className="rules">
        <summary>🛡 안전하게 쓰는 법</summary>
        <ul className="plain small">
          <li>여기서는 <strong>로그인까지만</strong> 도와요. 결재·공람·성적 입력은 열린 창에서 직접 하세요. 복무 상신과 학생 출결은 ‘도구’ 탭에서 선생님이 단추를 누를 때만 입력해요. 에이전트(AI)는 이 창을 조작하지 못해요.</li>
          <li>암호가 틀렸다는 알림이 뜨면 <strong>한 번에 멈추고 다시 시도하지 않아요</strong>. (인증서 잠김 방지)</li>
          <li>다른 곳에서 이미 접속 중이면 끊어도 되는지 <strong>먼저 물어봐요</strong>.</li>
          <li>로그인 창은 앱 화면과 분리돼 있고, 허용된 교육청·정부 사이트 주소만 열어요. 파일 내려받기는 막아요.</li>
          <li>학교·교육청의 보안 지침에서 자동 로그인을 제한한다면 따라 주세요. 교데통은 업무포털 → ‘교육행정데이터통합관리’ 메뉴를 거쳐 열려요.</li>
        </ul>
      </details>
    </section>
  );
}
