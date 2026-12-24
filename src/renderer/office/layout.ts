/** 사무실 배치·색상표 — 장면(scene)과 캐릭터(person)가 함께 쓴다. */
export type SceneTheme = 'light' | 'dark';

/**
 * 부서별 방 배치. 한 줄에 방 3개(4개면 2개씩)를 놓고, 방마다 필요한 만큼 책상 줄을 늘린다.
 * 방 아래에는 복도가 있고, 모든 복도는 오른쪽 휴게실로 이어진다 (캐릭터가 벽을 뚫지 않게).
 */
export interface RoomInput {
  id: string;
  name: string;
  /** 이 부서의 직원 수 */
  count: number;
}
export interface Room extends RoomInput {
  index: number;
  x: number;
  y: number;
  w: number;
  h: number;
  color: number;
  corridorY: number;
  desks: { x: number; y: number }[];
}
export interface OfficeLayout {
  w: number;
  h: number;
  rooms: Room[];
  corridors: number[];
  lounge: { x: number; y: number; w: number; h: number };
  spots: { x: number; y: number }[];
}

export interface Seat {
  index: number;
  desk: { x: number; y: number };
  /** 의자에 앉은 캐릭터의 발 위치 (책상 뒤쪽) */
  seat: { x: number; y: number };
  /** 책상 옆 통로 x 좌표 */
  sideX: number;
  /** 방 앞 복도 y 좌표 */
  corridorY: number;
  /** 휴게실 입구 x 좌표 */
  loungeX: number;
}

const ROOMS_W = 1080;
const LOUNGE_W = 170;
export const CELL_W = 180;
/** 간판 줄 + 말풍선이 뜨는 자리 */
export const WALL_H = 112;
const DESK_TOP = 204;
const DESK_GAP = 214;
const DESK_BOTTOM = 96;
export const CORRIDOR_H = 48;
/** 부서 색 (간판·바닥에 옅게 쓴다) */
export const DEPT_COLORS = [0x2f6f4f, 0x9a5b2e, 0x3b6fb6, 0xb5527a, 0x6b57a5, 0x2a7f86, 0x8a7a1f, 0xa8483a, 0x55606b];
export const deptColor = (index: number): number => DEPT_COLORS[index % DEPT_COLORS.length]!;

export function computeLayout(input: readonly RoomInput[]): OfficeLayout {
  const perRow = input.length === 4 ? 2 : 3;
  const rooms: Room[] = [];
  const corridors: number[] = [];
  let y = 0;
  for (let i = 0; i < input.length; i += perRow) {
    const line = input.slice(i, i + perRow);
    const w = ROOMS_W / line.length;
    const cols = Math.floor(w / CELL_W);
    const deskRows = Math.max(...line.map((r) => Math.max(1, Math.ceil(r.count / cols))));
    const h = DESK_TOP + (deskRows - 1) * DESK_GAP + DESK_BOTTOM;
    const corridorY = y + h + CORRIDOR_H / 2;
    line.forEach((r, k) => {
      const x = k * w;
      const n = Math.max(r.count, 2);
      const desks = Array.from({ length: n }, (_, d) => {
        const row = Math.floor(d / cols);
        const inRow = Math.min(cols, n - row * cols);
        return { x: x + w / 2 + ((d % cols) - (inRow - 1) / 2) * CELL_W, y: y + DESK_TOP + row * DESK_GAP };
      });
      rooms.push({ ...r, index: i + k, x, y, w, h, color: deptColor(i + k), corridorY, desks });
    });
    corridors.push(corridorY);
    y += h + CORRIDOR_H;
  }
  const lounge = { x: ROOMS_W, y: 0, w: LOUNGE_W, h: y };
  const spots = [
    { fx: 0.3, fy: 0.42 },
    { fx: 0.72, fy: 0.42 },
    { fx: 0.28, fy: 0.68 },
    { fx: 0.74, fy: 0.68 },
    { fx: 0.3, fy: 0.84 },
    { fx: 0.72, fy: 0.84 },
  ].map((s) => ({ x: lounge.x + lounge.w * s.fx, y: y * s.fy }));
  return { w: ROOMS_W + LOUNGE_W, h: y, rooms, corridors, lounge, spots };
}

export function seatIn(layout: OfficeLayout, room: Room, k: number): Seat {
  const d = room.desks[Math.min(k, room.desks.length - 1)]!;
  return { index: room.index * 12 + k, desk: d, seat: { x: d.x, y: d.y - 18 }, sideX: d.x + CELL_W / 2, corridorY: room.corridorY, loungeX: layout.lounge.x + 20 };
}

/** 두 색을 섞는다 (k=0이면 a, 1이면 b) */
export function mix(a: number, b: number, k: number): number {
  const ch = (s: number) => Math.round(((a >> s) & 255) * (1 - k) + ((b >> s) & 255) * k);
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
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
