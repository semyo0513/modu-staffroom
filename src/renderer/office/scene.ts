/**
 * 사무실 장면 (Pixi.js v8, 2D 벡터).
 * - 외부 이미지·폰트 파일 없이 도형으로 그린다 (원본 아트, 저작권 문제 없음).
 * - 에이전트 상태(working/blocked/awaiting_approval/done/idle)에 따라 캐릭터가 움직인다.
 * - 접근성: 같은 정보를 HTML 명단(RosterBar)으로도 제공하므로 캔버스는 보조 시각화이다.
 */
import 'pixi.js/unsafe-eval'; // CSP에서 'unsafe-eval' 없이 동작하도록 (셰이더 동기화 코드를 정적으로 제공)
import { Application, Container, Graphics, Text } from 'pixi.js';
import { departmentOf, type Department } from '@core/departments';
import type { AgentProfile, AgentRuntime } from '@core/types';
import type { AgentLoad } from '@core/workload';
import { FONT, PALETTES, WALL_H, computeLayout, mix, seatIn, shade, type OfficeLayout, type Palette, type Room, type SceneTheme } from './layout';
import { Person } from './person';

export interface SceneOptions {
  theme: SceneTheme;
  reducedMotion: boolean;
  /** 장면을 고정한다(자동 산책 없음) — 스크린샷·테스트용 */
  still: boolean;
  onSelectAgent(id: string): void;
  /** 머리 위 '확인' 건수를 눌렀다 */
  onSelectCheck?(id: string): void;
  /** 책상 줄이 늘거나 줄어 사무실 크기가 바뀌었다 */
  onWorldResize?(w: number, h: number): void;
}

/** 책상 이름표에 쓰는 정보 */
export interface AgentCard {
  load?: AgentLoad;
  /** 쓰는 AI의 짧은 이름과 색 */
  engine: string;
  engineColor: number;
}

const PLATE_W = 170;
const PLATE_H = 46;
const PLATE_Y = 42;

interface Envelope {
  g: Container;
  from: { x: number; y: number };
  to: { x: number; y: number };
  t0: number;
  dur: number;
}

class Dog {
  readonly root = new Container();
  x = 0;
  y = 0;
  private way: { x: number; y: number }[] = [];
  private layout: OfficeLayout | null = null;
  private restUntil = 0;
  private tail = new Graphics();
  private body = new Container();

  constructor() {
    const g = new Graphics();
    g.ellipse(0, 3, 13, 4).fill({ color: 0x000000, alpha: 0.18 });
    g.roundRect(-13, -14, 26, 13, 6).fill(0xc78f55);
    g.circle(15, -16, 8).fill(0xd4a068);
    g.ellipse(11, -22, 3, 6).fill(0x8c5a2f);
    g.ellipse(20, -22, 3, 6).fill(0x8c5a2f);
    g.circle(18.5, -17, 1.4).fill(0x2a2220);
    g.circle(22.5, -14.5, 2).fill(0x2a2220);
    g.roundRect(-10, -3, 4, 6, 2).fill(0x9c6a3a);
    g.roundRect(5, -3, 4, 6, 2).fill(0x9c6a3a);
    this.tail.roundRect(-3, -2, 5, 14, 2.5).fill(0x8c5a2f);
    this.tail.position.set(-13, -12);
    this.tail.pivot.set(0, 10);
    this.body.addChild(g, this.tail);
    this.root.addChild(this.body);
  }

  /** 방 배치가 바뀌면 휴게실에서 다시 시작한다 */
  setLayout(l: OfficeLayout): void {
    this.layout = l;
    this.way = [];
    this.x = l.lounge.x + l.lounge.w * 0.5;
    this.y = l.corridors[l.corridors.length - 1]!;
  }

  update(dt: number, t: number, still: boolean): void {
    const l = this.layout;
    if (!still && l && t > this.restUntil) {
      const next = this.way[0];
      if (!next) {
        // 복도만 다닌다. 다른 복도로 갈 때는 휴게실을 거친다
        const y = l.corridors[Math.floor(Math.random() * l.corridors.length)]!;
        const lx = l.lounge.x + l.lounge.w * 0.5;
        const x = 60 + Math.random() * (l.w - 120);
        this.way = Math.abs(y - this.y) < 2 ? [{ x, y }] : [{ x: lx, y: this.y }, { x: lx, y }, { x, y }];
        this.restUntil = t + 3 + Math.random() * 7;
      } else {
        const d = Math.hypot(next.x - this.x, next.y - this.y);
        const sp = Math.min(46 * dt, d);
        if (d < 2) this.way.shift();
        else {
          this.x += ((next.x - this.x) / d) * sp;
          this.y += ((next.y - this.y) / d) * sp;
          this.body.scale.x = next.x < this.x ? -1 : 1;
          this.body.y = -Math.abs(Math.sin(t * 12)) * 1.5;
        }
      }
    }
    this.tail.rotation = Math.sin(t * 9) * 0.5;
    this.root.position.set(this.x, this.y);
    this.root.zIndex = this.y;
  }
}

/** 글자가 칸을 넘으면 …으로 줄인다 */
function fitText(t: Text, full: string, max: number): void {
  const chars = [...full];
  let n = Math.min(chars.length, 40);
  t.text = n < chars.length ? `${chars.slice(0, n).join('')}…` : full;
  while (t.width > max && n > 1) {
    n = Math.min(n - 1, Math.floor((n * max) / t.width) + 1);
    t.text = `${chars.slice(0, n).join('')}…`;
  }
}

export class OfficeScene {
  private app!: Application;
  private world = new Container();
  private roomLayer = new Container();
  private actors = new Container();
  private overlays = new Container();
  private clockHands = new Graphics();
  private persons = new Map<string, Person>();
  private order: string[] = [];
  private layout: OfficeLayout = computeLayout([{ id: 'x', name: '', count: 2 }]);
  private layoutKey = '';
  private agents: AgentProfile[] = [];
  private departments: Department[] = [];
  private cards: Record<string, AgentCard> = {};
  private plateLayer = new Container();
  /** 에이전트 id → 책상 LED */
  private dog = new Dog();
  private envelopes: Envelope[] = [];
  private leds = new Map<string, Graphics>();
  private pal: Palette;
  private zoom = 1;
  private pan = { x: 0, y: 0 };
  private t = 0;
  private resizeObs: ResizeObserver | null = null;
  private destroyed = false;
  private pointers = new Map<number, { x: number; y: number }>();
  private dragMoved = 0;
  private lastPinch = 0;
  private runtime = new Map<string, AgentRuntime>();

  private constructor(
    private host: HTMLElement,
    private opts: SceneOptions,
  ) {
    this.pal = PALETTES[opts.theme];
  }

  static async create(host: HTMLElement, opts: SceneOptions): Promise<OfficeScene> {
    const s = new OfficeScene(host, opts);
    await s.boot();
    return s;
  }

  private async boot(): Promise<void> {
    this.app = new Application();
    const w = Math.max(200, this.host.clientWidth);
    const h = Math.max(160, this.host.clientHeight);
    await this.app.init({
      width: w,
      height: h,
      backgroundAlpha: 0,
      antialias: true,
      resolution: Math.min(window.devicePixelRatio || 1, 2),
      autoDensity: true,
      preference: 'webgl',
    });
    if (this.destroyed) {
      this.app.destroy({ removeView: true });
      return;
    }
    const canvas = this.app.canvas;
    canvas.style.touchAction = 'none';
    canvas.style.display = 'block';
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', '교무실 장면: 에이전트들이 책상에서 일하고 휴게실을 오갑니다. 같은 정보는 아래 명단에서도 볼 수 있습니다.');
    this.host.appendChild(canvas);

    this.actors.sortableChildren = true;
    this.world.addChild(this.roomLayer, this.actors, this.plateLayer, this.overlays);
    this.app.stage.addChild(this.world);
    this.buildRoom();
    this.actors.addChild(this.dog.root);
    this.dog.setLayout(this.layout);

    this.app.ticker.maxFPS = 30;
    this.app.ticker.add((tk) => this.update(Math.min(0.1, tk.deltaMS / 1000)));
    this.resizeObs = new ResizeObserver(() => this.resize());
    this.resizeObs.observe(this.host);
    this.bindInput(canvas);
    this.resize();
    document.addEventListener('visibilitychange', this.onVisibility);
  }

  private onVisibility = (): void => {
    if (document.hidden) this.app.ticker.stop();
    else this.app.ticker.start();
  };

  /* ───────── 방 ───────── */

  private buildRoom(): void {
    const p = this.pal;
    const L = this.layout;
    for (const c of [...this.roomLayer.children]) c.destroy({ children: true });
    this.roomLayer.removeChildren();
    this.leds.clear();
    // 책상·화분은 깊이 정렬 때문에 actors에 올라가 있으므로 따로 정리한다
    for (const c of [...this.actors.children]) if (c.label === 'furniture') c.destroy({ children: true });

    const g = new Graphics();
    // 복도·휴게실 바닥
    for (let y = 0, r = 0; y < L.h; y += 44, r++) {
      for (let x = 0, c = 0; x < L.w; x += 52, c++) g.rect(x, y, Math.min(52, L.w - x), Math.min(44, L.h - y)).fill((r + c) % 2 ? p.floorA : p.floorB);
    }
    this.roomLayer.addChild(g);
    for (const room of L.rooms) this.buildDept(room);
    this.buildLounge();

    // 책상 — 부서에 있는 직원 순서대로, 남는 자리는 빈 책상
    for (const room of L.rooms) {
      const members = this.membersOf(room.id);
      room.desks.forEach((d, k) => this.addDesk(d, members[k]?.id));
    }
    this.drawClock();
  }

  /** 부서 방 하나: 벽·바닥·간판·소품 */
  private buildDept(room: Room): void {
    const p = this.pal;
    const { x, y, w, h, color } = room;
    const tint = p.night ? 0.16 : 0.1;
    const g = new Graphics();
    // 바닥 (마루)
    g.rect(x, y + WALL_H, w, h - WALL_H).fill(mix(p.floorA, color, tint));
    for (let k = 1; k * 26 < h - WALL_H; k++) g.rect(x, y + WALL_H + k * 26, w, 1.5).fill({ color: mix(p.floorB, color, tint + 0.12), alpha: 0.7 });
    // 뒷벽
    g.rect(x, y, w, WALL_H).fill(mix(p.wall, color, tint * 0.8));
    g.rect(x, y + WALL_H - 14, w, 14).fill(mix(p.wallShade, color, tint));
    g.rect(x, y + WALL_H - 3, w, 5).fill(p.baseboard);
    // 러그
    g.roundRect(x + 18, y + WALL_H + 22, w - 36, h - WALL_H - 34, 14).fill({ color: mix(p.rug, color, 0.45), alpha: p.night ? 0.35 : 0.28 });
    // 칸막이 (앞쪽은 복도로 열려 있다)
    g.rect(x, y, 5, h).fill(p.baseboard);
    g.rect(x + w - 5, y, 5, h).fill(p.baseboard);
    g.rect(x, y + h - 5, 26, 6).fill(p.baseboard);
    g.rect(x + w - 26, y + h - 5, 26, 6).fill(p.baseboard);
    this.wallDecor(g, room);
    this.roomLayer.addChild(g);

    // 간판
    const t = new Text({ text: room.name, style: { fontFamily: FONT, fontSize: 18, fontWeight: '800', fill: 0xffffff } });
    t.resolution = 3;
    const sw = t.width + 28;
    const sign = new Graphics().roundRect(x + 14, y + 8, sw, 30, 8).fill(shade(color, p.night ? 0.12 : 0)).stroke({ width: 2, color: 0xffffff, alpha: 0.55 });
    t.position.set(x + 28, y + 23);
    t.anchor.set(0, 0.5);
    this.roomLayer.addChild(sign, t);
    // 마지막 책상이 비어 있을 때만 — 이름표에 가리지 않게
    if (room.count < room.desks.length) this.addPlant(x + w - 24, y + h - 14);
  }

  /** 방마다 다른 벽 소품 — 창문 하나와 부서 순서에 따라 게시판·책장·칠판 */
  private wallDecor(g: Graphics, room: Room): void {
    const p = this.pal;
    const right = room.x + room.w - 16;
    const top = room.y + 10;
    // 창문
    g.roundRect(right - 74, top, 74, 50, 5).fill(p.frame);
    g.rect(right - 69, top + 5, 64, 40).fill(p.sky);
    g.rect(right - 38, top + 5, 3, 40).fill(p.frame);
    if (p.night) for (const [sx, sy] of [[12, 12], [26, 28], [48, 14], [56, 32]] as const) g.circle(right - 69 + sx, top + 5 + sy, 1.4).fill(0xf6f1c0);
    else g.circle(right - 52, top + 20, 7).fill({ color: 0xffffff, alpha: 0.75 });
    const bx = right - 74 - 14 - 64;
    if (room.index % 3 === 0) {
      // 게시판
      g.roundRect(bx, top, 64, 50, 4).fill(p.frame);
      g.rect(bx + 4, top + 4, 56, 42).fill(p.cork);
      for (const [nx, ny, c] of [[8, 9, 0xf6e27a], [27, 11, 0xa7d8b0], [44, 8, 0xf2b6a6], [16, 27, 0xb7d3f2], [36, 28, 0xf6e27a]] as const) g.rect(bx + nx, top + ny, 13, 13).fill(c);
    } else if (room.index % 3 === 1) {
      // 책장
      g.roundRect(bx, top, 64, 56, 3).fill(p.deskEdge);
      for (let r = 0; r < 2; r++) {
        g.rect(bx + 4, top + 4 + r * 26, 56, 22).fill(shade(p.deskEdge, -0.3));
        for (let k = 0; k < 8; k++) g.rect(bx + 6 + k * 6.6, top + 9 + r * 26 + (k % 3), 5, 17 - (k % 3)).fill([0xc8553d, 0x3b6fb6, 0xd99a1f, 0x3f8a63][(k + r) % 4]!);
      }
    } else {
      // 칠판
      g.roundRect(bx, top, 64, 46, 3).fill(p.deskEdge);
      g.rect(bx + 4, top + 4, 56, 36).fill(0x2c4a3c);
      for (const [lx, ly, lw] of [[10, 13, 34], [10, 21, 42], [10, 29, 24]] as const) g.rect(bx + lx, top + ly, lw, 2).fill({ color: 0xf6f1e2, alpha: 0.75 });
    }
  }

  private buildLounge(): void {
    const p = this.pal;
    const { x, w, h } = this.layout.lounge;
    const g = new Graphics();
    g.rect(x, 0, w, WALL_H).fill(p.wall);
    g.rect(x, WALL_H - 14, w, 14).fill(p.wallShade);
    g.rect(x, WALL_H - 3, w, 5).fill(p.baseboard);
    g.roundRect(x + 16, h * 0.34, w - 32, h * 0.58, 18).fill(p.rug).stroke({ width: 3, color: p.rugEdge });
    // 싱크대·커피머신·정수기
    g.roundRect(x + 14, WALL_H, w - 28, 44, 7).fill(p.counter);
    g.roundRect(x + 14, WALL_H, w - 28, 11, 5).fill(shade(p.counter, 0.18));
    g.roundRect(x + 26, WALL_H - 26, 34, 32, 5).fill(p.appliance);
    g.rect(x + 35, WALL_H - 16, 16, 5).fill(0x101815);
    g.roundRect(x + 76, WALL_H + 14, 56, 22, 4).fill(shade(p.appliance, -0.2));
    this.roomLayer.addChild(g);
    const t = new Text({ text: '휴게실', style: { fontFamily: FONT, fontSize: 15, fontWeight: '700', fill: p.ink } });
    t.resolution = 3;
    t.position.set(x + 14, 12);
    this.roomLayer.addChild(t);
    // 시계
    const clock = new Graphics();
    clock.circle(0, 0, 20).fill(p.frame).stroke({ width: 3, color: p.baseboard });
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      clock.moveTo(Math.sin(a) * 15, -Math.cos(a) * 15).lineTo(Math.sin(a) * 18, -Math.cos(a) * 18).stroke({ width: 1.5, color: p.ink });
    }
    clock.position.set(x + w - 34, 34);
    this.clockHands = new Graphics();
    this.clockHands.position.set(x + w - 34, 34);
    this.roomLayer.addChild(clock, this.clockHands);
    // 원형 테이블
    const table = new Container();
    table.label = 'furniture';
    table.position.set(x + w / 2, h * 0.56);
    table.zIndex = h * 0.56;
    const tg = new Graphics();
    tg.ellipse(0, 24, 34, 10).fill({ color: 0x000000, alpha: 0.15 });
    tg.rect(-5, -4, 10, 26).fill(p.deskEdge);
    tg.ellipse(0, -6, 38, 15).fill(p.deskTop).stroke({ width: 2, color: p.deskEdge });
    tg.roundRect(-9, -16, 18, 12, 3).fill(0xf6f1e2);
    tg.ellipse(0, -12, 7, 3).fill(0x6b4a2f);
    table.addChild(tg);
    this.actors.addChild(table);
    this.addPlant(x + w - 24, h - 18);
  }

  private addPlant(x: number, y: number): void {
    const c = new Container();
    c.label = 'furniture';
    c.position.set(x, y);
    c.zIndex = y;
    const g = new Graphics();
    g.ellipse(0, 4, 16, 5).fill({ color: 0x000000, alpha: 0.15 });
    g.roundRect(-10, -16, 20, 20, 4).fill(this.pal.pot);
    for (const [lx, ly, r] of [[-8, -30, 9], [8, -32, 9], [0, -40, 10], [-3, -24, 8]] as const) g.circle(lx, ly, r).fill(this.pal.plant);
    c.addChild(g);
    this.actors.addChild(c);
  }

  private addDesk(d: { x: number; y: number }, agentId?: string): void {
    const p = this.pal;
    const c = new Container();
    c.label = 'furniture';
    c.position.set(d.x, d.y);
    c.zIndex = d.y;
    const g = new Graphics();
    g.roundRect(-78, -34, 156, 78, 8).fill({ color: 0x000000, alpha: 0.12 }); // 그림자
    g.roundRect(-75, -35, 150, 66, 7).fill(p.deskTop).stroke({ width: 2, color: p.deskEdge });
    g.roundRect(-75, 22, 150, 16, 5).fill(p.desk).stroke({ width: 2, color: p.deskEdge });
    // 모니터(뒷면) + 받침
    g.roundRect(24, -32, 46, 30, 4).fill(p.monitor);
    g.rect(43, -4, 8, 8).fill(shade(p.monitor, 0.15));
    g.roundRect(34, 2, 28, 5, 2).fill(shade(p.monitor, 0.15));
    // 키보드·머그컵·메모
    g.roundRect(-44, -4, 40, 12, 3).fill(shade(p.deskTop, -0.25));
    g.roundRect(-58, -20, 14, 14, 3).fill(0xf6f1e2);
    g.rect(-54, -24, 6, 2).fill(0xf6f1e2);
    g.rect(-10, -26, 18, 14).fill(0xf6e27a);
    c.addChild(g);
    const led = new Graphics();
    led.circle(66, -6, 2.4).fill(p.led);
    led.alpha = 0.25;
    c.addChild(led);
    if (agentId) this.leds.set(agentId, led);
    else c.alpha = 0.55; // 빈 자리
    this.actors.addChild(c);
  }

  /* ───────── 에이전트 ───────── */

  private membersOf(deptId: string): AgentProfile[] {
    return this.agents.filter((a) => departmentOf(a, this.departments) === deptId);
  }

  /** 직원이나 부서가 바뀌면 방을 다시 나누고 자리에 앉힌다 */
  setOffice(agents: AgentProfile[], departments: Department[]): void {
    if (!departments.length) return;
    this.agents = agents;
    this.departments = departments;
    const key = departments.map((d) => `${d.id}:${d.name}:${this.membersOf(d.id).map((a) => a.id).join('.')}`).join('|');
    if (key !== this.layoutKey) {
      this.layoutKey = key;
      const old = this.layout;
      this.layout = computeLayout(departments.map((d) => ({ id: d.id, name: d.name, count: this.membersOf(d.id).length })));
      this.buildRoom();
      this.dog.setLayout(this.layout);
      this.fit();
      if (old.w !== this.layout.w || old.h !== this.layout.h) this.opts.onWorldResize?.(this.layout.w, this.layout.h);
    }
    const seen = new Set<string>();
    let i = 0;
    for (const room of this.layout.rooms) {
      this.membersOf(room.id).forEach((a, k) => {
        seen.add(a.id);
        const seat = seatIn(this.layout, room, k);
        const existing = this.persons.get(a.id);
        if (existing) {
          existing.setAgent(a);
          existing.setSeat(seat);
          return;
        }
        const person = new Person(a, seat, this.pal, this.opts.reducedMotion);
        this.persons.set(a.id, person);
        this.actors.addChild(person.root);
        this.overlays.addChild(person.overlay);
        person.nextWanderAt = 5 + i++ * 4 + Math.random() * 6;
        const rt = this.runtime.get(a.id);
        if (rt) person.setStatus(rt.status, this.t);
      });
    }
    for (const [id, p] of this.persons) {
      if (!seen.has(id)) {
        p.destroy();
        this.persons.delete(id);
      }
    }
    this.order = agents.map((a) => a.id);
    this.applyCards();
  }

  /** 이름표(현재 업무·AI)와 머리 위 건수를 바꾼다 */
  setCards(cards: Record<string, AgentCard>): void {
    this.cards = cards;
    this.applyCards();
  }

  private applyCards(): void {
    for (const c of [...this.plateLayer.children]) c.destroy({ children: true });
    this.plateLayer.removeChildren();
    for (const [id, p] of this.persons) {
      const card = this.cards[id];
      p.setLoad(card?.load);
      this.plateLayer.addChild(this.makePlate(p, card));
    }
  }

  private makePlate(person: Person, card: AgentCard | undefined): Container {
    const p = this.pal;
    const c = new Container();
    c.position.set(person.seat.desk.x, person.seat.desk.y + PLATE_Y);
    const load = card?.load;
    const accent = load?.check ? 0xb4412f : load?.doing ? 0x2f7d4e : p.baseboard;
    c.addChild(new Graphics().roundRect(-PLATE_W / 2, 0, PLATE_W, PLATE_H, 8).fill({ color: p.pill, alpha: 0.97 }).stroke({ width: 2, color: accent }));
    const text = (s: string, size: number, weight: '600' | '800', fill: number) => {
      const t = new Text({ text: s, style: { fontFamily: FONT, fontSize: size, fontWeight: weight, fill } });
      t.resolution = 3;
      return t;
    };
    let nameMax = PLATE_W - 18;
    if (card) {
      const e = text(card.engine, 11, '800', 0xffffff);
      const w = e.width + 10;
      const tag = new Graphics().roundRect(PLATE_W / 2 - w - 6, 5, w, 16, 4).fill(card.engineColor);
      e.position.set(PLATE_W / 2 - w - 1, 6);
      c.addChild(tag, e);
      nameMax -= w + 4;
    }
    const name = text(person.agent.name, 14, '800', p.ink);
    fitText(name, person.agent.name, nameMax);
    name.position.set(-PLATE_W / 2 + 9, 4);
    const sub = load?.title || person.agent.role;
    const title = text(sub, 13, '600', p.ink);
    title.alpha = load?.title ? 1 : 0.7;
    fitText(title, sub, PLATE_W - 18);
    title.position.set(-PLATE_W / 2 + 9, 24);
    c.addChild(name, title);
    return c;
  }

  setRuntime(id: string, rt: AgentRuntime): void {
    this.runtime.set(id, rt);
    this.persons.get(id)?.setStatus(rt.status, this.t);
  }

  speech(id: string, text: string, ttlMs: number): void {
    this.persons.get(id)?.say(text, ttlMs, this.t);
  }

  /** 두 에이전트 사이로 편지(메시지)가 날아간다 */
  envelope(fromId: string, toId: string): void {
    const a = this.persons.get(fromId);
    const b = this.persons.get(toId);
    if (!a || !b || this.opts.reducedMotion) return;
    const g = new Container();
    const e = new Graphics();
    e.roundRect(-10, -7, 20, 14, 2).fill(0xfbf8f0).stroke({ width: 1.2, color: 0x8e6740 });
    e.moveTo(-10, -7).lineTo(0, 1).lineTo(10, -7).stroke({ width: 1.2, color: 0x8e6740 });
    g.addChild(e);
    g.zIndex = 99999;
    this.overlays.addChild(g);
    this.envelopes.push({ g, from: { x: a.x, y: a.y - 70 }, to: { x: b.x, y: b.y - 70 }, t0: this.t, dur: 1.1 });
  }

  setTheme(theme: SceneTheme): void {
    this.pal = PALETTES[theme];
    this.buildRoom();
    for (const p of this.persons.values()) p.setPalette(this.pal);
    this.applyCards();
    // 가구를 다시 만들면 actors의 정렬이 바뀌므로 개 위치 보정
    if (!this.actors.children.includes(this.dog.root)) this.actors.addChild(this.dog.root);
  }

  /* ───────── 카메라·입력 ───────── */

  private resize(): void {
    if (this.destroyed || !this.app?.renderer) return;
    const w = Math.max(200, this.host.clientWidth);
    const h = Math.max(160, this.host.clientHeight);
    this.app.renderer.resize(w, h);
    this.applyCamera();
  }

  private baseScale(): number {
    return Math.min(this.app.screen.width / this.layout.w, this.app.screen.height / this.layout.h);
  }

  private applyCamera(): void {
    const vw = this.app.screen.width;
    const vh = this.app.screen.height;
    const sc = this.baseScale() * this.zoom;
    const ww = this.layout.w * sc;
    const wh = this.layout.h * sc;
    const maxX = Math.max(0, (ww - vw) / 2);
    const maxY = Math.max(0, (wh - vh) / 2);
    this.pan.x = Math.max(-maxX, Math.min(maxX, this.pan.x));
    this.pan.y = Math.max(-maxY, Math.min(maxY, this.pan.y));
    this.world.scale.set(sc);
    this.world.position.set((vw - ww) / 2 + this.pan.x, (vh - wh) / 2 + this.pan.y);
  }

  zoomBy(f: number, cx?: number, cy?: number): void {
    const old = this.zoom;
    this.zoom = Math.max(1, Math.min(3.2, this.zoom * f));
    if (this.zoom === old) return;
    // 포인터 아래 지점이 고정되도록 팬 보정
    const vw = this.app.screen.width;
    const vh = this.app.screen.height;
    const px = (cx ?? vw / 2) - vw / 2;
    const py = (cy ?? vh / 2) - vh / 2;
    const k = this.zoom / old;
    this.pan.x = px - (px - this.pan.x) * k;
    this.pan.y = py - (py - this.pan.y) * k;
    this.applyCamera();
  }

  fit(): void {
    this.zoom = 1;
    this.pan = { x: 0, y: 0 };
    this.applyCamera();
  }

  /** 부서 방을 크게 본다 */
  focusDept(id: string): void {
    const r = this.layout.rooms.find((x) => x.id === id);
    if (!r) return;
    const base = this.baseScale();
    this.zoom = Math.max(1, Math.min(3.2, 0.94 * Math.min(this.app.screen.width / (r.w * base), this.app.screen.height / (r.h * base))));
    const sc = base * this.zoom;
    this.pan = { x: (this.layout.w / 2 - (r.x + r.w / 2)) * sc, y: (this.layout.h / 2 - (r.y + r.h / 2)) * sc };
    this.applyCamera();
  }

  private toWorld(clientX: number, clientY: number): { x: number; y: number } {
    const r = this.app.canvas.getBoundingClientRect();
    return { x: (clientX - r.left - this.world.x) / this.world.scale.x, y: (clientY - r.top - this.world.y) / this.world.scale.y };
  }

  private checkAt(clientX: number, clientY: number): Person | null {
    const w = this.toWorld(clientX, clientY);
    return [...this.persons.values()].find((p) => p.hitCheck(w.x, w.y)) ?? null;
  }

  private personAt(clientX: number, clientY: number): Person | null {
    const w = this.toWorld(clientX, clientY);
    let best: Person | null = null;
    for (const p of this.persons.values()) if (p.hit(w.x, w.y) && (!best || p.y > best.y)) best = p;
    if (best) return best;
    for (const p of this.persons.values()) {
      const d = p.seat.desk;
      if (Math.abs(w.x - d.x) < PLATE_W / 2 && w.y > d.y + PLATE_Y && w.y < d.y + PLATE_Y + PLATE_H) return p;
    }
    return null;
  }

  private bindInput(canvas: HTMLCanvasElement): void {
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = canvas.getBoundingClientRect();
      this.zoomBy(e.deltaY < 0 ? 1.12 : 1 / 1.12, e.clientX - r.left, e.clientY - r.top);
    }, { passive: false });
    canvas.addEventListener('pointerdown', (e) => {
      canvas.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.dragMoved = 0;
      this.lastPinch = 0;
    });
    canvas.addEventListener('pointermove', (e) => {
      const prev = this.pointers.get(e.pointerId);
      if (!prev) {
        canvas.style.cursor = this.checkAt(e.clientX, e.clientY) || this.personAt(e.clientX, e.clientY) ? 'pointer' : 'grab';
        return;
      }
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pointers.size === 2) {
        const [a, b] = [...this.pointers.values()];
        const d = Math.hypot(a!.x - b!.x, a!.y - b!.y);
        if (this.lastPinch) {
          const r = canvas.getBoundingClientRect();
          this.zoomBy(d / this.lastPinch, (a!.x + b!.x) / 2 - r.left, (a!.y + b!.y) / 2 - r.top);
        }
        this.lastPinch = d;
        this.dragMoved += 10;
      } else if (this.pointers.size === 1) {
        const dx = e.clientX - prev.x;
        const dy = e.clientY - prev.y;
        this.dragMoved += Math.abs(dx) + Math.abs(dy);
        if (this.dragMoved > 6 && this.zoom > 1) {
          this.pan.x += dx;
          this.pan.y += dy;
          this.applyCamera();
        }
      }
    });
    const up = (e: PointerEvent) => {
      const had = this.pointers.delete(e.pointerId);
      if (had && this.pointers.size === 0 && this.dragMoved <= 6) {
        const c = this.checkAt(e.clientX, e.clientY);
        const p = c ?? this.personAt(e.clientX, e.clientY);
        if (c) this.opts.onSelectCheck?.(c.agent.id);
        else if (p) this.opts.onSelectAgent(p.agent.id);
      }
      this.lastPinch = 0;
    };
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', (e) => {
      this.pointers.delete(e.pointerId);
      this.lastPinch = 0;
    });
  }

  /* ───────── 프레임 ───────── */

  private update(dt: number): void {
    this.t += dt;
    const t = this.t;
    const { still, reducedMotion } = this.opts;

    // 산책 스케줄: 한 번에 최대 2명, 한가한(idle/done) 에이전트만
    const out = [...this.persons.values()].filter((p) => !p.seated).length;
    let outNow = out;
    if (!still && !reducedMotion) {
      for (const p of this.persons.values()) {
        if (p.seated && p.path.length === 0 && (p.status === 'idle' || p.status === 'done') && t > p.nextWanderAt && outNow < 2) {
          const used = new Set([...this.persons.values()].map((q) => q.pantrySpot));
          const free = this.layout.spots.map((_, i) => i).filter((i) => !used.has(i));
          if (free.length) {
            const idx = free[Math.floor(Math.random() * free.length)]!;
            p.goPantry(this.layout.spots[idx]!, idx, t);
            outNow++;
          }
        }
        if (p.atPantry) {
          if (p.lingerUntil === 0) p.lingerUntil = t + 6 + Math.random() * 7;
          else if (t > p.lingerUntil) p.goSeat();
        }
      }
    }

    for (const p of this.persons.values()) p.update(dt, t);
    this.dog.update(dt, t, still || reducedMotion);

    // 모니터 LED
    this.order.forEach((id) => {
      const st = this.persons.get(id)?.status;
      const led = this.leds.get(id);
      if (led) led.alpha = st === 'working' ? 0.6 + 0.4 * Math.sin(t * 6) : st === 'blocked' ? 0.9 : 0.2;
    });

    // 편지
    this.envelopes = this.envelopes.filter((e) => {
      const k = (t - e.t0) / e.dur;
      if (k >= 1) {
        e.g.destroy({ children: true });
        return false;
      }
      const x = e.from.x + (e.to.x - e.from.x) * k;
      const y = e.from.y + (e.to.y - e.from.y) * k - Math.sin(k * Math.PI) * 60;
      e.g.position.set(x, y);
      e.g.rotation = Math.sin(k * 12) * 0.2;
      e.g.scale.set(0.8 + Math.sin(k * Math.PI) * 0.4);
      return true;
    });

    // 시계 (1초마다)
    if (Math.floor(t) !== Math.floor(t - dt)) this.drawClock();
  }

  private drawClock(): void {
    const d = new Date();
    const m = d.getMinutes() + d.getSeconds() / 60;
    const h = (d.getHours() % 12) + m / 60;
    const hand = (ang: number, len: number, w: number) =>
      this.clockHands.moveTo(0, 0).lineTo(Math.sin(ang) * len, -Math.cos(ang) * len).stroke({ width: w, color: this.pal.ink, cap: 'round' });
    this.clockHands.clear();
    hand((h / 12) * Math.PI * 2, 11, 3);
    hand((m / 60) * Math.PI * 2, 16, 2);
  }

  destroy(): void {
    this.destroyed = true;
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.resizeObs?.disconnect();
    try {
      // true로 부르면 다른 장면이 함께 쓰는 자원까지 지워져, 화면을 빠르게 오갈 때 새 그림이 멈춘다
      this.app?.destroy({ removeView: true }, { children: true });
    } catch {
      /* 이미 정리됨 */
    }
  }
}
