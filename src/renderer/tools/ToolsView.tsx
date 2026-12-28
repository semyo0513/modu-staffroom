import { Suspense, lazy } from 'react';
import { actions, useStore, type ToolId } from '../store';

// 고른 도구만 불러온다
const LeaveTool = lazy(() => import('./LeaveTool'));
const AttendTool = lazy(() => import('./AttendTool'));
const PasteTool = lazy(() => import('./PasteTool'));
const PdfTool = lazy(() => import('./PdfTool'));

const TOOLS: { id: ToolId; icon: string; label: string; desc: string }[] = [
  { id: 'leave', icon: '🗓️', label: '복무 상신', desc: '조퇴·외출·연가를 나이스에 신청' },
  { id: 'attend', icon: '✅', label: '학생 출결', desc: '우리 반 일일출결을 나이스에 입력' },
  { id: 'paste', icon: '📋', label: '모두의 복붙', desc: '복사한 자료를 Tab으로 칸마다 넣기' },
  { id: 'pdf', icon: '📄', label: 'PDF 도구', desc: '합치기·나누기·줄이기·그림 변환' },
];

/** 도구 탭 — AI를 쓰지 않는 업무 도구 모음 */
export default function ToolsView() {
  const tool = useStore((s) => s.tool);
  return (
    <div>
      <nav className="tool-nav" aria-label="도구 고르기">
        {TOOLS.map((t) => (
          <button key={t.id} className={`tool-tile${tool === t.id ? ' on' : ''}`} aria-current={tool === t.id ? 'page' : undefined} onClick={() => actions.openTool(t.id)}>
            <span className="ico" aria-hidden="true">
              {t.icon}
            </span>
            <strong>{t.label}</strong>
            <small>{t.desc}</small>
          </button>
        ))}
      </nav>
      <Suspense fallback={<p className="muted" role="status">여는 중…</p>}>
        {tool === 'leave' && <LeaveTool />}
        {tool === 'attend' && <AttendTool />}
        {tool === 'paste' && <PasteTool />}
        {tool === 'pdf' && <PdfTool />}
      </Suspense>
    </div>
  );
}
