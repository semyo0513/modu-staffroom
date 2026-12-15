/**
 * 화면 상태 저장소 — 이벤트를 받아 스냅샷을 갱신하고 React에 알린다. (외부 라이브러리 없음)
 */
import { useSyncExternalStore } from 'react';
import type { StaffroomApi } from '@core/api';
import type { DemoScenario } from '@core/scenarios';
import type { LoginProgress, LoginTarget, Snapshot, StaffroomEvent } from '@core/types';
import { Emitter, errMsg } from '@core/util';

export type View = 'office' | 'board' | 'school' | 'log' | 'settings';
/** 위에 겹쳐 뜨는 화면 (한 번에 하나) */
export type SchoolSub = 'meal' | 'timetable' | 'schedule';
export type Overlay = null | 'usage' | 'palette' | 'recipes' | 'newAgent';
export type Theme = 'light' | 'dark';
export interface Toast {
  id: number;
  kind: 'ok' | 'warn' | 'err';
  text: string;
}

export interface UiState {
  ready: boolean;
  error: string | null;
  snap: Snapshot | null;
  view: View;
  agentId: string | null;
  taskId: string | null;
  theme: Theme;
  toasts: Toast[];
  scenarios: DemoScenario[];
  overlay: Overlay;
  /** 오버레이에 넘기는 값 (예: 열 레시피 id) */
  overlayArg: string | null;
  /** 학교 탭에서 보고 있는 정보 */
  schoolSub: SchoolSub;
  /** 업무 사이트 자동 로그인 진행 상황 (사이트별 마지막 메시지) */
  login: Partial<Record<LoginTarget, LoginProgress>>;
  /** 레시피·명령창에서 작성창으로 넘기는 초안. nonce가 바뀔 때마다 작성창이 받아 간다 */
  draft: { text: string; agentId: string | null; nonce: number };
}

const THEME_KEY = 'modu-staffroom-theme';

function initialTheme(): Theme {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    /* 저장소를 쓸 수 없는 환경 */
  }
  return typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

/** 이벤트 원본 — 사무실 장면(Pixi)이 직접 구독한다 */
export const sceneBus = new Emitter<StaffroomEvent>();

let state: UiState = {
  ready: false,
  error: null,
  snap: null,
  view: 'office',
  agentId: null,
  taskId: null,
  theme: initialTheme(),
  toasts: [],
  scenarios: [],
  overlay: null,
  overlayArg: null,
  schoolSub: 'meal',
  login: {},
  draft: { text: '', agentId: null, nonce: 0 },
};
const listeners = new Set<() => void>();
let toastSeq = 1;
let apiRef: StaffroomApi | null = null;

function set(patch: Partial<UiState>): void {
  state = { ...state, ...patch };
  for (const l of listeners) l();
}

export const getState = (): UiState => state;
export function useStore<T>(sel: (s: UiState) => T): T {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => sel(state),
  );
}
export const api = (): StaffroomApi => {
  if (!apiRef) throw new Error('API가 초기화되지 않았습니다.');
  return apiRef;
};

const upsert = <T extends { id: string }>(list: T[], item: T, max = 10_000): T[] => {
  const i = list.findIndex((x) => x.id === item.id);
  const next = i >= 0 ? list.map((x, k) => (k === i ? item : x)) : [...list, item];
  return next.length > max ? next.slice(-max) : next;
};

function reduce(snap: Snapshot, e: StaffroomEvent): Snapshot {
  switch (e.type) {
    case 'agent':
      return { ...snap, runtime: { ...snap.runtime, [e.agentId]: e.runtime } };
    case 'agents':
      return { ...snap, agents: e.agents, retired: e.retired };
    case 'usage':
      return { ...snap, usage: e.usage };
    case 'task':
      return { ...snap, tasks: upsert(snap.tasks, e.task) };
    case 'approval':
      return { ...snap, approvals: upsert(snap.approvals, e.approval) };
    case 'message':
      return { ...snap, messages: upsert(snap.messages, e.message, 200) };
    case 'log':
      return { ...snap, log: upsert(snap.log, e.entry, 500) };
    case 'settings':
      return { ...snap, settings: e.settings };
    default:
      return snap;
  }
}

export function toast(kind: Toast['kind'], text: string): void {
  const id = toastSeq++;
  set({ toasts: [...state.toasts, { id, kind, text }].slice(-4) });
  setTimeout(() => set({ toasts: state.toasts.filter((t) => t.id !== id) }), kind === 'err' ? 7000 : 3800);
}

export async function init(a: StaffroomApi): Promise<void> {
  apiRef = a;
  try {
    a.onEvent((e) => {
      if (e.type === 'login') set({ login: { ...state.login, [e.progress.target]: e.progress } });
      if (state.snap) set({ snap: reduce(state.snap, e) });
      sceneBus.emit(e);
    });
    const [snap, scenarios] = await Promise.all([a.getSnapshot(), a.scenarios()]);
    set({ snap, scenarios, ready: true });
  } catch (e) {
    set({ error: errMsg(e), ready: true });
  }
}

export const actions = {
  setView: (view: View) => set({ view }),
  openAgent: (agentId: string | null) => set({ agentId }),
  openTask: (taskId: string | null) => set({ taskId }),
  setTheme(theme: Theme) {
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      /* 무시 */
    }
    set({ theme });
  },
  replaceSnapshot: (snap: Snapshot) => set({ snap }),
  openSchool: (schoolSub: SchoolSub) => set({ view: 'school', schoolSub, overlay: null, overlayArg: null }),
  setOverlay: (overlay: Overlay, arg: string | null = null) => set({ overlay, overlayArg: arg }),
  /** 작성창에 요청문(과 담당 에이전트)을 채워 넣고 사무실 화면으로 보낸다 */
  setDraft(text: string, agentId: string | null = null) {
    set({ draft: { text, agentId, nonce: state.draft.nonce + 1 }, view: 'office', overlay: null, overlayArg: null });
  },
};

/** 에이전트 이름 — 삭제한 에이전트도 지난 기록에는 이름이 남는다 */
export function agentName(snap: Pick<Snapshot, 'agents' | 'retired'> | null | undefined, id: string): string {
  return snap?.agents.find((a) => a.id === id)?.name ?? snap?.retired?.[id] ?? '(삭제된 에이전트)';
}
