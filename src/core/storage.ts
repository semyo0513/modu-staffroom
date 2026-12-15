/**
 * 저장소 추상화 — Electron에서는 작업 폴더의 파일(FsStorage), 웹 데모에서는 메모리(MemoryStorage).
 * 모든 경로는 작업 폴더 기준 상대 경로이며 normalizeRelPath 검증을 통과해야 한다.
 */
import { normalizeRelPath } from './util';

export interface Storage {
  read(path: string): Promise<string | null>;
  write(path: string, content: string): Promise<void>;
  append(path: string, content: string): Promise<void>;
  /** prefix 아래의 모든 파일 경로(상대, '/' 구분)를 반환한다 */
  list(prefix: string): Promise<string[]>;
  remove(path: string): Promise<void>;
  /** 엔진(Claude CLI 등)이 작업 디렉터리로 쓸 실제 경로. 지원하지 않으면 null */
  realDir?(path: string): Promise<string | null>;
}

export function mustNormalize(path: string): string {
  const n = normalizeRelPath(path);
  if (!n) throw new Error('허용되지 않는 경로입니다.');
  return n;
}

export class MemoryStorage implements Storage {
  private files = new Map<string, string>();

  async read(path: string): Promise<string | null> {
    return this.files.get(mustNormalize(path)) ?? null;
  }
  async write(path: string, content: string): Promise<void> {
    this.files.set(mustNormalize(path), content);
  }
  async append(path: string, content: string): Promise<void> {
    const key = mustNormalize(path);
    this.files.set(key, (this.files.get(key) ?? '') + content);
  }
  async list(prefix: string): Promise<string[]> {
    const p = mustNormalize(prefix);
    return [...this.files.keys()].filter((k) => k === p || k.startsWith(p + '/')).sort();
  }
  async remove(path: string): Promise<void> {
    this.files.delete(mustNormalize(path));
  }
}
