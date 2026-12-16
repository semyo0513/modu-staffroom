/**
 * Claude 계정 연결 카드 (데스크톱) — Claude Code 공식 로그인 절차를 쓴다.
 * [Claude 계정으로 로그인]을 누르면 기본 브라우저에 claude.ai 로그인 화면이 열리고, 로그인이 끝나면 자동으로 연결된다.
 * 앱은 Claude 암호·토큰을 보지 않는다. claude.ai 채팅 화면을 자동으로 조작하지도 않는다(이용약관 위반이라 계정이 막힐 수 있다).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ClaudeAccount } from '@core/api';
import { errMsg } from '@core/util';
import { api, actions, getState, toast, useStore } from '../store';
import { Badge } from './common';

const INSTALL_CMD = 'irm https://claude.ai/install.ps1 | iex';
const PLAN: Record<string, string> = { pro: 'Pro', max: 'Max', team: 'Team', enterprise: 'Enterprise', free: 'Free' };

export function ClaudeAccountCard() {
  const snap = useStore((s) => s.snap);
  const [acc, setAcc] = useState<ClaudeAccount | null>(null);
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState('');
  const wasLoggedIn = useRef<boolean | null>(null);
  const a = api();

  const apply = useCallback(
    async (next: ClaudeAccount) => {
      setAcc(next);
      if (wasLoggedIn.current === false && next.loggedIn) {
        toast('ok', 'Claude 계정이 연결됐어요.');
        try {
          const engines = await api().refreshEngines();
          const s = getState().snap;
          if (s) actions.replaceSnapshot({ ...s, engines });
        } catch {
          /* 엔진 표는 [다시 확인]으로 새로 고칠 수 있다 */
        }
      }
      wasLoggedIn.current = next.loggedIn;
    },
    [],
  );

  const run = async (fn: () => Promise<ClaudeAccount> | undefined) => {
    setBusy(true);
    try {
      const r = await fn();
      if (r) await apply(r);
    } catch (e) {
      toast('err', errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    void run(() => a.getClaudeAccount?.());
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // 브라우저 로그인을 기다리는 동안 2초마다 상태를 확인한다
  const pending = !!acc?.login.pending;
  useEffect(() => {
    if (!pending) return;
    const t = setInterval(() => {
      void a.getClaudeAccount?.().then(apply, () => undefined);
    }, 2000);
    return () => clearInterval(t);
  }, [pending, apply]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!a.getClaudeAccount || !snap) return null;

  return (
    <section className="panel">
      <h2>Claude 계정 연결</h2>
      {!acc ? (
        <p className="muted">연결 상태를 확인하는 중…</p>
      ) : !acc.installed ? (
        <>
          <p>
            <Badge kind="err">Claude Code 없음</Badge> Claude 계정으로 일하려면 이 컴퓨터에 <strong>Claude Code</strong>가 있어야 해요.
          </p>
          <p className="muted">PowerShell을 열고 아래 명령을 붙여 넣어 설치한 뒤 [다시 확인]을 눌러 주세요.</p>
          <div className="row">
            <code className="grow">{INSTALL_CMD}</code>
            <button className="btn ghost" onClick={() => void navigator.clipboard.writeText(INSTALL_CMD).then(() => toast('ok', '명령을 복사했어요.'))}>
              복사
            </button>
          </div>
          <button className="btn" disabled={busy} onClick={() => void run(() => a.getClaudeAccount?.())}>
            다시 확인
          </button>
        </>
      ) : acc.loggedIn ? (
        <>
          <p>
            <Badge kind="ok">연결됨</Badge> {acc.method === 'claude.ai' ? 'Claude 구독 계정' : acc.method === 'console' ? 'Anthropic Console(API 결제)' : 'Claude 계정'}
            {acc.plan && ` · ${PLAN[acc.plan] ?? acc.plan}`}
          </p>
          <small className="muted">업무는 Claude Code를 통해 이 계정으로 처리돼요. 사용량은 계정의 구독 한도에서 차감돼요.</small>
          <div className="row">
            <button className="btn ghost" disabled={busy} onClick={() => void run(() => a.getClaudeAccount?.())}>
              다시 확인
            </button>
            <button className="btn ghost" disabled={busy} onClick={() => void run(() => a.startClaudeLogin?.())}>
              다른 계정으로 로그인
            </button>
          </div>
        </>
      ) : acc.login.pending ? (
        <>
          <p>
            <Badge kind="warn">로그인 기다리는 중</Badge> 브라우저에 열린 <strong>claude.ai</strong> 화면에서 로그인하고 [승인]을 눌러 주세요. 끝나면 자동으로 연결돼요.
          </p>
          {acc.login.url && (
            <button className="btn ghost" onClick={() => void a.openClaudeLoginPage?.().catch((e) => toast('err', errMsg(e)))}>
              브라우저가 안 열렸으면: 로그인 화면 열기
            </button>
          )}
          <label className="field">
            <span>브라우저에 "코드를 붙여 넣으세요"라는 화면이 나오면, 그 코드를 여기에 붙여 넣어 주세요.</span>
            <div className="row">
              <input className="input grow" autoComplete="off" spellCheck={false} value={code} placeholder="로그인 코드" onChange={(e) => setCode(e.target.value)} />
              <button
                className="btn"
                disabled={busy || code.trim().length < 8}
                onClick={() =>
                  void run(async () => {
                    const r = await a.sendClaudeLoginCode!(code.trim());
                    setCode('');
                    return r;
                  })
                }
              >
                보내기
              </button>
            </div>
          </label>
          <button className="btn ghost" disabled={busy} onClick={() => void run(() => a.cancelClaudeLogin?.())}>
            로그인 취소
          </button>
        </>
      ) : (
        <>
          <p>
            <Badge kind="err">연결 안 됨</Badge> Claude Pro·Max 구독 계정으로 로그인하면 API 키 없이 바로 쓸 수 있어요.
          </p>
          {acc.login.error && <p className="muted">{acc.login.error}</p>}
          <button className="btn" disabled={busy} onClick={() => void run(() => a.startClaudeLogin?.())}>
            Claude 계정으로 로그인
          </button>
          <small className="muted"> 브라우저에서 claude.ai 로그인 화면이 열려요. 이 앱은 Claude 암호를 보거나 저장하지 않아요.</small>
        </>
      )}
    </section>
  );
}
