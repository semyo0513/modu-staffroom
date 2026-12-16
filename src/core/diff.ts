/**
 * 줄 단위 비교 (초안 v1 ↔ v2). 최장 공통 부분열(LCS)로 같은 줄·지운 줄·더한 줄을 나눈다.
 * 아주 긴 문서는 앞부분만 비교한다(화면용).
 */
export type DiffOp = 'same' | 'add' | 'del';
export interface DiffLine {
  op: DiffOp;
  text: string;
}

const MAX_LINES = 1500;

export function diffLines(before: string, after: string): { lines: DiffLine[]; truncated: boolean } {
  let a = before.replace(/\r\n/g, '\n').split('\n');
  let b = after.replace(/\r\n/g, '\n').split('\n');
  const truncated = a.length > MAX_LINES || b.length > MAX_LINES;
  a = a.slice(0, MAX_LINES);
  b = b.slice(0, MAX_LINES);
  const n = a.length;
  const m = b.length;
  // dp[i][j] = a[i..], b[j..]의 LCS 길이 (한 줄씩만 보관해 메모리를 줄인다)
  const dp: Uint16Array[] = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    const row = dp[i]!;
    const next = dp[i + 1]!;
    for (let j = m - 1; j >= 0; j--) row[j] = a[i] === b[j] ? next[j + 1]! + 1 : Math.max(next[j]!, row[j + 1]!);
  }
  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      lines.push({ op: 'same', text: a[i]! });
      i++;
      j++;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) lines.push({ op: 'del', text: a[i++]! });
    else lines.push({ op: 'add', text: b[j++]! });
  }
  while (i < n) lines.push({ op: 'del', text: a[i++]! });
  while (j < m) lines.push({ op: 'add', text: b[j++]! });
  return { lines, truncated };
}
