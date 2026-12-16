/** 준비 상태 점검 (데스크톱 첫 화면·설정) 과 업데이트 확인 */

export type CheckState = 'ok' | 'warn' | 'err';
export type CheckAction = 'claude-login' | 'claude-install' | 'pick-folder' | 'school' | 'release';

export interface CheckItem {
  id: 'claude' | 'workspace' | 'neis' | 'kcase' | 'hwp' | 'update';
  label: string;
  state: CheckState;
  detail: string;
  /** 꼭 필요한 항목인가 (아니면 선택 기능) */
  required: boolean;
  action?: CheckAction;
}

export interface UpdateInfo {
  current: string;
  latest: string | null;
  newer: boolean;
  url: string | null;
}

/** "v1.2.3" 같은 판 번호를 비교한다. a가 더 새로우면 양수 */
export function compareVersions(a: string, b: string): number {
  const p = (v: string) =>
    v
      .trim()
      .replace(/^v/i, '')
      .split(/[-+]/)[0]!
      .split('.')
      .map((x) => parseInt(x, 10) || 0);
  const x = p(a);
  const y = p(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

export const RELEASES_URL = 'https://github.com/semyo0513/modu-staffroom/releases';
export const CLAUDE_INSTALL_URL = 'https://docs.anthropic.com/ko/docs/claude-code/setup';
/** 교사가 PowerShell에 직접 붙여 넣는 공식 설치 명령 (앱이 대신 실행하지 않는다) */
export const CLAUDE_INSTALL_CMD = 'irm https://claude.ai/install.ps1 | iex';
