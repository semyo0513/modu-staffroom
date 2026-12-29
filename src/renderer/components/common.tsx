import { useEffect, useRef, type ReactNode } from 'react';
import type { AgentProfile, AgentStatus, StepStatus } from '@core/types';
import { renderMarkdown } from '../markdown';

export const AGENT_STATUS: Record<AgentStatus, string> = {
  idle: '대기',
  working: '작업 중',
  blocked: '막힘',
  awaiting_approval: '승인 대기',
  done: '완료',
};

export const STEP_STATUS: Record<StepStatus, string> = {
  todo: '접수',
  doing: '작성 중',
  review: '검수 중',
  awaiting_approval: '승인 대기',
  blocked: '막힘',
  failed: '실패',
  done: '완료',
};

export const ENGINE_NAME: Record<string, string> = {
  mock: '모의 엔진(데모)',
  'claude-cli': 'Claude Code',
  codex: 'Codex (ChatGPT)',
  gemini: 'Gemini API',
  ollama: 'Ollama(로컬)',
};

export const PERMISSION_TEXT: Record<string, string> = {
  L0: 'L0 읽기',
  L1: 'L1 작업 폴더 쓰기',
  L2: 'L2 외부 읽기(최초 1회 허용)',
  L3: 'L3 외부 쓰기(건별 승인)',
};

export const timeText = (ts: number): string => new Date(ts).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
export const dateTimeText = (ts: number): string =>
  new Date(ts).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

export function Modal(props: { title: string; onClose(): void; children: ReactNode; wide?: boolean; labelId?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') props.onClose();
    };
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
      prev?.focus?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const id = props.labelId ?? 'modal-title';
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <div className={`modal${props.wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1} ref={ref}>
        <header className="modal-head">
          <h2 id={id}>{props.title}</h2>
          <button className="icon-btn" onClick={props.onClose} aria-label="닫기">
            ✕
          </button>
        </header>
        <div className="modal-body">{props.children}</div>
      </div>
    </div>
  );
}

export function Md({ text }: { text: string }) {
  // renderMarkdown은 모든 텍스트를 이스케이프한 뒤 자체 태그만 삽입한다 (tests/markdown.test.ts)
  return <div className="md" dangerouslySetInnerHTML={{ __html: renderMarkdown(text) }} />;
}

export function Badge(props: { kind?: 'ok' | 'warn' | 'err' | 'info' | 'lock'; children: ReactNode; title?: string }) {
  return (
    <span className={`badge ${props.kind ?? ''}`} title={props.title}>
      {props.children}
    </span>
  );
}

const HAIR_PATH: Record<string, string> = {
  short: 'M8 22 Q8 6 24 6 Q40 6 40 22 Q36 14 24 14 Q12 14 8 22Z',
  bun: 'M8 22 Q8 7 24 7 Q40 7 40 22 Q36 14 24 14 Q12 14 8 22Z M24 2 a5 5 0 1 0 0.01 0Z',
  long: 'M7 40 L7 20 Q7 5 24 5 Q41 5 41 20 L41 40 L35 40 L35 20 Q32 13 24 13 Q16 13 13 20 L13 40Z',
  curly: 'M6 20 a6 6 0 0 1 8 -8 a7 7 0 0 1 20 0 a6 6 0 0 1 8 8 Q36 12 24 12 Q12 12 6 20Z',
  cap: 'M7 22 Q7 6 24 6 Q41 6 41 22 L41 20 L24 18 L7 20Z',
};

/** 작은 얼굴 아이콘(SVG) — 에이전트 목록·편집 미리보기용 */
export function Avatar({ agent, size = 36 }: { agent: Pick<AgentProfile, 'avatar'>; size?: number }) {
  const a = agent.avatar;
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" className="avatar-svg">
      <circle cx="24" cy="24" r="23" fill={a.top} opacity="0.22" />
      <rect x="10" y="36" width="28" height="12" rx="6" fill={a.top} />
      <circle cx="24" cy="24" r="12.5" fill={a.skin} />
      <path d={HAIR_PATH[a.hairStyle] ?? HAIR_PATH.short} fill={a.hairStyle === 'cap' ? '#3f8a63' : a.hair} />
      <circle cx="19.5" cy="24.5" r="1.7" fill="#2a2220" />
      <circle cx="28.5" cy="24.5" r="1.7" fill="#2a2220" />
      <path d="M21 29.5 Q24 32 27 29.5" stroke="#7a3b2e" strokeWidth="1.4" fill="none" strokeLinecap="round" />
      {a.glasses && (
        <g stroke="#2b2b2b" strokeWidth="1.2" fill="none">
          <circle cx="19.5" cy="24.5" r="4.4" />
          <circle cx="28.5" cy="24.5" r="4.4" />
          <path d="M23.9 24.5h0.2" />
        </g>
      )}
    </svg>
  );
}
