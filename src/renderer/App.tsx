import { Suspense, lazy, useEffect, useMemo } from 'react';
import { AgentPanel } from './components/AgentPanel';
import { ApprovalList } from './components/Approvals';
import { Board } from './components/Board';
import { Briefing } from './components/Briefing';
import { CommandPalette } from './components/CommandPalette';
import { Composer } from './components/Composer';
import { LogView } from './components/LogView';
import { NewAgentModal } from './components/NewAgent';
import { OfficeView } from './components/OfficeView';
import { OpsView } from './components/OpsView';
import { RecipeGallery } from './components/Recipes';
import { SchoolPanel } from './components/SchoolPanel';
import { SettingsView } from './components/SettingsView';
import { TaskPanel } from './components/TaskPanel';
import { TodayPanel } from './components/Today';
import { UsageGauge, UsageModal } from './components/Usage';
import { actions, getState, useStore, type View } from './store';
import logo from './assets/logo.png';

// 도구 화면은 처음 눌렀을 때 불러온다 — 앱 시작을 늦추지 않는다
const ToolsView = lazy(() => import('./tools/ToolsView'));

const TABS: { id: View; label: string }[] = [
  { id: 'office', label: '사무실' },
  { id: 'board', label: '업무 보드' },
  { id: 'ops', label: '운영' },
  { id: 'school', label: '학교' },
  { id: 'tools', label: '도구' },
  { id: 'log', label: '기록' },
  { id: 'settings', label: '설정' },
];

const COPYRIGHT = 'ⓒ 2026. 창순기획 Co. All rights reserved.';

export function App() {
  const ready = useStore((s) => s.ready);
  const error = useStore((s) => s.error);
  const snap = useStore((s) => s.snap);
  const view = useStore((s) => s.view);
  const agentId = useStore((s) => s.agentId);
  const taskId = useStore((s) => s.taskId);
  const theme = useStore((s) => s.theme);
  const toasts = useStore((s) => s.toasts);
  const overlay = useStore((s) => s.overlay);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#14201a' : '#f4efe4');
  }, [theme]);

  // Ctrl/Cmd+K — 빠른 명령창
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        actions.setOverlay(getState().overlay === 'palette' ? null : 'palette');
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const pending = useMemo(() => (snap?.approvals ?? []).filter((a) => a.status === 'pending').length, [snap?.approvals]);
  const open = useMemo(() => (snap?.tasks ?? []).filter((t) => t.status !== 'done' && t.status !== 'failed').length, [snap?.tasks]);

  if (!ready) return <div className="boot" role="status">교무실 문을 여는 중…</div>;
  if (error || !snap) {
    return (
      <div className="boot err" role="alert">
        시작하지 못했어요. {error}
      </div>
    );
  }

  return (
    <div className="app">
      <header className="top">
        <div className="brand">
          <img className="brand-badge" src={logo} alt="" width={46} height={46} />
          <div>
            <h1>모두의 교무실</h1>
            <p>학교 업무 에이전트 · 창순기획</p>
          </div>
        </div>
        <nav aria-label="화면 선택" className="tabs">
          {TABS.map((t) => (
            <button key={t.id} className={`tab${view === t.id ? ' on' : ''}`} aria-current={view === t.id ? 'page' : undefined} onClick={() => actions.setView(t.id)}>
              {t.label}
              {t.id === 'board' && open > 0 && <span className="count-badge">{open}</span>}
            </button>
          ))}
        </nav>
        <div className="top-right">
          <UsageGauge />
          <button className="icon-btn" aria-label="빠른 명령 (Ctrl+K)" title="빠른 명령 (Ctrl+K)" onClick={() => actions.setOverlay('palette')}>
            ⌕
          </button>
          {pending > 0 && (
            <button className="btn warn small" onClick={() => actions.setView('office')} aria-label={`승인 대기 ${pending}건`}>
              ✋ 승인 {pending}
            </button>
          )}
          <button className="icon-btn" aria-label={theme === 'dark' ? '라이트 모드로 바꾸기' : '다크 모드로 바꾸기'} onClick={() => actions.setTheme(theme === 'dark' ? 'light' : 'dark')}>
            {theme === 'dark' ? '☀' : '☾'}
          </button>
        </div>
      </header>

      {snap.mode === 'demo' && (
        <div className="demo-banner" role="note">
          <strong>데모 모드</strong> — 실제 AI와 연결되어 있지 않아요. 결과는 형식을 보여 주는 모의 응답이고, 아무것도 외부로 전송되지 않아요.
          {snap.platform === 'web' && (
            <>
              {' '}
              <a href="https://github.com/semyo0513/modu-staffroom/releases" target="_blank" rel="noopener noreferrer">
                데스크톱 앱 받기
              </a>
            </>
          )}
        </div>
      )}

      <main className="view" key={view}>
        {view === 'office' && (
          <div className="office-grid">
            <div className="col-main">
              <OfficeView>
                <Composer />
              </OfficeView>
            </div>
            <aside className="col-side">
              <ApprovalList />
              <TodayPanel />
              <Briefing />
            </aside>
          </div>
        )}
        {view === 'board' && <Board />}
        {view === 'ops' && <OpsView />}
        {view === 'school' && <SchoolPanel />}
        {view === 'tools' && (
          <Suspense fallback={<p className="muted" role="status">도구를 여는 중…</p>}>
            <ToolsView />
          </Suspense>
        )}
        {view === 'log' && <LogView />}
        {view === 'settings' && <SettingsView />}
      </main>

      <footer className="foot">
        <span>{COPYRIGHT}</span>
        <span className="muted">모든 결과물은 초안이며 최종 확인은 교사가 합니다.</span>
      </footer>

      {agentId && <AgentPanel agentId={agentId} key={agentId} />}
      {taskId && <TaskPanel taskId={taskId} key={taskId} />}
      {overlay === 'usage' && <UsageModal />}
      {overlay === 'recipes' && <RecipeGallery key={getState().overlayArg ?? 'all'} />}
      {overlay === 'newAgent' && <NewAgentModal />}
      {overlay === 'palette' && <CommandPalette />}

      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            {t.text}
          </div>
        ))}
      </div>
    </div>
  );
}
