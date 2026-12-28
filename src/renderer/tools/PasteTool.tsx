import { useEffect, useMemo, useState } from 'react';
import { DEFAULT_TAB_PASTE, HOTKEYS, TabPasteConfigSchema, parseCells, pasteSteps, toTabbedText, type TabPasteConfig, type TabPasteHotkey } from '@core/tab-paste';
import { errMsg } from '@core/util';
import { Badge } from '../components/common';
import { api, toast, useStore } from '../store';

const KEY = 'modu-staffroom-tabpaste';
function saved(): TabPasteConfig {
  try {
    const r = TabPasteConfigSchema.safeParse(JSON.parse(localStorage.getItem(KEY) ?? 'null'));
    if (r.success) return r.data;
  } catch {
    /* 처음 쓰는 경우 */
  }
  return DEFAULT_TAB_PASTE;
}
const STATE = { off: ['info', '꺼짐'], starting: ['info', '준비 중'], ready: ['ok', '켜짐'], running: ['warn', '넣는 중'], done: ['ok', '다 넣음'], stopped: ['warn', '멈춤'], error: ['err', '확인 필요'] } as const;

/** 모두의 복붙 — 복사한 자료를 칸마다 넣고 정한 횟수만큼 Tab */
export default function PasteTool() {
  const st = useStore((s) => s.tabPaste);
  const [c, setC] = useState<TabPasteConfig>(saved);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const desktop = !!api().tabPasteOn;

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(c));
    } catch {
      /* 저장하지 못해도 쓰는 데는 문제없다 */
    }
  }, [c]);

  const put = (p: Partial<TabPasteConfig>) => {
    setC((o) => ({ ...o, ...p }));
    if (st.on) void api().tabPasteOff?.(); // 바꾼 설정은 다시 켤 때 적용
  };
  const steps = useMemo(() => pasteSteps(parseCells(text), c), [text, c]);
  const toggle = async () => {
    setBusy(true);
    try {
      if (st.on) await api().tabPasteOff?.();
      else await api().tabPasteOn?.(c);
    } catch (e) {
      toast('err', errMsg(e));
    } finally {
      setBusy(false);
    }
  };
  const copyTabbed = async () => {
    try {
      await navigator.clipboard.writeText(toTabbedText(parseCells(text), c));
      toast('ok', '탭을 넣은 글을 복사했어요. 원하는 곳에 붙여 넣으세요.');
    } catch {
      toast('err', '복사하지 못했어요. 창을 한 번 누른 뒤 다시 해 주세요.');
    }
  };
  const [kind, label] = STATE[st.state];

  return (
    <div className="tool-grid">
      <section className="panel" aria-labelledby="paste-h">
        <h2 id="paste-h">
          📋 모두의 복붙 <Badge kind={kind}>{label}</Badge>
        </h2>
        <p>
          엑셀에서 여러 칸을 복사해 두면, <strong>값 하나 넣고 → Tab {c.tabs}번 → 다음 값</strong> 순서로 자동으로 채워요. 나이스처럼 한 칸씩만 붙여 넣을 수 있는 화면에서 쓰세요.
        </p>
        <div className="grid-2">
          <label className="field">
            <span>칸 사이 Tab 횟수</span>
            <div className="row nowrap">
              <button className="icon-btn" style={{ flex: 'none' }} aria-label="Tab 횟수 줄이기" disabled={c.tabs <= 1} onClick={() => put({ tabs: c.tabs - 1 })}>
                −
              </button>
              <input className="input" type="number" min={1} max={30} value={c.tabs} onChange={(e) => put({ tabs: Math.min(30, Math.max(1, Math.round(Number(e.target.value)) || 1)) })} />
              <button className="icon-btn" style={{ flex: 'none' }} aria-label="Tab 횟수 늘리기" disabled={c.tabs >= 30} onClick={() => put({ tabs: c.tabs + 1 })}>
                ＋
              </button>
            </div>
          </label>
          <label className="field">
            <span>시작 단축키</span>
            <select className="input" value={c.hotkey} onChange={(e) => put({ hotkey: e.target.value as TabPasteHotkey })}>
              {HOTKEYS.map((h) => (
                <option key={h}>{h}</option>
              ))}
            </select>
          </label>
        </div>
        <details>
          <summary className="small">자세한 설정</summary>
          <div className="grid-2" style={{ marginTop: 8 }}>
            <label className="field">
              <span>표의 한 줄이 끝나면</span>
              <select className="input" value={c.rowEnd} onChange={(e) => put({ rowEnd: e.target.value as TabPasteConfig['rowEnd'] })}>
                <option value="same">Tab {c.tabs}번 (칸 사이와 같게)</option>
                <option value="tabs">Tab 횟수를 따로 정하기</option>
                <option value="enter">Enter 누르기</option>
              </select>
            </label>
            {c.rowEnd === 'tabs' && (
              <label className="field">
                <span>줄 끝 Tab 횟수</span>
                <input className="input" type="number" min={1} max={30} value={c.rowTabs} onChange={(e) => put({ rowTabs: Math.min(30, Math.max(1, Math.round(Number(e.target.value)) || 1)) })} />
              </label>
            )}
            <label className="field">
              <span>넣는 방법</span>
              <select className="input" value={c.mode} onChange={(e) => put({ mode: e.target.value as TabPasteConfig['mode'] })}>
                <option value="paste">붙여넣기 (빠름)</option>
                <option value="type">한 글자씩 입력 (붙여넣기가 막힌 칸)</option>
              </select>
            </label>
            <label className="field">
              <span>빠르기</span>
              <select className="input" value={c.gap} onChange={(e) => put({ gap: Number(e.target.value) })}>
                <option value={60}>빠르게</option>
                <option value={120}>보통</option>
                <option value={300}>천천히 (값이 빠질 때)</option>
              </select>
            </label>
          </div>
        </details>
        {desktop ? (
          <>
            <div className="row">
              <button className={`btn${st.on ? '' : ' primary'}`} disabled={busy} onClick={() => void toggle()}>
                {busy && !st.on ? '켜는 중…' : st.on ? '끄기' : '켜기'}
              </button>
              <span className="grow" role="status">
                {st.message || '켜 둔 동안에만 단축키가 동작해요.'}
              </span>
            </div>
            {st.state === 'running' && (
              <div className="meter" aria-hidden="true">
                <i style={{ width: `${(st.done / Math.max(1, st.total)) * 100}%` }} />
              </div>
            )}
            <ol className="plain small">
              <li>[켜기]를 눌러요.</li>
              <li>엑셀에서 넣을 자료를 복사해요 (Ctrl+C).</li>
              <li>나이스 등에서 첫 칸을 눌러 커서를 두고 <strong>{c.hotkey}</strong>을(를) 눌러요.</li>
              <li>멈추려면 Esc. 다른 창으로 옮겨 가도 바로 멈춰요.</li>
            </ol>
          </>
        ) : (
          <p className="callout">단축키로 다른 프로그램에 자동으로 넣는 기능은 Windows용 데스크톱 앱에서 쓸 수 있어요. 여기서는 오른쪽의 ‘탭 넣은 글로 바꾸기’를 써 보세요.</p>
        )}
      </section>

      <section className="panel" aria-labelledby="paste-try">
        <h2 id="paste-try">미리보기 · 탭 넣은 글로 바꾸기</h2>
        <textarea className="input" rows={5} aria-label="미리볼 자료" placeholder="복사한 자료를 여기에 붙여 넣으면 넣는 순서를 보여 줘요." value={text} maxLength={200_000} onChange={(e) => setText(e.target.value)} />
        {steps.length > 0 && (
          <>
            <p className="small muted">
              모두 {steps.length}칸{steps.length > 60 ? ' (앞의 60칸만 보여요)' : ''}
            </p>
            <div className="cells">
              {steps.slice(0, 60).map((s, i) => (
                <span key={i} style={{ display: 'contents' }}>
                  <span className="c">{s.text || '(빈 칸)'}</span>
                  {(s.tabs > 0 || s.enter) && <span className="k">{s.enter ? '⏎' : s.tabs > 1 ? `⇥×${s.tabs}` : '⇥'}</span>}
                </span>
              ))}
            </div>
          </>
        )}
        <div className="row end">
          <button className="btn" disabled={!steps.length} onClick={() => void copyTabbed()}>
            탭 넣은 글로 복사
          </button>
        </div>
        <ul className="plain small">
          <li>빈 칸은 아무것도 넣지 않고 Tab만 눌러요.</li>
          <li>자료는 단축키를 누른 순간에만 읽고, 저장하거나 AI에 보내지 않아요. 끝나면 원래 복사한 내용으로 되돌려요.</li>
          <li>관리자 권한으로 실행한 프로그램에는 Windows가 입력을 막아요.</li>
          <li>처음에는 두세 칸만 복사해 Tab 횟수가 맞는지 확인하세요. <strong>저장 단추는 직접</strong> 눌러 주세요.</li>
        </ul>
      </section>
    </div>
  );
}
