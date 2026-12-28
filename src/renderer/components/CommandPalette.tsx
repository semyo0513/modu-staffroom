import { useEffect, useMemo, useRef, useState } from 'react';
import { RECIPES } from '@core/recipes';
import { actions, getState, useStore, type View } from '../store';

interface Cmd {
  id: string;
  group: string;
  label: string;
  hint?: string;
  keywords?: string;
  run(): void;
}

const NAV: { view: View; label: string; kw: string }[] = [
  { view: 'office', label: '사무실', kw: 'office 홈 작성 요청' },
  { view: 'board', label: '업무 보드', kw: 'board 칸반 진행' },
  { view: 'ops', label: '운영 관제', kw: 'ops 현황 통계 대기 동시' },
  { view: 'school', label: '학교 (급식·시간표·로그인)', kw: 'school 나이스 neis 학교' },
  { view: 'tools', label: '도구 (복무·출결·복붙·PDF)', kw: 'tools 도구' },
  { view: 'log', label: '기록', kw: 'log 로그 활동' },
  { view: 'settings', label: '설정', kw: 'settings 엔진 연결' },
];

/** Ctrl/Cmd+K 빠른 명령창 — 화면 이동·에이전트·최근 업무·레시피를 글자로 찾는다. */
export function CommandPalette() {
  const snap = useStore((s) => s.snap);
  const theme = useStore((s) => s.theme);
  const [q, setQ] = useState('');
  const [idx, setIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    inputRef.current?.focus();
    return () => prev?.focus?.();
  }, []);

  const all = useMemo<Cmd[]>(() => {
    const out: Cmd[] = [];
    for (const n of NAV) out.push({ id: `nav-${n.view}`, group: '이동', label: n.label, keywords: n.kw, run: () => actions.setView(n.view) });
    out.push(
      { id: 'meal', group: '학교', label: '학교 급식 보기', keywords: '급식 식단 점심 meal', run: () => actions.openSchool('meal') },
      { id: 'tt', group: '학교', label: '학급 시간표 보기', keywords: '시간표 timetable', run: () => actions.openSchool('timetable') },
      { id: 'sch', group: '학교', label: '학사일정 보기', keywords: '학사일정 일정 schedule 방학 시험', run: () => actions.openSchool('schedule') },
      { id: 'tool-leave', group: '도구', label: '복무 상신', keywords: '복무 조퇴 외출 연가 병가 지각 근무상황 나이스', run: () => actions.openTool('leave') },
      { id: 'tool-attend', group: '도구', label: '학생 출결 입력', keywords: '출결 결석 지각 조퇴 결과 나이스', run: () => actions.openTool('attend') },
      { id: 'tool-paste', group: '도구', label: '모두의 복붙', keywords: '복사 붙여넣기 탭 엑셀 tab', run: () => actions.openTool('paste') },
      { id: 'tool-pdf', group: '도구', label: 'PDF 도구', keywords: 'pdf 합치기 나누기 줄이기 압축 이미지 변환', run: () => actions.openTool('pdf') },
      { id: 'new-agent', group: '동작', label: '새 에이전트 만들기', keywords: '에이전트 추가 생성', run: () => actions.setOverlay('newAgent') },
      { id: 'usage', group: '동작', label: '토큰 사용량 보기', keywords: '토큰 사용량 한도 usage', run: () => actions.setOverlay('usage') },
      { id: 'recipes', group: '동작', label: '작업 가이드 열기', keywords: '가이드 상황 레시피 템플릿 빈칸', run: () => actions.setOverlay('recipes') },
      { id: 'theme', group: '동작', label: theme === 'dark' ? '라이트 모드로 바꾸기' : '다크 모드로 바꾸기', keywords: '테마 다크 라이트 화면', run: () => { actions.setTheme(theme === 'dark' ? 'light' : 'dark'); actions.setOverlay(null); } },
    );
    for (const a of snap?.agents ?? []) out.push({ id: `ag-${a.id}`, group: '에이전트', label: `${a.name} · ${a.role}`, hint: '열기', keywords: a.skills.join(' '), run: () => { actions.setOverlay(null); actions.openAgent(a.id); } });
    for (const r of RECIPES) out.push({ id: `rc-${r.id}`, group: '레시피', label: r.title, hint: r.situation, keywords: r.template, run: () => actions.setOverlay('recipes', r.id) });
    for (const t of [...(snap?.tasks ?? [])].reverse().slice(0, 8)) out.push({ id: `tk-${t.id}`, group: '최근 업무', label: t.title, keywords: t.type, run: () => { actions.setOverlay(null); actions.openTask(t.id); } });
    return out;
  }, [snap?.agents, snap?.tasks, theme]);

  const shown = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return all.filter((c) => c.group !== '레시피' && c.group !== '학교').slice(0, 30);
    return all.filter((c) => words.every((w) => `${c.label} ${c.keywords ?? ''} ${c.group}`.toLowerCase().includes(w))).slice(0, 30);
  }, [all, q]);

  useEffect(() => setIdx(0), [q]);
  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [idx]);

  const run = (c: Cmd | undefined) => {
    if (!c) return;
    c.run();
    // run이 다른 창을 열지 않았다면 명령창만 닫는다
    if (actionsOpenedNothing()) actions.setOverlay(null);
  };

  return (
    <div className="scrim top" onMouseDown={(e) => e.target === e.currentTarget && actions.setOverlay(null)}>
      <div
        className="palette"
        role="dialog"
        aria-modal="true"
        aria-label="빠른 명령"
        onKeyDown={(e) => {
          if (e.key === 'Escape') actions.setOverlay(null);
          else if (e.key === 'ArrowDown') {
            e.preventDefault();
            setIdx((i) => Math.min(shown.length - 1, i + 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setIdx((i) => Math.max(0, i - 1));
          } else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault();
            run(shown[idx]);
          }
        }}
      >
        <input ref={inputRef} className="palette-input" role="combobox" aria-expanded="true" aria-controls="palette-list" aria-activedescendant={shown[idx] ? `cmd-${shown[idx]!.id}` : undefined} placeholder="무엇을 할까요? (예: 급식, 소담, 사용량, 채점)" value={q} onChange={(e) => setQ(e.target.value)} />
        <ul id="palette-list" role="listbox" className="palette-list" ref={listRef}>
          {shown.length === 0 && <li className="palette-empty">맞는 명령이 없어요.</li>}
          {shown.map((c, i) => (
            <li key={c.id} id={`cmd-${c.id}`} role="option" aria-selected={i === idx} className={i === idx ? 'on' : ''} onMouseMove={() => setIdx(i)} onClick={() => run(c)}>
              <span className="palette-group">{c.group}</span>
              <span className="palette-label">{c.label}</span>
              {c.hint && <span className="palette-hint">{c.hint}</span>}
            </li>
          ))}
        </ul>
        <div className="palette-foot">↑↓ 이동 · Enter 실행 · Esc 닫기</div>
      </div>
    </div>
  );
}

/** 명령을 실행한 뒤에도 명령창이 그대로 떠 있다면(=다른 창이 열리지 않았다면) 닫는다 */
const actionsOpenedNothing = (): boolean => getState().overlay === 'palette';
