/**
 * 사무실 캐릭터 — 벡터 도형으로 그리며(외부 이미지 없음), 에이전트 상태에 따라 움직인다.
 * 본체(root)는 월드 레이어에서 깊이 정렬되고, 이름표·말풍선·상태 아이콘(overlay)은 맨 위 레이어에 그려진다.
 */
import { Container, Graphics, Text } from 'pixi.js';
import type { AgentProfile, AgentStatus } from '@core/types';
import type { AgentLoad } from '@core/workload';
import { FONT, hex, shade, type Palette, type Seat } from './layout';

const SPEED = 78;
type Pt = { x: number; y: number };

export class Person {
  readonly root = new Container();
  readonly overlay = new Container();
  agent: AgentProfile;
  seat: Seat;
  x: number;
  y: number;
  status: AgentStatus = 'idle';
  seated = true;
  path: Pt[] = [];
  /** 탕비실에 도착한 뒤 머무는 시간(초 단위 시각) */
  lingerUntil = 0;
  pantrySpot = -1;
  nextWanderAt = 0;
  private statusSince = 0;

  private upper = new Container();
  private legL = new Graphics();
  private legR = new Graphics();
  private armL = new Graphics();
  private armR = new Graphics();
  private head = new Container();
  private eyes = new Graphics();
  private phase = 0;
  private nextBlink = 2;

  private pill = new Container();
  private pillText: Text;
  private pillBg = new Graphics();
  private dot = new Graphics();
  private icon = new Graphics();
  private bangText: Text;
  private approveText: Text;
  /** 진행·대기·확인 건수 */
  private counts = new Container();
  private countsKey = '';
  private countsW = 0;
  private checks = 0;
  private bubble = new Container();
  private bubbleBg = new Graphics();
  private bubbleText: Text;
  private bubbleUntil = 0;
  private bubbleVisible = false;

  constructor(
    agent: AgentProfile,
    seat: Seat,
    private pal: Palette,
    private reduced: boolean,
  ) {
    this.agent = agent;
    this.seat = seat;
    this.x = seat.seat.x;
    this.y = seat.seat.y;

    this.pillText = new Text({ text: agent.name, style: { fontFamily: FONT, fontSize: 12, fontWeight: '700', fill: pal.ink } });
    this.pillText.anchor.set(0.5);
    this.pillText.resolution = 2;
    this.pill.addChild(this.pillBg, this.dot, this.pillText);

    this.bangText = new Text({ text: '!', style: { fontFamily: FONT, fontSize: 15, fontWeight: '800', fill: 0xffffff } });
    this.bangText.anchor.set(0.5);
    this.approveText = new Text({ text: '승인', style: { fontFamily: FONT, fontSize: 11, fontWeight: '800', fill: 0x3a2a05 } });
    this.approveText.anchor.set(0.5);
    this.approveText.resolution = 2;

    this.bubbleText = new Text({
      text: '',
      style: { fontFamily: FONT, fontSize: 13, fill: pal.bubbleInk, wordWrap: true, wordWrapWidth: 170, align: 'center', lineHeight: 18 },
    });
    this.bubbleText.anchor.set(0.5);
    this.bubbleText.resolution = 2;
    this.bubble.addChild(this.bubbleBg, this.bubbleText);
    this.bubble.visible = false;

    this.overlay.addChild(this.pill, this.icon, this.bangText, this.approveText, this.counts, this.bubble);
    this.root.addChild(this.upper);
    this.build();
    this.layoutPill();
    this.place();
  }

  /* ───────── 그리기 ───────── */

  setPalette(pal: Palette): void {
    this.pal = pal;
    this.pillText.style.fill = pal.ink;
    this.bubbleText.style.fill = pal.bubbleInk;
    this.layoutPill();
    this.build();
  }

  setAgent(agent: AgentProfile): void {
    const changed = JSON.stringify(agent.avatar) !== JSON.stringify(this.agent.avatar);
    const renamed = agent.name !== this.agent.name;
    this.agent = agent;
    if (renamed) {
      this.pillText.text = agent.name;
      this.layoutPill();
    }
    if (changed) this.build();
  }

  /** 자리를 옮긴다 (부서 이동·방 배치 변경) */
  setSeat(seat: Seat): void {
    const same = seat.seat.x === this.seat.seat.x && seat.seat.y === this.seat.seat.y && seat.corridorY === this.seat.corridorY;
    this.seat = seat;
    if (same) return;
    this.path = [];
    this.pantrySpot = -1;
    this.lingerUntil = 0;
    this.seated = true;
    this.x = seat.seat.x;
    this.y = seat.seat.y;
    this.place();
  }

  /** 머리 위 건수 — 0인 것은 보이지 않는다 */
  setLoad(load: AgentLoad | undefined): void {
    const items: [string, number, number][] = [
      ['진행', load?.doing ?? 0, 0x2f7d4e],
      ['대기', load?.waiting ?? 0, 0x6d6250],
      ['확인', load?.check ?? 0, 0xb4412f],
    ];
    const shown = items.filter(([, n]) => n > 0);
    this.checks = load?.check ?? 0;
    const key = shown.map(([k, n]) => `${k}${n}`).join();
    if (key === this.countsKey) return;
    this.countsKey = key;
    for (const c of [...this.counts.children]) c.destroy({ children: true });
    this.counts.removeChildren();
    let x = 0;
    for (const [label, n, color] of shown) {
      const t = new Text({ text: `${label} ${n}`, style: { fontFamily: FONT, fontSize: 14, fontWeight: '800', fill: 0xffffff } });
      t.resolution = 3;
      const w = t.width + 14;
      const g = new Graphics().roundRect(x, -11, w, 22, 6).fill(color).stroke({ width: 1.5, color: 0xffffff, alpha: 0.85 });
      t.anchor.set(0, 0.5);
      t.position.set(x + 7, 0);
      this.counts.addChild(g, t);
      x += w + 4;
    }
    this.countsW = Math.max(0, x - 4);
    this.counts.pivot.set(this.countsW / 2, 0);
  }

  private layoutPill(): void {
    const w = Math.max(44, this.pillText.width + 26);
    this.pillBg.clear().roundRect(-w / 2, -10, w, 20, 10).fill({ color: this.pal.pill, alpha: 0.92 }).stroke({ width: 1, color: shade(this.pal.ink, 0.5), alpha: 0.35 });
    this.dot.position.set(-w / 2 + 11, 0);
    this.pillText.position.set(6, 0);
  }

  private build(): void {
    for (const c of [...this.root.children]) c.destroy({ children: true });
    this.root.removeChildren();
    this.upper = new Container();
    this.head = new Container();
    this.legL = new Graphics();
    this.legR = new Graphics();
    this.armL = new Graphics();
    this.armR = new Graphics();
    this.eyes = new Graphics();

    const a = this.agent.avatar;
    const skin = hex(a.skin);
    const hair = hex(a.hair);
    const top = hex(a.top);
    const pants = shade(top, -0.55) === top ? 0x333333 : 0x3b4656;
    const dark = 0x2a2220;

    const shadow = new Graphics().ellipse(0, 3, 16, 5).fill({ color: 0x000000, alpha: 0.2 });

    for (const [leg, x] of [[this.legL, -6], [this.legR, 6]] as const) {
      leg.roundRect(-3.2, 0, 6.4, 14, 3).fill(pants);
      leg.roundRect(-4.5, 11, 9, 4.5, 2).fill(0x2f2a28);
      leg.position.set(x, -14);
    }

    const torso = new Graphics();
    torso.roundRect(-12, -40, 24, 28, 9).fill(top);
    torso.roundRect(-12, -22, 24, 10, 6).fill({ color: shade(top, -0.12), alpha: 0.6 });
    torso.rect(-4, -41, 8, 4).fill(skin);

    for (const [arm, x] of [[this.armL, -14], [this.armR, 14]] as const) {
      arm.roundRect(-3.2, -1, 6.4, 17, 3.2).fill(top);
      arm.circle(0, 17, 3.5).fill(skin);
      arm.position.set(x, -37);
    }

    // 머리
    this.head.position.set(0, -53);
    const hairBack = new Graphics();
    if (a.hairStyle === 'long') {
      hairBack.roundRect(-15, -6, 6.5, 30, 3).fill(hair);
      hairBack.roundRect(8.5, -6, 6.5, 30, 3).fill(hair);
      hairBack.ellipse(0, -1, 14.5, 14).fill(hair);
    } else if (a.hairStyle === 'bun') {
      hairBack.circle(0, -17, 6.5).fill(hair);
    }
    const face = new Graphics();
    face.circle(0, 0, 13).fill(skin);
    face.circle(-13, 1.5, 2.6).fill(shade(skin, -0.06));
    face.circle(13, 1.5, 2.6).fill(shade(skin, -0.06));
    face.circle(-8.2, 5.2, 2.3).fill({ color: 0xe88a7a, alpha: 0.28 });
    face.circle(8.2, 5.2, 2.3).fill({ color: 0xe88a7a, alpha: 0.28 });
    face.moveTo(-3, 6).arc(0, 3.4, 3.6, Math.PI * 0.2, Math.PI * 0.8).stroke({ width: 1.4, color: 0x7a3b2e });

    this.eyes.circle(-5, 0.5, 1.9).fill(dark);
    this.eyes.circle(5, 0.5, 1.9).fill(dark);

    const hairFront = new Graphics();
    if (a.hairStyle === 'cap') {
      hairFront.moveTo(-14, -2).arc(0, -2, 14, Math.PI, Math.PI * 2).closePath().fill(0x3f8a63);
      hairFront.roundRect(-9, -5, 25, 4.5, 2.2).fill(shade(0x3f8a63, -0.25));
      hairFront.rect(-13, 0, 3, 5).fill(hair);
      hairFront.rect(10, 0, 3, 5).fill(hair);
    } else if (a.hairStyle === 'curly') {
      for (let k = 0; k <= 7; k++) {
        const ang = Math.PI + (k / 7) * Math.PI;
        hairFront.circle(Math.cos(ang) * 11.5, Math.sin(ang) * 11.5 - 1.5, 5.4).fill(hair);
      }
      hairFront.ellipse(0, -9, 11, 5).fill(hair);
    } else {
      hairFront.moveTo(-14, -2).arc(0, -2, 14, Math.PI, Math.PI * 2).closePath().fill(hair);
      hairFront.roundRect(-13.5, -3, 27, 4.5, 2).fill(hair);
      if (a.hairStyle === 'short') {
        hairFront.rect(-13.5, -2, 4, 8).fill(hair);
        hairFront.rect(9.5, -2, 4, 8).fill(hair);
      }
    }
    this.head.addChild(hairBack, face, this.eyes, hairFront);
    if (a.glasses) {
      const gl = new Graphics();
      gl.circle(-5, 0.8, 4.7).stroke({ width: 1.3, color: 0x2b2b2b });
      gl.circle(5, 0.8, 4.7).stroke({ width: 1.3, color: 0x2b2b2b });
      gl.moveTo(-0.4, 0.8).lineTo(0.4, 0.8).stroke({ width: 1.3, color: 0x2b2b2b });
      this.head.addChild(gl);
    }

    this.upper.addChild(torso, this.armL, this.armR, this.head);
    this.root.addChild(shadow, this.legL, this.legR, this.upper);
    this.dot.clear().circle(0, 0, 4).fill(0x8aa08f);
    this.applyDot();
  }

  /* ───────── 상태 ───────── */

  setStatus(status: AgentStatus, now: number): void {
    if (status === this.status) return;
    this.status = status;
    this.statusSince = now;
    this.applyDot();
    if (status !== 'idle' && status !== 'done' && !this.seated) this.goSeat();
    if (status === 'idle') this.nextWanderAt = now + 8 + Math.random() * 14;
  }

  private applyDot(): void {
    const c: Record<AgentStatus, number> = { idle: 0x8aa08f, working: 0x3fae6e, blocked: 0xd24b3a, awaiting_approval: 0xe0a82e, done: 0x3f8a63 };
    this.dot.clear().circle(0, 0, 4).fill(c[this.status]);
  }

  say(text: string, ttlMs: number, now: number): void {
    if (!text) return;
    this.bubbleText.text = text.length > 44 ? text.slice(0, 43) + '…' : text;
    const w = Math.max(54, this.bubbleText.width + 20);
    const hgt = this.bubbleText.height + 14;
    this.bubbleBg.clear();
    this.bubbleBg.roundRect(-w / 2, -hgt, w, hgt, 10).fill({ color: this.pal.bubble, alpha: 0.97 }).stroke({ width: 1, color: 0x000000, alpha: 0.12 });
    this.bubbleBg.poly([-6, 0, 6, 0, 0, 8]).fill({ color: this.pal.bubble, alpha: 0.97 });
    this.bubbleText.position.set(0, -hgt / 2);
    this.bubble.visible = true;
    this.bubbleVisible = true;
    this.bubbleUntil = now + ttlMs / 1000;
  }

  /* ───────── 이동 ───────── */

  private place(): void {
    this.root.position.set(this.x, this.y);
    this.root.zIndex = this.y;
  }

  goPantry(spot: { x: number; y: number }, idx: number, now: number): void {
    const s = this.seat;
    this.path = [
      { x: s.sideX, y: s.seat.y },
      { x: s.sideX, y: s.corridorY },
      { x: s.loungeX, y: s.corridorY },
      { x: spot.x, y: spot.y },
    ];
    this.seated = false;
    this.pantrySpot = idx;
    this.lingerUntil = 0;
    this.nextWanderAt = now + 20;
  }

  goSeat(): void {
    const s = this.seat;
    // 자리에서 나가 있지 않다면(이미 앉아 있음) 아무것도 하지 않는다
    if (this.seated && this.path.length === 0) return;
    this.path = [
      { x: s.loungeX, y: s.corridorY },
      { x: s.sideX, y: s.corridorY },
      { x: s.sideX, y: s.seat.y },
      { x: s.seat.x, y: s.seat.y },
    ];
    // 이미 통로 위에 있으면 앞쪽 경유지를 건너뛴다
    if (Math.abs(this.y - s.corridorY) < 4 && this.x < s.loungeX) this.path.shift();
    // 아직 방 안이면 옆 통로로 바로 돌아간다
    else if (this.x < s.loungeX && this.y < s.corridorY) this.path.splice(0, 2);
    this.seated = false;
    this.pantrySpot = -1;
    this.lingerUntil = 0;
  }

  get walking(): boolean {
    return this.path.length > 0;
  }
  get atPantry(): boolean {
    return !this.seated && this.path.length === 0 && this.pantrySpot >= 0;
  }

  /* ───────── 프레임 갱신 ───────── */

  update(dt: number, t: number): void {
    // 이동
    let moving = false;
    if (this.path.length > 0) {
      const p = this.path[0]!;
      const dx = p.x - this.x;
      const dy = p.y - this.y;
      const d = Math.hypot(dx, dy);
      const step = SPEED * dt;
      if (d <= step) {
        this.x = p.x;
        this.y = p.y;
        this.path.shift();
        if (this.path.length === 0 && this.pantrySpot < 0) {
          this.seated = true;
          this.x = this.seat.seat.x;
          this.y = this.seat.seat.y;
        }
      } else {
        this.x += (dx / d) * step;
        this.y += (dy / d) * step;
      }
      moving = true;
    }
    this.place();
    if (moving) this.phase += dt * 11;

    const r = this.reduced;
    const sitting = this.seated && !moving;
    const typing = sitting && this.status === 'working';
    const waving = sitting && this.status === 'awaiting_approval';
    const stuck = sitting && this.status === 'blocked';
    const cheering = sitting && this.status === 'done' && t - this.statusSince < 1.6 && !r;

    // 다리·팔·몸
    const swing = moving ? Math.sin(this.phase) : 0;
    this.legL.rotation = swing * 0.7;
    this.legR.rotation = -swing * 0.7;
    let bob = moving ? Math.abs(Math.sin(this.phase)) * 3 : r ? 0 : Math.sin(t * 1.6 + this.seat.index) * 0.6;
    let armL = moving ? -swing * 0.55 : -0.12;
    let armR = moving ? swing * 0.55 : 0.12;
    let headRot = 0;
    if (typing) {
      armL = -0.62 + (r ? 0 : Math.sin(t * 15) * 0.1);
      armR = 0.62 + (r ? 0 : Math.sin(t * 15 + 1.8) * 0.1);
      bob = r ? 0 : Math.sin(t * 3) * 0.5;
    } else if (waving) {
      armR = -2.75 + (r ? 0 : Math.sin(t * 8) * 0.32);
      armL = -0.2;
    } else if (stuck) {
      armL = -0.5;
      armR = 0.5;
      headRot = r ? 0 : Math.sin(t * 11) * 0.1;
      bob = -1;
    } else if (cheering) {
      armL = 2.7;
      armR = -2.7;
      bob = Math.abs(Math.sin((t - this.statusSince) * 9)) * 9;
    }
    this.armL.rotation = armL;
    this.armR.rotation = armR;
    this.head.rotation = headRot;
    this.upper.y = -bob;

    // 눈 깜빡임
    if (t > this.nextBlink) {
      this.eyes.scale.y = 0.12;
      if (t > this.nextBlink + 0.12) {
        this.eyes.scale.y = 1;
        this.nextBlink = t + 2.5 + Math.random() * 3;
      }
    }

    // 오버레이(이름표·말풍선·상태 아이콘)
    this.overlay.position.set(this.x, this.y);
    // 앉아 있을 때 이름은 책상 이름표(scene의 plate)에 있다
    this.pill.visible = !this.seated && Math.hypot(this.x - this.seat.seat.x, this.y - this.seat.seat.y) > 70;
    this.pill.position.set(0, 26);
    const headY = -90 - bob;
    const hasCounts = this.countsKey !== '';
    this.counts.position.set(0, -92);
    if (this.bubbleVisible) {
      const left = this.bubbleUntil - t;
      if (left <= 0) {
        this.bubble.visible = false;
        this.bubbleVisible = false;
      } else this.bubble.alpha = Math.min(1, left / 0.35);
    }
    this.bubble.position.set(0, headY - (hasCounts ? 18 : 0));

    const showIcon = !this.bubbleVisible && !hasCounts;
    this.icon.clear();
    this.bangText.visible = false;
    this.approveText.visible = false;
    if (showIcon) {
      if (this.status === 'working') {
        for (let k = 0; k < 3; k++) {
          const a = r ? 0.9 : 0.35 + 0.65 * Math.max(0, Math.sin(t * 5 - k * 0.9));
          this.icon.circle(-9 + k * 9, headY, 3).fill({ color: 0x3fae6e, alpha: a });
        }
      } else if (this.status === 'blocked') {
        this.icon.circle(0, headY, 11).fill(0xd24b3a);
        this.bangText.visible = true;
        this.bangText.position.set(0, headY);
      } else if (this.status === 'awaiting_approval') {
        this.icon.roundRect(-20, headY - 10, 40, 20, 10).fill(0xf0c04a).stroke({ width: 1.2, color: 0xb98a14 });
        this.approveText.visible = true;
        this.approveText.position.set(0, headY);
      } else if (this.status === 'done' && t - this.statusSince < 4) {
        this.icon.circle(0, headY, 11).fill(0x3f8a63);
        this.icon.moveTo(-5, headY).lineTo(-1.5, headY + 4).lineTo(5.5, headY - 4).stroke({ width: 2.4, color: 0xffffff, cap: 'round', join: 'round' });
      }
    }
  }

  /** 머리 위 건수 표시를 눌렀는지 (확인할 일이 있을 때만) */
  hitCheck(wx: number, wy: number): boolean {
    return this.checks > 0 && Math.abs(wx - this.x) < this.countsW / 2 + 4 && Math.abs(wy - (this.y - 92)) < 14;
  }

  /** 화면 좌표(월드)가 이 캐릭터 위인지 */
  hit(wx: number, wy: number): boolean {
    return Math.abs(wx - this.x) < 22 && wy > this.y - 82 && wy < this.y + 36;
  }

  destroy(): void {
    this.root.destroy({ children: true });
    this.overlay.destroy({ children: true });
  }
}
