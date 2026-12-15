/**
 * 사무실 장면 (Pixi.js v8, 2D 벡터).
 * - 외부 이미지·폰트 파일 없이 도형으로 그린다 (원본 아트, 저작권 문제 없음).
 * - 에이전트 상태(working/blocked/awaiting_approval/done/idle)에 따라 캐릭터가 움직인다.
 * - 접근성: 같은 정보를 HTML 명단(RosterBar)으로도 제공하므로 캔버스는 보조 시각화이다.
 */
import 'pixi.js/unsafe-eval'; // CSP에서 'unsafe-eval' 없이 동작하도록 (셰이더 동기화 코드를 정적으로 제공)
import { Application, Container, Graphics } from 'pixi.js';
import type { AgentProfile, AgentRuntime } from '@core/types';
import {
  BOTTOM_AISLE_Y,
  CORRIDOR_Y,
  PALETTES,
  PANTRY_SPOTS,
  WORLD,
  ROWS,
  seatFor,
  setWorldFor,
  shade,
  type Palette,
  type SceneTheme,
} from './layout';
import { Person } from './person';

export interface SceneOptions {
  theme: SceneTheme;
  reducedMotion: boolean;
  /** 장면을 고정한다(자동 산책 없음) — 스크린샷·테스트용 */
  still: boolean;
  onSelectAgent(id: string): void;
  /** 책상 줄이 늘거나 줄어 사무실 크기가 바뀌었다 */
  onWorldResize?(w: number, h: number): void;
}

interface Envelope {
  g: Container;
  from: { x: number; y: number };
  to: { x: number; y: number };
  t0: number;
  dur: number;
}

class Dog {
  readonly root = new Container();
  x = 640;
  y = BOTTOM_AISLE_Y;
  private tx = 640;
  private ty = BOTTOM_AISLE_Y;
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

  update(dt: number, t: number, still: boolean): void {
    if (!still && t > this.restUntil) {
      const d = Math.hypot(this.tx - this.x, this.ty - this.y);
      if (d < 3) {
        this.restUntil = t + 3 + Math.random() * 7;
        const onCorridor = Math.random() < 0.5;
        this.ty = onCorridor ? CORRIDOR_Y + (Math.random() * 20 - 10) : BOTTOM_AISLE_Y + (Math.random() * 20 - 10);
        this.tx = 90 + Math.random() * 860;
      } else {
        const sp = 46 * dt;
        this.x += ((this.tx - this.x) / d) * Math.min(sp, d);
        this.y += ((this.ty - this.y) / d) * Math.min(sp, d);
        this.body.scale.x = this.tx < this.x ? -1 : 1;
        this.body.y = -Math.abs(Math.sin(t * 12)) * 1.5;
      }
    }
    this.tail.rotation = Math.sin(t * 9) * 0.5;
    this.root.position.set(this.x, this.y);
    this.root.zIndex = this.y;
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
  private dog = new Dog();
  private envelopes: Envelope[] = [];
  private ledByDesk: Graphics[] = [];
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
      this.app.destroy(true);
      return;
    }
    const canvas = this.app.canvas;
    canvas.style.touchAction = 'none';
    canvas.style.display = 'block';
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', '교무실 장면: 에이전트들이 책상에서 일하고 탕비실을 오갑니다. 같은 정보는 아래 명단에서도 볼 수 있습니다.');
    this.host.appendChild(canvas);

    this.actors.sortableChildren = true;
    this.world.addChild(this.roomLayer, this.actors, this.overlays);
    this.app.stage.addChild(this.world);
    this.buildRoom();
    this.actors.addChild(this.dog.root);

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
    for (const c of [...this.roomLayer.children]) c.destroy({ children: true });
    this.roomLayer.removeChildren();
    this.ledByDesk = [];
    // 데스크 위 LED를 담당하는 그래픽은 actors에 올라가므로 정리
    for (const c of [...this.actors.children]) if (c.label === 'furniture') c.destroy({ children: true });

    const W = WORLD.w;
    const H = WORLD.h;
    const g = new Graphics();
    // 벽
    g.rect(0, 0, W, 120).fill(p.wall);
    g.rect(0, 100, W, 20).fill(p.wallShade);
    g.rect(0, 118, W, 6).fill(p.baseboard);
    // 바닥 (체커 타일)
    for (let y = 124, r = 0; y < H; y += 44, r++) {
      for (let x = 0, c = 0; x < W; x += 52, c++) g.rect(x, y, 52, 44).fill((r + c) % 2 ? p.floorA : p.floorB);
    }
    // 러그(탕비실)
    g.roundRect(790, 380, 240, 270, 18).fill(p.rug).stroke({ width: 4, color: p.rugEdge });
    // 창문 3개
    for (const x of [90, 380, 670]) {
      g.roundRect(x, 18, 150, 72, 6).fill(p.frame);
      g.rect(x + 8, 26, 134, 56).fill(p.sky);
      g.rect(x + 74, 26, 3, 56).fill(p.frame);
      if (p.night) {
        for (const [sx, sy] of [[18, 10], [50, 30], [100, 14], [120, 36], [36, 40]] as const) g.circle(x + 8 + sx, 26 + sy, 1.6).fill(0xf6f1c0);
      } else {
        g.circle(x + 40, 48, 10).fill({ color: 0xffffff, alpha: 0.7 });
        g.circle(x + 54, 50, 8).fill({ color: 0xffffff, alpha: 0.7 });
      }
    }
    // 게시판
    g.roundRect(900, 20, 110, 76, 5).fill(p.frame);
    g.rect(906, 26, 98, 64).fill(p.cork);
    const notes: [number, number, number][] = [[912, 32, 0xf6e27a], [948, 36, 0xa7d8b0], [978, 32, 0xf2b6a6], [920, 62, 0xb7d3f2], [958, 64, 0xf6e27a]];
    for (const [nx, ny, c] of notes) g.rect(nx, ny, 22, 22).fill(c);
    this.roomLayer.addChild(g);

    // 시계
    const clock = new Graphics();
    clock.circle(0, 0, 22).fill(p.frame).stroke({ width: 3, color: p.baseboard });
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      clock.moveTo(Math.sin(a) * 17, -Math.cos(a) * 17).lineTo(Math.sin(a) * 20, -Math.cos(a) * 20).stroke({ width: 1.5, color: p.ink });
    }
    clock.position.set(865, 56);
    this.clockHands = new Graphics();
    this.clockHands.position.set(865, 56);
    this.roomLayer.addChild(clock, this.clockHands);

    // 탕비실 가구 (카운터·커피머신·정수기·테이블)
    const pantry = new Graphics();
    pantry.roundRect(800, 128, 220, 56, 8).fill(p.counter);
    pantry.roundRect(800, 128, 220, 14, 6).fill(shade(p.counter, 0.18));
    pantry.roundRect(830, 100, 40, 34, 5).fill(p.appliance);
    pantry.rect(842, 112, 16, 6).fill(0x101815);
    pantry.circle(850, 126, 3).fill(0xd24b3a);
    pantry.roundRect(910, 140, 70, 28, 5).fill(shade(p.counter, -0.1)); // 싱크
    pantry.roundRect(918, 146, 54, 16, 4).fill(shade(p.appliance, -0.2));
    pantry.roundRect(784, 250, 26, 66, 6).fill(0xdfe9ee); // 정수기
    pantry.roundRect(788, 224, 18, 30, 6).fill({ color: 0x8cc4e6, alpha: 0.8 });
    pantry.roundRect(790, 270, 14, 8, 2).fill(0x3a6a8a);
    this.roomLayer.addChild(pantry);
    // 탕비실 원형 테이블
    const table = new Container();
    table.label = 'furniture';
    table.position.set(905, 478);
    table.zIndex = 478;
    const tg = new Graphics();
    tg.ellipse(0, 24, 40, 12).fill({ color: 0x000000, alpha: 0.15 });
    tg.rect(-5, -4, 10, 26).fill(p.deskEdge);
    tg.ellipse(0, -6, 44, 17).fill(p.deskTop).stroke({ width: 2, color: p.deskEdge });
    tg.roundRect(-9, -16, 18, 12, 3).fill(0xf6f1e2);
    tg.ellipse(0, -12, 7, 3).fill(0x6b4a2f);
    table.addChild(tg);
    this.actors.addChild(table);

    // 화분
    for (const [x, y] of [[40, 160], [1000, H - 40], [760, 330], [40, H - 80]] as const) this.addPlant(x, y);

    // 책상 — 줄 수만큼 (한 줄 3개)
    for (let i = 0; i < ROWS.length * 3; i++) this.addDesk(i);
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

  private addDesk(i: number): void {
    const s = seatFor(i);
    const p = this.pal;
    const c = new Container();
    c.label = 'furniture';
    c.position.set(s.desk.x, s.desk.y);
    c.zIndex = s.desk.y;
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
    this.ledByDesk[i] = led;
    this.actors.addChild(c);
  }

  /* ───────── 에이전트 ───────── */

  /** 책상 번호 — 이미 앉은 사람은 그대로 두고, 새 사람은 비어 있는 가장 앞 자리에 앉힌다 */
  private seatIndex = new Map<string, number>();

  setAgents(agents: AgentProfile[]): void {
    const ids = new Set(agents.map((a) => a.id));
    for (const id of [...this.seatIndex.keys()]) if (!ids.has(id)) this.seatIndex.delete(id);
    const taken = new Set(this.seatIndex.values());
    for (const a of agents) {
      if (this.seatIndex.has(a.id)) continue;
      let k = 0;
      while (taken.has(k)) k++;
      this.seatIndex.set(a.id, k);
      taken.add(k);
    }
    const need = Math.max(agents.length, ...[...this.seatIndex.values()].map((k) => k + 1), 0);
    if (setWorldFor(need)) {
      this.buildRoom();
      this.applyCamera();
      this.opts.onWorldResize?.(WORLD.w, WORLD.h);
      if (!this.actors.children.includes(this.dog.root)) this.actors.addChild(this.dog.root);
    }
    const seen = new Set<string>();
    agents.forEach((a, i) => {
      seen.add(a.id);
      const existing = this.persons.get(a.id);
      if (existing) {
        existing.setAgent(a);
      } else {
        const person = new Person(a, seatFor(this.seatIndex.get(a.id) ?? i), this.pal, this.opts.reducedMotion);
        this.persons.set(a.id, person);
        this.actors.addChild(person.root);
        this.overlays.addChild(person.overlay);
        person.nextWanderAt = 5 + i * 4 + Math.random() * 6;
        const rt = this.runtime.get(a.id);
        if (rt) person.setStatus(rt.status, this.t);
      }
    });
    for (const [id, p] of this.persons) {
      if (!seen.has(id)) {
        p.destroy();
        this.persons.delete(id);
      }
    }
    this.order = agents.map((a) => a.id);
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
    return Math.min(this.app.screen.width / WORLD.w, this.app.screen.height / WORLD.h);
  }

  private applyCamera(): void {
    const vw = this.app.screen.width;
    const vh = this.app.screen.height;
    const sc = this.baseScale() * this.zoom;
    const ww = WORLD.w * sc;
    const wh = WORLD.h * sc;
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

  private toWorld(clientX: number, clientY: number): { x: number; y: number } {
    const r = this.app.canvas.getBoundingClientRect();
    return { x: (clientX - r.left - this.world.x) / this.world.scale.x, y: (clientY - r.top - this.world.y) / this.world.scale.y };
  }

  private personAt(clientX: number, clientY: number): Person | null {
    const w = this.toWorld(clientX, clientY);
    let best: Person | null = null;
    for (const p of this.persons.values()) if (p.hit(w.x, w.y) && (!best || p.y > best.y)) best = p;
    return best;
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
        canvas.style.cursor = this.personAt(e.clientX, e.clientY) ? 'pointer' : 'grab';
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
        const p = this.personAt(e.clientX, e.clientY);
        if (p) this.opts.onSelectAgent(p.agent.id);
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
          const free = PANTRY_SPOTS.map((_, i) => i).filter((i) => !used.has(i));
          if (free.length) {
            const idx = free[Math.floor(Math.random() * free.length)]!;
            p.goPantry(PANTRY_SPOTS[idx]!, idx, t);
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
    this.order.forEach((id, i) => {
      const st = this.persons.get(id)?.status;
      const led = this.ledByDesk[i];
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
      this.app?.destroy(true, { children: true });
    } catch {
      /* 이미 정리됨 */
    }
  }
}
