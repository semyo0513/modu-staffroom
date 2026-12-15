/**
 * 공용 유틸리티 — 브라우저(웹 데모)와 Node(Electron 메인) 양쪽에서 동작해야 하므로
 * Node 전용 모듈(path, fs 등)을 사용하지 않는다.
 */

export type Clock = { now(): number };
export const systemClock: Clock = { now: () => Date.now() };

export const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/** 사용자에게 그대로 보여줘도 되는 오류 (내부 스택·경로를 포함하지 않는다) */
export class UserError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UserError';
  }
}

export function errMsg(e: unknown): string {
  if (e instanceof Error) return e.message;
  return String(e);
}

/** 아주 작은 타입 이벤트 발행기 */
export class Emitter<E> {
  private listeners = new Set<(e: E) => void>();
  on(fn: (e: E) => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }
  emit(e: E): void {
    for (const fn of [...this.listeners]) {
      try {
        fn(e);
      } catch (err) {
        console.error('[Emitter] 리스너 오류', err);
      }
    }
  }
}

export function randomId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

export function ymd(ts: number): string {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
}

export function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

const WIN_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

/**
 * 작업 폴더 기준 상대 경로를 검증·정규화한다. 안전하지 않으면 null.
 * 거부 대상: 절대 경로, 드라이브 문자, UNC, '..' 로 폴더 밖으로 나가는 경로,
 *            NTFS 대체 데이터 스트림(:), 윈도우 예약 이름, 끝의 점/공백(윈도우가 제거해 우회됨).
 */
export function normalizeRelPath(input: string): string | null {
  if (typeof input !== 'string' || input.length === 0 || input.length > 400) return null;
  if (input.includes('\0')) return null;
  if (/^([a-zA-Z]:|[\\/])/.test(input)) return null;
  const out: string[] = [];
  for (const seg of input.split(/[\\/]+/)) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (out.length === 0) return null;
      out.pop();
      continue;
    }
    if (seg.includes(':')) return null;
    if (/[<>"|?*]/.test(seg)) return null;
    if (WIN_RESERVED.test(seg)) return null;
    if (/[. ]$/.test(seg)) return null;
    out.push(seg);
  }
  return out.length ? out.join('/') : null;
}

/** 사용자가 제공한 파일 이름을 안전한 단일 파일 이름으로 바꾼다. */
export function safeFileName(name: string, fallback = 'file'): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  const cleaned = base
    .replace(/[\u0000-\u001f<>:"|?*]/g, '_')
    .replace(/[. ]+$/g, '')
    .slice(0, 100);
  if (!cleaned || WIN_RESERVED.test(cleaned)) return fallback;
  return cleaned;
}
