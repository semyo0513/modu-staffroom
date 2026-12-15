import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FsStorage } from '../src/main/fs-storage';

/** 윈도우는 관리자 권한이나 개발자 모드가 없으면 심볼릭 링크를 만들 수 없다 — 그때는 링크 테스트를 건너뛴다. */
const canSymlink = (() => {
  const d = mkdtempSync(join(tmpdir(), 'symprobe-'));
  try {
    writeFileSync(join(d, 'a'), '');
    symlinkSync(join(d, 'a'), join(d, 'b'));
    return true;
  } catch {
    return false;
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
})();
const itLink = it.skipIf(!canSymlink);

let base: string;
let root: string;
let outside: string;
let st: FsStorage;

beforeEach(async () => {
  base = mkdtempSync(join(tmpdir(), 'fsstore-'));
  root = join(base, 'workspace');
  outside = join(base, 'outside');
  mkdirSync(outside);
  writeFileSync(join(outside, 'secret.txt'), '비밀', 'utf-8');
  st = new FsStorage(root);
  await st.init();
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

describe('FsStorage', () => {
  it('쓰기·읽기·덧붙이기·목록·삭제 (한글 경로 포함)', async () => {
    await st.write('outputs/t1/최종 보고서.md', '# 안녕');
    await st.append('logs/a.jsonl', '1\n');
    await st.append('logs/a.jsonl', '2\n');
    expect(await st.read('outputs/t1/최종 보고서.md')).toBe('# 안녕');
    expect(await st.read('logs/a.jsonl')).toBe('1\n2\n');
    expect(await st.read('없는/파일.md')).toBeNull();
    expect(await st.list('outputs')).toEqual(['outputs/t1/최종 보고서.md']);
    expect(await st.list('없는폴더')).toEqual([]);
    await st.remove('outputs/t1/최종 보고서.md');
    expect(await st.read('outputs/t1/최종 보고서.md')).toBeNull();
    await st.remove('outputs/t1/없음.md'); // 없어도 오류 없음
  });

  it('쓰기 뒤에 임시 파일이 남지 않는다', async () => {
    await st.write('a/b.md', 'x');
    await st.write('a/b.md', 'y');
    expect(readdirSync(join(root, 'a'))).toEqual(['b.md']);
    expect(await st.read('a/b.md')).toBe('y');
  });

  it('상위 경로·절대경로·드라이브 문자는 거부한다', async () => {
    for (const p of ['../x.md', 'a/../../x.md', '/etc/passwd', 'C:\\x.md', 'a\0b']) {
      await expect(st.write(p, 'x')).rejects.toThrow();
      await expect(st.read(p)).rejects.toThrow();
    }
  });

  itLink('폴더 심볼릭 링크로 작업 폴더 밖에 쓰거나 읽을 수 없다', async () => {
    symlinkSync(outside, join(root, 'outputs'), 'dir');
    await expect(st.write('outputs/a.md', 'x')).rejects.toThrow('밖');
    await expect(st.append('outputs/a.md', 'x')).rejects.toThrow('밖');
    await expect(st.read('outputs/secret.txt')).rejects.toThrow('밖');
    expect(await st.list('outputs')).toEqual([]);
    await expect(st.remove('outputs/secret.txt')).rejects.toThrow();
    expect(readFileSync(join(outside, 'secret.txt'), 'utf-8')).toBe('비밀');
    expect(readdirSync(outside)).toEqual(['secret.txt']);
  });

  itLink('파일 심볼릭 링크는 읽기·쓰기 모두 거부한다', async () => {
    symlinkSync(join(outside, 'secret.txt'), join(root, 'f.md'));
    await expect(st.read('f.md')).rejects.toThrow('밖');
    await expect(st.write('f.md', 'x')).rejects.toThrow('바로가기');
    await expect(st.append('f.md', 'x')).rejects.toThrow('바로가기');
    expect(readFileSync(join(outside, 'secret.txt'), 'utf-8')).toBe('비밀');
  });

  itLink('목록은 링크를 따라가지 않는다', async () => {
    await st.write('d/ok.md', '1');
    symlinkSync(outside, join(root, 'd', 'link'), 'dir');
    symlinkSync(join(outside, 'secret.txt'), join(root, 'd', 'link.txt'));
    expect(await st.list('d')).toEqual(['d/ok.md']);
  });

  itLink('realDir은 작업 폴더 안의 실제 경로만 준다', async () => {
    const d = await st.realDir('tasks/t1');
    expect(d).toBe(join(st.rootDir, 'tasks', 't1'));
    symlinkSync(outside, join(root, 'tasks', 'evil'), 'dir');
    await expect(st.realDir('tasks/evil')).rejects.toThrow();
  });
});
