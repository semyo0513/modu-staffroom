/** 사무실 배치·색상표 — 장면(scene)과 캐릭터(person)가 함께 쓴다. */
export type SceneTheme = 'light' | 'dark';

/** 사무실 크기 — 에이전트가 7명 이상이면 책상 줄이 늘어나 세로로 길어진다 (setWorldFor로 갱신) */
export const WORLD = { w: 1040, h: 680 };
export const COLS = [170, 430, 690];
export const ROW_Y = [270, 480, 690, 900];
export const ROWS: number[] = [270, 480];
export const CORRIDOR_Y = 375;
export const BOTTOM_AISLE_Y = 600;
export const DESKS_PER_ROW = 3;
export const MAX_DESKS = ROW_Y.length * DESKS_PER_ROW;

/** 책상 줄 수 (최소 2줄) */
export const rowsFor = (agentCount: number): number => Math.max(2, Math.min(ROW_Y.length, Math.ceil(agentCount / DESKS_PER_ROW)));

/** 에이전트 수에 맞게 사무실 크기를 바꾼다. 바뀌었으면 true */
export function setWorldFor(agentCount: number): boolean {
  const rows = rowsFor(agentCount);
  const h = 680 + (rows - 2) * 210;
  if (WORLD.h === h && ROWS.length === rows) return false;
  WORLD.h = h;
  ROWS.length = 0;
  ROWS.push(...ROW_Y.slice(0, rows));
  return true;
}
export const PANTRY_ENTRY = { x: 812, y: CORRIDOR_Y };
export const PANTRY_SPOTS = [
  { x: 872, y: 292 },
  { x: 940, y: 300 },
  { x: 905, y: 440 },
  { x: 850, y: 520 },
  { x: 955, y: 520 },
  { x: 880, y: 590 },
];

export interface Seat {
  index: number;
  desk: { x: number; y: number };
  /** 의자에 앉은 캐릭터의 발 위치 (책상 뒤쪽) */
  seat: { x: number; y: number };
  /** 책상 옆 통로 x 좌표 */
  sideX: number;
}

export function seatFor(index: number): Seat {
  const col = index % 3;
  const row = Math.min(Math.floor(index / DESKS_PER_ROW), ROW_Y.length - 1);
  const dx = COLS[col]!;
  const dy = ROW_Y[row]!;
  return { index, desk: { x: dx, y: dy }, seat: { x: dx, y: dy - 18 }, sideX: dx + 112 };
}

export interface Palette {
  wall: number;
  wallShade: number;
  baseboard: number;
  floorA: number;
  floorB: number;
  rug: number;
  rugEdge: number;
  desk: number;
  deskTop: number;
  deskEdge: number;
  monitor: number;
  led: number;
  plant: number;
  pot: number;
  sky: number;
  frame: number;
  counter: number;
  appliance: number;
  cork: number;
  ink: number;
  pill: number;
  bubble: number;
  bubbleInk: number;
  night: boolean;
}

const h = (s: string) => parseInt(s.slice(1), 16);

export const PALETTES: Record<SceneTheme, Palette> = {
  light: {
    wall: h('#ece3cc'),
    wallShade: h('#ddd1b2'),
    baseboard: h('#b9a77f'),
    floorA: h('#dccfa9'),
    floorB: h('#d5c79f'),
    rug: h('#a9c7a2'),
    rugEdge: h('#86ab82'),
    desk: h('#b98b5a'),
    deskTop: h('#cfa475'),
    deskEdge: h('#8e6740'),
    monitor: h('#2c3a34'),
    led: h('#5fd38b'),
    plant: h('#3f8a63'),
    pot: h('#b4573f'),
    sky: h('#cfe6ee'),
    frame: h('#f6f1e2'),
    counter: h('#c9bb97'),
    appliance: h('#6d7b73'),
    cork: h('#c79a63'),
    ink: h('#23301f'),
    pill: h('#fbf8f0'),
    bubble: h('#ffffff'),
    bubbleInk: h('#23301f'),
    night: false,
  },
  dark: {
    wall: h('#2a3a31'),
    wallShade: h('#223028'),
    baseboard: h('#16211b'),
    floorA: h('#25362c'),
    floorB: h('#213128'),
    rug: h('#35553f'),
    rugEdge: h('#2a4633'),
    desk: h('#6b5238'),
    deskTop: h('#816243'),
    deskEdge: h('#4a3926'),
    monitor: h('#101815'),
    led: h('#6fe3a0'),
    plant: h('#59ad7e'),
    pot: h('#9a4a35'),
    sky: h('#1c2c4d'),
    frame: h('#3a4b41'),
    counter: h('#4a5a4e'),
    appliance: h('#8da095'),
    cork: h('#8f6c42'),
    ink: h('#e8efe3'),
    pill: h('#1b2b22'),
    bubble: h('#e8efe3'),
    bubbleInk: h('#14201a'),
    night: true,
  },
};

export const hex = (s: string): number => parseInt(s.replace('#', ''), 16);

/** 색을 어둡게(amt<0) 또는 밝게(amt>0) 만든다. amt는 -1~1 */
export function shade(color: number, amt: number): number {
  const ch = (v: number) => Math.max(0, Math.min(255, Math.round(amt < 0 ? v * (1 + amt) : v + (255 - v) * amt)));
  const r = ch((color >> 16) & 255);
  const g = ch((color >> 8) & 255);
  const b = ch(color & 255);
  return (r << 16) | (g << 8) | b;
}

export const FONT = '"Noto Sans KR","Malgun Gothic","Apple SD Gothic Neo","Noto Sans CJK KR",system-ui,sans-serif';
