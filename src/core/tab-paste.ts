/**
 * 모두의 복붙 — 엑셀 등에서 복사한 자료를 "칸 하나 넣고 Tab 몇 번" 순서로 바꾼다. (순수 코드)
 */
import { z } from 'zod';

export const HOTKEYS = ['F8', 'F9', 'Ctrl+Shift+V', 'Ctrl+Alt+V'] as const;
export type TabPasteHotkey = (typeof HOTKEYS)[number];
export const MAX_CELLS = 1000;
export const MAX_CELL_TEXT = 5000;

export const TabPasteConfigSchema = z
  .object({
    /** 값 하나를 넣고 누를 Tab 횟수 */
    tabs: z.number().int().min(1, 'Tab은 1번 이상이어야 해요.').max(30, 'Tab은 30번까지 정할 수 있어요.'),
    /** 표의 한 줄이 끝났을 때: 같은 횟수 / 따로 정한 횟수 / Enter */
    rowEnd: z.enum(['same', 'tabs', 'enter']),
    rowTabs: z.number().int().min(1).max(30),
    /** 붙여넣기(Ctrl+V) 또는 한 글자씩 입력 */
    mode: z.enum(['paste', 'type']),
    /** 칸 사이 쉬는 시간(ms) */
    gap: z.number().int().min(40).max(1000),
    hotkey: z.enum(HOTKEYS),
  })
  .strict();
export type TabPasteConfig = z.infer<typeof TabPasteConfigSchema>;
export const DEFAULT_TAB_PASTE: TabPasteConfig = { tabs: 1, rowEnd: 'same', rowTabs: 1, mode: 'paste', gap: 120, hotkey: 'F8' };

export interface TabPasteStatus {
  on: boolean;
  state: 'off' | 'starting' | 'ready' | 'running' | 'done' | 'stopped' | 'error';
  message: string;
  done: number;
  total: number;
  config: TabPasteConfig | null;
}
export const TAB_PASTE_OFF: TabPasteStatus = { on: false, state: 'off', message: '', done: 0, total: 0, config: null };

/** 클립보드 글자(엑셀·한셀은 탭으로 칸, 줄바꿈으로 줄을 나눈다) → 줄×칸. 칸 안 줄바꿈("…")도 읽는다. */
export function parseCells(text: string): string[][] {
  const s = text.replace(/\r\n?/g, '\n').replace(/\n+$/, '');
  if (!s) return [];
  const rows: string[][] = [[]];
  let i = 0;
  for (;;) {
    let cell: string | null = null;
    if (s[i] === '"') {
      // 엑셀은 칸 안에 줄바꿈·탭·따옴표가 있을 때만 "…" 로 감싼다. 모양이 맞을 때만 벗긴다.
      let j = i + 1;
      let body = '';
      while (j < s.length) {
        if (s[j] !== '"') body += s[j++];
        else if (s[j + 1] === '"') {
          body += '"';
          j += 2;
        } else break;
      }
      const after = s[j + 1];
      if (j < s.length && (after === undefined || after === '\t' || after === '\n') && /[\n\t"]/.test(body)) {
        cell = body;
        i = j + 1;
      }
    }
    if (cell === null) {
      let j = i;
      while (j < s.length && s[j] !== '\t' && s[j] !== '\n') j++;
      cell = s.slice(i, j);
      i = j;
    }
    rows[rows.length - 1]!.push(cell);
    if (i >= s.length) return rows;
    if (s[i] === '\n') rows.push([]);
    i++;
  }
}

export interface PasteStep {
  text: string;
  tabs: number;
  enter: boolean;
}

/** 넣을 순서. 빈 칸은 아무것도 넣지 않고 Tab만 누른다. 마지막 칸 뒤에는 아무 키도 누르지 않는다. */
export function pasteSteps(rows: string[][], c: Pick<TabPasteConfig, 'tabs' | 'rowEnd' | 'rowTabs'>): PasteStep[] {
  const out: PasteStep[] = [];
  rows.forEach((row, r) =>
    row.forEach((text, k) => {
      const lastInRow = k === row.length - 1;
      const last = lastInRow && r === rows.length - 1;
      const enter = !last && lastInRow && c.rowEnd === 'enter';
      const tabs = last || enter ? 0 : lastInRow && c.rowEnd === 'tabs' ? c.rowTabs : c.tabs;
      out.push({ text, tabs, enter });
    }),
  );
  return out;
}

/** 키를 누르는 대신, 칸 사이에 탭 글자를 넣은 글로 바꾼다 (메모장·한글·엑셀에 직접 붙여 넣을 때) */
export const toTabbedText = (rows: string[][], c: Pick<TabPasteConfig, 'tabs' | 'rowEnd' | 'rowTabs'>): string =>
  pasteSteps(rows, c)
    .map((s) => s.text + '\t'.repeat(s.tabs) + (s.enter ? '\r\n' : ''))
    .join('');
