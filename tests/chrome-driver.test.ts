import { describe, expect, it } from 'vitest';
import { findChromium, parseDevToolsActivePort } from '../src/main/chrome-driver';

describe('크롬 찾기', () => {
  const env = { ProgramFiles: 'C:\\PF', 'ProgramFiles(x86)': 'C:\\PF86', LOCALAPPDATA: 'C:\\U\\AppData\\Local' };

  it('크롬이 있으면 크롬을 고른다', () => {
    const r = findChromium(env, (p) => p.includes('Chrome') || p.includes('Edge'));
    expect(r?.label).toBe('크롬');
    expect(r?.exe).toMatch(/chrome\.exe$/);
  });

  it('사용자 폴더에만 설치된 크롬도 찾는다', () => {
    const r = findChromium(env, (p) => p.startsWith('C:\\U') && p.endsWith('chrome.exe'));
    expect(r?.label).toBe('크롬');
  });

  it('크롬이 없으면 엣지, 둘 다 없으면 null', () => {
    expect(findChromium(env, (p) => p.endsWith('msedge.exe'))?.label).toBe('엣지');
    expect(findChromium(env, () => false)).toBeNull();
  });
});

describe('개발자 연결 포트 파일 읽기', () => {
  it('포트와 경로를 127.0.0.1 주소로 바꾼다', () => {
    expect(parseDevToolsActivePort('53124\n/devtools/browser/abc-123\n')).toBe('ws://127.0.0.1:53124/devtools/browser/abc-123');
    expect(parseDevToolsActivePort('53124\r\n/devtools/browser/x\r\n')).toBe('ws://127.0.0.1:53124/devtools/browser/x');
  });

  it('모양이 다르면 받지 않는다', () => {
    expect(parseDevToolsActivePort('')).toBeNull();
    expect(parseDevToolsActivePort('abc\n/devtools/browser/x')).toBeNull();
    expect(parseDevToolsActivePort('9222\nhttp://evil/')).toBeNull();
  });
});
