/**
 * 파일 시스템 저장소 (Electron 메인 전용).
 *
 * - 모든 경로는 작업 폴더(root) 안으로 가둔다: 상대경로 정규화 + 실제 경로(realpath) 확인.
 *   심볼릭 링크·정션으로 폴더 밖을 가리키는 경우도 읽기·쓰기·목록에서 차단한다.
 * - 쓰기는 임시 파일에 쓴 뒤 이름을 바꾸는 방식(원자적)이라 중간에 종료돼도 파일이 반쪽으로 남지 않는다.
 */
import { promises as fs } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { mustNormalize, type Storage } from '../core/storage';

export class FsStorage implements Storage {
  private realRoot: string | null = null;
  private seq = 0;

  constructor(private readonly root: string) {}

  /** 작업 폴더를 만들고 실제 경로를 확정한다. 앱 시작 때 한 번 호출한다. */
  async init(): Promise<void> {
    await fs.mkdir(this.root, { recursive: true });
    this.realRoot = await fs.realpath(this.root);
  }

  get rootDir(): string {
    return this.realRoot ?? resolve(this.root);
  }

  private base(): string {
    if (!this.realRoot) throw new Error('저장소가 초기화되지 않았습니다.');
    return this.realRoot;
  }

  private isInside(real: string): boolean {
    const b = this.base();
    return real === b || real.startsWith(b.endsWith(sep) ? b : b + sep);
  }

  private fullPath(rel: string): string {
    return join(this.base(), ...mustNormalize(rel).split('/'));
  }

  /** 이미 존재하는 가장 깊은 상위 폴더의 실제 경로가 작업 폴더 안인지 확인한다. */
  private async assertParentInside(full: string): Promise<void> {
    let cur = dirname(full);
    for (;;) {
      try {
        const real = await fs.realpath(cur);
        if (!this.isInside(real)) throw new Error('작업 폴더 밖으로 나가는 경로입니다.');
        return;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
        const up = dirname(cur);
        if (up === cur) throw new Error('작업 폴더 밖으로 나가는 경로입니다.');
        cur = up;
      }
    }
  }

  private async assertNotLink(full: string): Promise<void> {
    try {
      const st = await fs.lstat(full);
      if (st.isSymbolicLink()) throw new Error('바로가기(심볼릭 링크) 파일은 사용할 수 없습니다.');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    }
  }

  async read(path: string): Promise<string | null> {
    const full = this.fullPath(path);
    try {
      const real = await fs.realpath(full);
      if (!this.isInside(real)) throw new Error('작업 폴더 밖의 파일은 읽을 수 없습니다.');
      return await fs.readFile(real, 'utf-8');
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code === 'ENOENT' || code === 'EISDIR') return null;
      throw e;
    }
  }

  async write(path: string, content: string): Promise<void> {
    const full = this.fullPath(path);
    await this.assertParentInside(full);
    await fs.mkdir(dirname(full), { recursive: true });
    await this.assertParentInside(full);
    await this.assertNotLink(full);
    const tmp = `${full}.${process.pid}.${++this.seq}.tmp`;
    try {
      await fs.writeFile(tmp, content, 'utf-8');
      await this.rename(tmp, full);
    } catch (e) {
      await fs.rm(tmp, { force: true }).catch(() => undefined);
      throw e;
    }
  }

  /** 윈도우에서 백신·색인 프로그램이 잠깐 파일을 잡고 있으면 EPERM/EBUSY가 나므로 몇 번 다시 시도한다. */
  private async rename(from: string, to: string): Promise<void> {
    for (let i = 0; ; i++) {
      try {
        await fs.rename(from, to);
        return;
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        if (i >= 4 || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) throw e;
        await new Promise((r) => setTimeout(r, 40 * (i + 1)));
      }
    }
  }

  async append(path: string, content: string): Promise<void> {
    const full = this.fullPath(path);
    await this.assertParentInside(full);
    await fs.mkdir(dirname(full), { recursive: true });
    await this.assertParentInside(full);
    await this.assertNotLink(full);
    await fs.appendFile(full, content, 'utf-8');
  }

  async list(prefix: string): Promise<string[]> {
    const rel = mustNormalize(prefix);
    const out: string[] = [];
    const walk = async (relDir: string): Promise<void> => {
      let entries;
      try {
        entries = await fs.readdir(this.fullPath(relDir), { withFileTypes: true });
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        if (code === 'ENOENT' || code === 'ENOTDIR') return;
        throw e;
      }
      for (const ent of entries) {
        if (ent.isSymbolicLink() || ent.name.endsWith('.tmp')) continue; // 링크는 따라가지 않는다
        const child = `${relDir}/${ent.name}`;
        if (ent.isDirectory()) await walk(child);
        else if (ent.isFile()) out.push(child);
      }
    };
    // prefix가 파일이면 그 파일 하나를 돌려준다
    try {
      const st = await fs.lstat(this.fullPath(rel));
      if (st.isFile()) return [rel];
      if (!st.isDirectory()) return [];
    } catch {
      return [];
    }
    await walk(rel);
    return out.sort();
  }

  async remove(path: string): Promise<void> {
    const full = this.fullPath(path);
    await this.assertParentInside(full);
    await fs.rm(full, { force: true });
  }

  /** 엔진(Claude CLI)이 작업 디렉터리로 쓸 실제 경로. 폴더가 없으면 만든다. */
  async realDir(path: string): Promise<string | null> {
    const full = this.fullPath(path);
    await this.assertParentInside(full);
    await fs.mkdir(full, { recursive: true });
    const real = await fs.realpath(full);
    if (!this.isInside(real)) throw new Error('작업 폴더 밖으로 나가는 경로입니다.');
    return real;
  }
}
