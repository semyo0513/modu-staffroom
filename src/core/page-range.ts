import { UserError } from './util';

/** "1-3, 5, 8-" → 0부터 세는 쪽 번호. 비우면 전체. 적은 순서를 지킨다. */
export function parsePageRange(text: string, total: number): number[] {
  const s = text.replace(/[쪽\s]/g, '').replace(/[~∼–]/g, '-');
  if (!s) return Array.from({ length: total }, (_, i) => i);
  return splitRanges(s, total).flat();
}

/** 쉼표로 나눈 묶음마다 따로 (나누기에서 묶음 하나 = 파일 하나) */
export function splitRanges(text: string, total: number): number[][] {
  const s = text.replace(/[쪽\s]/g, '').replace(/[~∼–]/g, '-');
  return s
    .split(',')
    .filter(Boolean)
    .map((part) => {
      const m = /^(\d+)(?:(-)(\d*))?$/.exec(part);
      if (!m) throw new UserError(`쪽 번호 '${part.slice(0, 12)}'을(를) 읽지 못했어요. 1-3, 5 처럼 적어 주세요.`);
      const a = Number(m[1]);
      const b = m[2] ? (m[3] ? Number(m[3]) : total) : a;
      if (a < 1 || b < a || b > total) throw new UserError(`쪽 번호 '${part}'이(가) 범위를 벗어났어요 (전체 ${total}쪽).`);
      return Array.from({ length: b - a + 1 }, (_, i) => a - 1 + i);
    });
}
