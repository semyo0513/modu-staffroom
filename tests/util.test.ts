import { describe, expect, it } from 'vitest';
import { normalizeRelPath, safeFileName } from '../src/core/util';

describe('normalizeRelPath', () => {
  it('정상 경로는 정규화한다', () => {
    expect(normalizeRelPath('outputs/T1/draft-v1.md')).toBe('outputs/T1/draft-v1.md');
    expect(normalizeRelPath('a//b/./c')).toBe('a/b/c');
    expect(normalizeRelPath('a/b/../c')).toBe('a/c');
  });
  it.each([
    '../etc/passwd',
    'a/../../b',
    '/etc/passwd',
    '\\\\server\\share\\x',
    'C:\\Windows\\system32',
    'c:/x',
    'a/b:stream',
    'CON',
    'a/nul.txt',
    'a/b.',
    'a/b ',
    'a/<b>',
    'a/b?c',
    '',
    '.',
    'a\0b',
  ])('거부: %j', (p) => {
    expect(normalizeRelPath(p)).toBeNull();
  });
  it('너무 긴 경로는 거부한다', () => {
    expect(normalizeRelPath('a/' + 'b'.repeat(500))).toBeNull();
  });
});

describe('safeFileName', () => {
  it('경로 구분자와 금지 문자를 제거한다', () => {
    expect(safeFileName('../../x/성적:표?.csv')).toBe('성적_표_.csv');
    expect(safeFileName('con')).toBe('file');
    expect(safeFileName('   ')).toBe('file');
  });
});
