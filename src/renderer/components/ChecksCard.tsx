/** 준비 상태 점검 — Claude Code·작업 폴더·나이스·인증서 프로그램·한글·업데이트 (데스크톱) */
import { useEffect, useState } from 'react';
import type { CheckItem } from '@core/checks';
import { CLAUDE_INSTALL_CMD } from '@core/checks';
import { errMsg } from '@core/util';
import { actions, api, toast } from '../store';
import { Badge } from './common';

const KIND = { ok: 'ok', warn: 'warn', err: 'err' } as const;
const WORD = { ok: '준비됨', warn: '확인', err: '필요' } as const;

export function ChecksCard() {
  const [items, setItems] = useState<CheckItem[] | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      setItems((await api().runChecks?.()) ?? []);
    } catch (e) {
      toast('err', errMsg(e));
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    void run();
  }, []);
  if (!api().runChecks) return null;
  const act = (c: CheckItem) => {
    switch (c.action) {
      case 'claude-install':
        return (
          <>
            <button className="link small" onClick={() => void api().openGuide?.('claude-install')}>
              설치 안내 열기
            </button>
            <button className="link small" onClick={() => void navigator.clipboard.writeText(CLAUDE_INSTALL_CMD).then(() => toast('ok', '설치 명령을 복사했어요. PowerShell에 붙여 넣어 실행하세요.'))}>
              설치 명령 복사
            </button>
          </>
        );
      case 'claude-login':
        return <span className="small muted">아래 'Claude 계정' 카드에서 로그인하세요.</span>;
      case 'pick-folder':
        return (
          <button className="link small" onClick={() => void api().pickWorkspace?.()}>
            폴더 고르기
          </button>
        );
      case 'school':
        return (
          <button className="link small" onClick={() => actions.setView('school')}>
            학교 고르기
          </button>
        );
      case 'release':
        return (
          <button className="link small" onClick={() => void api().openGuide?.('release')}>
            내려받는 곳 열기
          </button>
        );
      default:
        return null;
    }
  };
  return (
    <section className="panel" aria-label="준비 상태 점검">
      <div className="row between">
        <h2>준비 상태 점검</h2>
        <button className="btn ghost small" disabled={busy} onClick={() => void run()}>
          {busy ? '점검 중…' : '다시 점검'}
        </button>
      </div>
      {!items ? (
        <p className="muted small">점검하는 중…</p>
      ) : (
        <ul className="checks">
          {items.map((c) => (
            <li key={c.id}>
              <Badge kind={KIND[c.state]}>{WORD[c.state]}</Badge> <strong>{c.label}</strong>
              {!c.required && <span className="muted small"> (선택)</span>}
              <div className="small muted">{c.detail}</div>
              <div className="row">{act(c)}</div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
