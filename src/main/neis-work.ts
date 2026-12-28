/**
 * 나이스(eXBuilder6) 입력 — 복무 신청·상신, 담임 일일출결.
 * 화면 앱 id·컨트롤 id·확인창 문구는 창순기획 gne-work-desk 스킬이 실제 나이스에서 확인한 것을 옮겼다.
 *
 * 안전 장치
 *  - 로그인은 하지 않는다. 이미 로그인된 업무용 크롬 창에서만 움직인다. OTP·추가 인증 창이 뜨면 멈춘다.
 *  - 저장·상신은 화면과 대조를 마친 내용만, 확인표(token)를 받아 한 번만 누른다. 실패해도 다시 누르지 않는다.
 *  - 이미 출결 값이 있는 학생, 마감된 날짜, 예상과 다른 확인창이면 아무것도 저장하지 않고 멈춘다.
 *  - 저장·상신 뒤에는 나이스에서 다시 조회해 확인한다. 확인하지 못하면 '확인하지 못함'이라고 알린다.
 */
import { randomUUID } from 'node:crypto';
import {
  ATTEND_CODES,
  AttendInputSchema,
  LEAVE_KINDS,
  LeaveInputSchema,
  NO_LEAVE,
  attendCells,
  attendLabel,
  type ApprovalLine,
  type AttendCheck,
  type AttendInput,
  type LeaveInput,
  type LeaveState,
} from '../core/neis-work';
import { UserError } from '../core/util';

/** 나이스 화면 하나. body 는 함수 본문이고, 인자는 x 로 들어간다. */
export interface NeisPage {
  run(body: string, arg?: unknown): Promise<unknown>;
  front(): Promise<void>;
}

export interface NeisWorkDeps {
  /** 로그인된 나이스 창을 찾는다. 크롬을 새로 띄우지는 않는다 */
  findPage(): Promise<NeisPage | null>;
  /** 건수만 남기는 활동 기록 (학생 번호·사유는 넘기지 않는다) */
  log?(event: string, detail: string): void;
  sleep?(ms: number): Promise<void>;
  now?(): number;
  today?(): string;
}

const MENU = { leave: 'AMCMC40043', attend: '002001_AMMIS40386' } as const;
const APP = {
  leave: 'edu/ga/srv/mym/mm/srv_mymmm00_m00',
  form: 'edu/ga/srv/mym/mm/srv_mymmm00_p00',
  attend: 'edu/sw/mis/srg/aa/mis_srgaa02_m02',
  draft: 'edu/cm/wam/woa/pm/wam_woapm07_p00',
  lines: 'edu/cm/wam/woa/pm/wam_woapm07_p02',
} as const;
const BAD = ['실패', '오류', '없습니다', '않았', '마감', '불가'];
const TOKEN_LIFE = 15 * 60_000;
const NOT_CONNECTED = "나이스에 로그인된 창을 찾지 못했어요. '학교' 화면에서 나이스를 열어 로그인한 뒤 다시 눌러 주세요.";

/** 저장·상신을 누른 뒤에 난 문제 — 반영됐을 수도 있어 다시 누르면 안 된다 */
class UncertainError extends UserError {}

type Row = { i: number; tot: number; gb: string; v: string[]; raw: unknown[] };

export class NeisWork {
  private busy = false;
  private leave: LeaveState = NO_LEAVE;
  private approvalPressed = false;
  private attend: { token: string; input: AttendInput; at: number } | null = null;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;

  constructor(private readonly deps: NeisWorkDeps) {
    this.sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.now = deps.now ?? Date.now;
  }

  leaveState(): LeaveState {
    return this.leave;
  }

  async connected(): Promise<boolean> {
    return (await this.deps.findPage().catch(() => null)) !== null;
  }

  /** 한 번에 한 가지 일만 — 두 작업이 같은 나이스 화면을 동시에 만지지 않게 */
  private async exclusive<T>(fn: (p: NeisPage) => Promise<T>): Promise<T> {
    if (this.busy) throw new UserError('나이스에서 다른 작업을 하는 중이에요. 끝난 뒤 다시 눌러 주세요.');
    this.busy = true;
    try {
      const p = await this.deps.findPage();
      if (!p) throw new UserError(NOT_CONNECTED);
      return await fn(p);
    } catch (e) {
      if (e instanceof UserError) throw e;
      throw new UserError('나이스 화면이 예상과 달라 멈췄어요. 나이스 창을 확인해 주세요. (화면이 바뀌었거나 창이 닫혔을 수 있어요)');
    } finally {
      this.busy = false;
    }
  }

  /* ───────── 공통 ───────── */

  private async wait<T>(p: NeisPage, body: string, arg: unknown, what: string, seconds = 15): Promise<T> {
    const end = this.now() + seconds * 1000;
    while (this.now() < end) {
      const v = await p.run(body, arg).catch(() => null);
      if (v) return v as T;
      await this.sleep(400);
    }
    throw new UserError(`나이스의 ${what} 응답이 없어요.`);
  }

  private async open(p: NeisPage, app: string, menu: string): Promise<void> {
    if (await p.run('return !!A(x)', app)) return;
    const ok = await p.run(
      `const m=A('app/com/main/Index'); for(const id of ['snavMn','snavMyMn']){const s=m.lookup(id); if(!s) continue;
       const it=s.getItems().find(i=>i.value==x); if(it){s.dispatchEvent(new cpr.events.CItemEvent('item-click',{item:it}));return true}} return false`,
      menu,
    );
    if (!ok) throw new UserError('나이스 메뉴에서 이 화면을 찾지 못했어요. 권한이 없거나 메뉴가 바뀌었을 수 있어요.');
    await this.wait(p, 'return !!A(x)', app, '화면 열기');
    await this.sleep(3000);
  }

  private async dialogs(p: NeisPage): Promise<[string, string][]> {
    return (await p.run(`return cpr.core.Platform.INSTANCE.getAllRunningAppInstances()
      .filter(a=>['app/cmn/alert','app/cmn/confirm'].includes(a.app.id)).map(a=>[a.app.id.split('/').pop(), String(a.lookup('optMsg').value||'')])`)) as [string, string][];
  }

  private async press(p: NeisPage, kind: string, button: 'btnConfirm' | 'btnCancel'): Promise<void> {
    await p.run("A('app/cmn/'+x[0]).lookup(x[1]).click()", [kind, button]);
    await this.sleep(800);
  }

  /* ───────── 복무 ───────── */

  /** 1단계: 신청 창에 값을 채우고 다시 읽는다 (아직 나이스에 저장되지 않는다) */
  async leaveFill(raw: LeaveInput): Promise<LeaveState> {
    const d = LeaveInputSchema.parse(raw);
    return this.exclusive(async (p) => {
      await p.front();
      await this.open(p, APP.leave, MENU.leave);
      if (await p.run('return !!A(x)', APP.form)) throw new UserError('나이스에 신청 창이 이미 열려 있어요. 그 창을 닫고 다시 눌러 주세요.');
      if ((await this.dialogs(p)).length) throw new UserError('나이스에 알림창이 떠 있어요. 확인을 누른 뒤 다시 해 주세요.');
      await p.run("A(x).lookup('btnAply').click()", APP.leave);
      await this.wait(p, "const a=A(x); return !!a&&a.lookup('cmbWorkSittnLclfCd').getItemCount()>1", APP.form, '신청 창');
      await this.sleep(3000);

      for (const [ctl, value, label] of this.leaveValues(d)) {
        const bad = await p.run(
          "const c=A(x[0]).lookup(x[1]); if(!c.enabled||!c.visible) return 'off'; if(c.getItems&&!c.getItems().some(i=>i.value==x[2])) return 'none'; c.value=x[2]; return ''",
          [APP.form, ctl, value],
        );
        if (bad) throw new UserError(`신청 창의 '${label}' 칸에 ${bad === 'off' ? '값을 넣을 수 없어요' : '맞는 선택지가 없어요'}. 승인요청은 누르지 않았어요. 열린 신청 창을 닫거나 직접 마무리해 주세요.`);
        await this.sleep(1200);
        const ds = await this.dialogs(p);
        if (ds.length) throw new UserError(`입력하는 중에 나이스 알림이 떴어요: ${ds.at(-1)![1].slice(0, 80)} (승인요청은 누르지 않았어요)`);
      }
      const got = await this.leaveRead(p);
      if (!this.leaveSame(got.raw, d)) throw new UserError('입력한 값이 나이스 신청 창에 그대로 남지 않았어요. 승인요청은 누르지 않았어요. 신청 창을 확인해 주세요.');
      this.approvalPressed = false;
      this.leave = { stage: 'filled', token: randomUUID(), input: d, view: got.view, lines: [], message: '나이스 신청 창에 채워 두었어요. 아직 신청되지 않았어요.' };
      return this.leave;
    });
  }

  private leaveValues(d: LeaveInput): [string, string, string][] {
    const code = LEAVE_KINDS[d.kind];
    const [fh = '', fm = ''] = d.fromTime.split(':');
    const [th = '', tm = ''] = d.toTime.split(':');
    const all: [string, string, string][] = [
      ['cmbWorkSittnLclfCd', code.slice(0, 3), '근무상황 분류'],
      ['cmbWorkSittnSclfCd', code, '근무상황'],
      ['dtiWorkYmdFrom', d.from.replace(/-/g, ''), '시작일'],
      ['dtiWorkYmdTo', d.to.replace(/-/g, ''), '종료일'],
      ['cmbBgngH', fh, '시작 시'],
      ['cmbBgngM', fm, '시작 분'],
      ['cmbEndH', th, '종료 시'],
      ['cmbEndM', tm, '종료 분'],
      ['ipbWorkSittnRsnCn', d.reason, '사유'],
    ];
    return all.filter(([, v]) => v !== '');
  }

  private async leaveRead(p: NeisPage): Promise<{ view: LeaveState['view']; raw: Record<string, string> }> {
    const r = (await p.run(
      `const a=A(x),c=k=>a.lookup(k),t=k=>c(k)&&c(k).visible?String(c(k).text??c(k).value??''):'',v=k=>String((c(k)||{}).value??'');
       const raw={}; for(const k of ['cmbWorkSittnLclfCd','cmbWorkSittnSclfCd','dtiWorkYmdFrom','dtiWorkYmdTo','cmbBgngH','cmbBgngM','cmbEndH','cmbEndM','ipbWorkSittnRsnCn']) raw[k]=v(k);
       return {raw, view:[['근무상황',t('cmbWorkSittnSclfCd')],['시작',[t('dtiWorkYmdFrom'),t('cmbBgngH'),t('cmbBgngM')].filter(Boolean).join(' ')],['종료',[t('dtiWorkYmdTo'),t('cmbEndH'),t('cmbEndM')].filter(Boolean).join(' ')],
        ['기간',[['nbeWorkSittnDdTtl','일'],['nbeWorkSittnHrTtl','시간'],['nbeWorkSittnMTtl','분']].filter(q=>v(q[0])).map(q=>v(q[0])+q[1]).join(' ')],
        ['사유',t('ipbWorkSittnRsnCn')],['연가 종류',t('cmbAvAplyScCd')]]}`,
      APP.form,
    )) as { raw: Record<string, string>; view: [string, string][] };
    return { raw: r.raw, view: r.view.filter(([, v]) => v.trim()).map(([label, value]) => ({ label, value: value.slice(0, 120) })) };
  }

  private leaveSame(raw: Record<string, string>, d: LeaveInput): boolean {
    return this.leaveValues(d).every(([k, v]) => raw[k] === v);
  }

  private takeLeave(token: string, stage: LeaveState['stage']): LeaveInput {
    if (this.leave.stage !== stage || !this.leave.token || this.leave.token !== token || !this.leave.input) throw new UserError('확인한 신청 내용과 달라요. 처음부터 다시 해 주세요.');
    return this.leave.input;
  }

  private draftOpen(p: NeisPage): Promise<unknown> {
    return p.run("const a=A(x); return !!a&&!!a.lookup('btnDrft').visible&&!!a.lookup('btnDrft').enabled", APP.draft);
  }

  /** 2단계: [승인요청] → 기안문서상신 창 → 내 결재선 목록. 이때 신청서가 나이스에 만들어진다. */
  async leaveRequest(token: string): Promise<LeaveState> {
    const d = this.takeLeave(token, 'filled');
    return this.exclusive(async (p) => {
      await p.front();
      if (!(await this.draftOpen(p))) {
        if (this.approvalPressed) throw new UserError('승인요청은 이미 한 번 눌렀어요. 두 번 신청되지 않도록 다시 누르지 않아요. 나이스 창에서 이어서 해 주세요.');
        if (!(await p.run('return !!A(x)', APP.form)) || !this.leaveSame((await this.leaveRead(p)).raw, d)) throw new UserError('나이스 신청 창이 닫혔거나 내용이 바뀌었어요. 처음부터 다시 해 주세요.');
        await this.pressApproval(p);
      }
      await this.checkDraft(p, d);
      const names = await this.openLines(p);
      const lines: ApprovalLine[] = [];
      for (let i = 0; i < names.length; i++) lines.push({ name: names[i]!, people: (await this.pickLine(p, i)).map(([, role, position, name]) => ({ role: role!, position: position!, name: name! })) });
      await this.closeLines(p);
      this.leave = { ...this.leave, stage: 'requested', lines, message: '신청서가 나이스에 만들어졌어요. 결재선을 골라 상신해 주세요.' };
      return this.leave;
    });
  }

  private async pressApproval(p: NeisPage): Promise<void> {
    this.approvalPressed = true;
    await p.run("A(x).lookup('btnAprvDmnd').click()", APP.form);
    const end = this.now() + 25_000;
    let confirmed = false;
    while (this.now() < end) {
      await this.sleep(500);
      if (await this.draftOpen(p)) return;
      const last = (await this.dialogs(p)).at(-1);
      if (!last) continue;
      const [kind, msg] = last;
      if (kind === 'confirm' && !confirmed && msg.includes('승인요청') && msg.includes('하시겠습니까') && msg.length < 40) {
        confirmed = true;
        await this.press(p, 'confirm', 'btnConfirm');
        continue;
      }
      throw new UserError(`나이스가 확인을 요구해요. 창은 그대로 두었으니 읽고 직접 눌러 주세요: ${msg.slice(0, 200)}`);
    }
    throw new UserError('상신 창이 열리지 않았어요. 나이스 창을 확인해 주세요. (신청서가 이미 만들어졌을 수 있어요)');
  }

  /** 열려 있는 상신 창이 방금 만든 신청 한 건인지 */
  private async checkDraft(p: NeisPage, d: LeaveInput): Promise<void> {
    if (!(await this.draftOpen(p))) throw new UserError('나이스 상신 창이 열려 있지 않아요. 상신하지 않았어요.');
    const h = (await p.run("const v=A(x).getHostProperty('initValue')||{}; return [v.unitWrkCd,(v.drftParam||[]).length]", APP.draft)) as [string, number];
    if (h[0] !== 'SRV' || h[1] !== 1 || !(await p.run('return !!A(x)', APP.form))) throw new UserError('상신 창이 이 신청 한 건의 창인지 확인하지 못해 멈췄어요.');
    if (!this.leaveSame((await this.leaveRead(p)).raw, d)) throw new UserError('상신 창 뒤의 신청 내용이 확인한 내용과 달라 멈췄어요.');
  }

  private async openLines(p: NeisPage): Promise<string[]> {
    if (!(await p.run('return !!A(x)', APP.lines))) await p.run("A(x).lookup('btnSelectMySancr').click()", APP.draft);
    await this.wait(p, "const a=A(x); return !!a&&a.lookup('dsInvlSnclnList').getRowCount()>0", APP.lines, '개인 결재선 목록');
    await this.sleep(1000);
    return (await p.run("const d=A(x).lookup('dsInvlSnclnList'),o=[]; for(let i=0;i<d.getRowCount();i++)o.push(String(d.getValue(i,'snclnNm')).trim()); return o", APP.lines)) as string[];
  }

  private async closeLines(p: NeisPage): Promise<void> {
    await p.run("A(x).lookup('btnCancel').click()", APP.lines);
    await this.sleep(1000);
  }

  private async pickLine(p: NeisPage, i: number): Promise<string[][]> {
    await p.run("const a=A(x[0]); a.lookup('grd3').clearSelection(); a.lookup('dsMain').clearData(); a.lookup('grd3').selectRows([x[1]])", [APP.lines, i]);
    const want = await p.run("return A(x[0]).lookup('dsInvlSnclnList').getValue(x[1],'snclnNo')", [APP.lines, i]);
    await this.sleep(800);
    if (!(await p.run("return A(x).lookup('dsMain').getRowCount()", APP.lines))) await p.run("A(x).lookup('btnSearch').click()", APP.lines);
    await this.wait(p, "const a=A(x[0]); return a.lookup('dmSearch').getValue('snclnNo')==x[1]&&a.lookup('dsMain').getRowCount()>0", [APP.lines, want], '결재선 조회');
    await this.sleep(1000);
    return (await p.run("const d=A(x).lookup('dsMain'),o=[]; for(let i=0;i<d.getRowCount();i++)o.push(['atrzSeqSn','atrzScNm','sancrJbpsNm','sancrUserNm'].map(k=>String(d.getValue(i,k)??''))); return o", APP.lines)) as string[][];
  }

  /** 3단계: 고른 결재선을 지정하고 [상신]을 한 번 누른 뒤 다시 조회한다 */
  async leaveSubmit(token: string, lineName: string): Promise<LeaveState> {
    const d = this.takeLeave(token, 'requested');
    const shown = this.leave.lines.filter((l) => l.name === lineName);
    if (shown.length !== 1) throw new UserError(shown.length ? '같은 이름의 결재선이 여러 개라 고를 수 없어요. 나이스 창에서 직접 상신해 주세요.' : '목록에 없는 결재선이에요.');
    return this.exclusive(async (p) => {
      await p.front();
      await this.checkDraft(p, d);
      const names = await this.openLines(p);
      if (names.filter((n) => n === lineName).length !== 1) {
        await this.closeLines(p);
        throw new UserError('결재선 목록이 바뀌었어요. 상신하지 않았어요.');
      }
      const want = (await this.pickLine(p, names.indexOf(lineName))).map((r) => r[3]!);
      // 선생님이 화면에서 본 결재자와 지금 나이스의 결재자가 같아야 한다
      if (want.join('|') !== shown[0]!.people.map((x) => x.name).join('|')) {
        await this.closeLines(p);
        throw new UserError('결재선의 결재자가 확인한 것과 달라졌어요. 상신하지 않았어요.');
      }
      await p.run("A(x).lookup('btn4').click()", APP.lines);
      await this.sleep(2000);
      if ((await this.dialogs(p)).length || (await p.run('return !!A(x)', APP.lines))) throw new UserError('결재선을 지정한 뒤 확인이 필요한 창이 남아 있어요. 상신하지 않았어요.');
      await this.checkDraft(p, d);
      const got = (await p.run("const d=A(x).lookup('dsSancr'),o=[]; for(let i=1;i<d.getRowCount();i++)o.push([String(d.getValue(i,'userNm')??''),String(d.getValue(i,'workSittnExpr')??'').trim()]); return o", APP.draft)) as [string, string][];
      if (got.map((g) => g[0]).join('|') !== want.join('|')) throw new UserError('지정된 결재자가 고른 결재선과 달라요(대결 등). 상신하지 않았어요.');
      if (got.some((g) => !['', 'null', '겸임', '파견'].includes(g[1]))) throw new UserError('결재자 가운데 부재(근무상황) 표시가 있어요. 상신하지 않았으니 결재선을 확인해 주세요.');

      try {
        await this.pressSubmit(p);
      } catch (e) {
        if (e instanceof UserError && !(e instanceof UncertainError)) throw e;
        this.leave = { ...this.leave, stage: 'submitted', token: null, message: '상신을 눌렀지만 완료를 확인하지 못했어요. 다시 누르지 말고 나이스에서 확인해 주세요.' };
        this.deps.log?.('복무 상신 확인 필요', '상신 뒤 완료를 확인하지 못했습니다.');
        return this.leave;
      }
      const found = await this.leaveVerify(p, d).catch(() => null);
      const message = found?.length ? `상신했어요. 나이스 근무상황목록에서 확인했어요 (상태: ${found.at(-1) || '표시 없음'}).` : '상신 완료 알림은 떴지만 근무상황목록에서 찾지 못했어요. 나이스에서 확인해 주세요.';
      this.leave = { ...this.leave, stage: 'submitted', token: null, message };
      this.deps.log?.('복무 상신', found?.length ? '1건 상신, 목록에서 확인' : '1건 상신, 목록 확인 필요');
      return this.leave;
    });
  }

  private async pressSubmit(p: NeisPage): Promise<void> {
    await p.run("A(x).lookup('btnDrft').click()", APP.draft);
    const end = this.now() + 30_000;
    let confirmed = false;
    while (this.now() < end) {
      await this.sleep(500);
      let last: [string, string] | undefined;
      try {
        last = (await this.dialogs(p)).at(-1);
      } catch {
        throw new UncertainError('화면 연결이 끊겼어요.');
      }
      if (!last) continue;
      const [kind, msg] = last;
      if (kind === 'confirm') {
        if (!confirmed && msg.includes('상신') && msg.includes('하시겠습니까') && msg.length < 40) {
          confirmed = true;
          await this.press(p, 'confirm', 'btnConfirm');
          continue;
        }
        await this.press(p, 'confirm', 'btnCancel');
        throw new UserError(`예상하지 못한 확인창이 떠서 취소했어요: ${msg.slice(0, 120)}`);
      }
      await this.press(p, 'alert', 'btnConfirm');
      if (!confirmed || BAD.some((w) => msg.includes(w))) throw new UserError(`나이스 알림: ${msg.slice(0, 120)}`);
      return;
    }
    throw new UncertainError('상신 완료 알림을 확인하지 못했어요.');
  }

  private async leaveVerify(p: NeisPage, d: LeaveInput): Promise<string[]> {
    const from = d.from.replace(/-/g, '');
    const to = d.to.replace(/-/g, '');
    await p.run("const a=A(x[0]); a.lookup('dtiWorkYmdFrom').value=x[1]; a.lookup('dtiWorkYmdTo').value=x[2]; a.lookup('dsMain').clearData(); a.lookup('btnSearch').click()", [APP.leave, from, to]);
    await this.wait(p, "return A(x).lookup('dsMain').getRowCount()>0", APP.leave, '근무상황목록 조회');
    await this.sleep(1000);
    return (await p.run(
      `const d=A(x[0]).lookup('dsMain'),o=[]; for(let i=0;i<d.getRowCount();i++) if(d.getValue(i,'workSittnSclfCd')==x[1]&&d.getValue(i,'bgngYmd')==x[2]&&d.getValue(i,'endYmd')==x[3]
       &&(!x[4]||String(d.getValue(i,'bgngHm')||'').replace(':','').startsWith(x[4]))) o.push(String(d.getValue(i,'prgStsNm')||'')); return o`,
      [APP.leave, LEAVE_KINDS[d.kind], from, to, d.fromTime.replace(':', '')],
    )) as string[];
  }

  /** 그만두기. 아직 승인요청 전이면 신청 창을 닫고, 뒤라면 나이스에 신청서가 남아 있다고 알린다 */
  async leaveCancel(): Promise<LeaveState> {
    const { stage } = this.leave;
    let message = '';
    if (stage === 'filled' && !this.approvalPressed) {
      await this.exclusive((p) => p.run("const a=A(x); if(a) a.lookup('btnCancel').click()", APP.form)).catch(() => (message = '나이스의 신청 창은 직접 닫아 주세요.'));
    } else if (stage === 'filled' || stage === 'requested') message = '신청서가 나이스에 남아 있을 수 있어요. 필요 없으면 나이스에서 지워 주세요.';
    this.leave = { ...NO_LEAVE, message };
    return this.leave;
  }

  /* ───────── 학생 출결 ───────── */

  /** 1단계: 나이스 출결표를 조회해 넣을 수 있는지 대조한다 (읽기만) */
  async attendCheck(raw: AttendInput): Promise<AttendCheck> {
    const input = AttendInputSchema.parse(raw);
    if (input.day > (this.deps.today?.() ?? localDay())) throw new UserError('앞으로의 날짜에는 출결을 넣을 수 없어요.');
    this.attend = null;
    return this.exclusive(async (p) => {
      await p.front();
      const classLabel = await this.loadDay(p, input);
      this.preflight(await this.rows(p), input);
      this.attend = { token: randomUUID(), input, at: this.now() };
      return { token: this.attend.token, classLabel, day: input.day, items: input.entries.map(attendLabel) };
    });
  }

  /** 2단계: 대조한 내용 그대로 채우고 저장한 뒤 다시 조회해 확인한다 */
  async attendSave(token: string): Promise<{ message: string; verified: boolean }> {
    const plan = this.attend;
    if (!plan || plan.token !== token) throw new UserError('확인한 내용과 달라요. 먼저 [나이스와 대조]를 눌러 주세요.');
    if (this.now() - plan.at > TOKEN_LIFE) throw new UserError('대조한 지 15분이 지났어요. 다시 대조한 뒤 저장해 주세요.');
    this.attend = null; // 한 번만 쓴다
    const { input } = plan;
    return this.exclusive(async (p) => {
      await p.front();
      await this.loadDay(p, input);
      const rows = await this.rows(p);
      this.preflight(rows, input);
      try {
        await this.fillAttend(p, input, rows);
        await this.pressSave(p);
      } catch (e) {
        if (!(e instanceof UncertainError)) {
          await this.discard(p, rows).catch(() => undefined);
          throw e;
        }
      }
      let verified = false;
      try {
        await this.loadDay(p, input);
        const after = await this.rows(p);
        verified = input.entries.every((e) => after[e.no]?.length === 1 && after[e.no]![0]!.gb === e.kind);
      } catch {
        /* 아래에서 확인하지 못했다고 알린다 */
      }
      this.deps.log?.('학생 출결 입력', `${input.day} ${input.entries.length}건 저장, ${verified ? '재조회로 확인' : '확인 필요'}`);
      return verified
        ? { verified, message: `${input.entries.length}건을 저장하고, 다시 조회해 확인했어요.` }
        : { verified, message: '저장을 눌렀지만 반영됐는지 확인하지 못했어요. 다시 저장하지 말고 나이스 출결 화면에서 확인해 주세요.' };
    });
  }

  private async loadDay(p: NeisPage, input: AttendInput): Promise<string> {
    const ymd = input.day.replace(/-/g, '');
    await this.open(p, APP.attend, MENU.attend);
    if (await p.run("const d=A(x).lookup('dsListDdAtte'),S=cpr.data.tabledata.RowState; return d.getRowStatedCount(S.UPDATED)+d.getRowStatedCount(S.INSERTED)>0", APP.attend))
      throw new UserError('나이스 출결 화면에 저장하지 않은 변경이 있어요. 저장하거나 취소한 뒤 다시 눌러 주세요.');
    await p.run("const a=A(x[0]); a.lookup('dsListDdAtte').clearData(); a.lookup('udcswcdti1').getEmbeddedAppInstance().lookup('dtiAtteYmd').value=x[1]; a.lookup('btnSearch').click()", [APP.attend, ymd]);
    try {
      await this.wait(p, "const a=A(x[0]); return a.lookup('dmSearch').getValue('atteYmd')==x[1]&&a.lookup('dsListDdAtte').getRowCount()>0", [APP.attend, ymd], '출결 조회');
    } catch (e) {
      const ds = await this.dialogs(p);
      if (ds.length) throw new UserError(`출결을 조회하는 중에 나이스 알림이 떴어요: ${ds.at(-1)![1].slice(0, 60)}`);
      throw e;
    }
    await this.sleep(2000);
    const s = (await p.run(
      `const a=A(x),t=k=>{try{return String(a.lookup(k).getEmbeddedAppInstance().lookup('cmbUdcAuth').text||'')}catch(e){return ''}};
       return {grade:t('udcswcauth3'),cls:t('udcswcauth4'),day:a.lookup('dmSelectDayAtteFinYn').getValue('atteDdlnYn'),mon:a.lookup('dmSelectMonthAtteFinYn').getValue('atteDdlnYn'),save:!!a.lookup('btnSave').enabled}`,
      APP.attend,
    )) as { grade: string; cls: string; day: string; mon: string; save: boolean };
    if (s.day === 'Y' || s.mon === 'Y') throw new UserError(`${input.day} 출결은 이미 마감됐어요.`);
    if (!s.save) throw new UserError(`${input.day} 출결은 지금 저장할 수 없는 상태예요.`);
    const digits = (t: string) => Number(t.replace(/\D/g, '') || NaN);
    if (input.grade !== null && digits(s.grade) !== input.grade) throw new UserError(`적은 학년(${input.grade})이 나이스 화면의 학급과 달라요.`);
    if (input.classNo !== null && digits(s.cls) !== input.classNo) throw new UserError(`적은 반(${input.classNo})이 나이스 화면의 학급과 달라요.`);
    const g = digits(s.grade);
    const c = digits(s.cls);
    return Number.isNaN(g) || Number.isNaN(c) ? '학급 이름을 읽지 못했어요 — 나이스 창에서 확인하세요' : `${g}학년 ${c}반`;
  }

  /** 번호별 출결 줄. 이름이 담긴 앞쪽 열은 읽지 않는다 */
  private async rows(p: NeisPage): Promise<Record<string, Row[]>> {
    return (await p.run(
      `const d=A(x).lookup('dsListDdAtte'),c=d.getColumnNames(),o={}; for(let i=0;i<d.getRowCount();i++){const k=Number(d.getValue(i,'clsNo'));
       (o[k]=o[k]||[]).push({i,tot:Number(d.getValue(i,'totMax')),gb:d.getValue(i,'chulgyulGb')||'',v:c.slice(5,19).map(n=>d.getValue(i,n)||''),raw:c.slice(5).map(n=>d.getValue(i,n))})} return o`,
      APP.attend,
    )) as Record<string, Row[]>;
  }

  private preflight(rows: Record<string, Row[]>, input: AttendInput): void {
    for (const e of input.entries) {
      const r = rows[e.no] ?? [];
      if (r.length !== 1) throw new UserError(r.length ? `${e.no}번 학생이 나이스 화면에 ${r.length}명이에요.` : `${e.no}번 학생이 나이스 화면에 없어요.`);
      if (r[0]!.v.some(Boolean)) throw new UserError(`${e.no}번에는 이미 출결 값이 있어요. 덮어쓰지 않으니 나이스에서 직접 고쳐 주세요.`);
      const c = attendCells(e.kind, e.periods, r[0]!.tot);
      if (typeof c === 'string') throw new UserError(`${e.no}번: ${c}`);
    }
  }

  /** 화면의 '출결구분 고르기 → 칸 누르기' 순서를 그대로 따른다 (아직 저장 아님) */
  private async fillAttend(p: NeisPage, input: AttendInput, rows: Record<string, Row[]>): Promise<void> {
    for (const e of input.entries) {
      const r = rows[e.no]![0]!;
      await p.run(
        `const a=A(x.app),g=a.lookup('grdMain'); a.lookup('rdbClear').value='N'; a.lookup('cmbAtteScCd').value=x.code; a.lookup('atteRmkCnSlot').value=x.reason;
         for(const ci of x.cells){ g.selectRows([x.i]); g.dispatchEvent(new cpr.events.CGridMouseEvent('cell-click',{rowIndex:x.i,cellIndex:ci})); }`,
        { app: APP.attend, code: ATTEND_CODES[e.kind], reason: e.reason, cells: attendCells(e.kind, e.periods, r.tot), i: r.i },
      );
    }
    const now = await this.rows(p);
    for (const e of input.entries) {
      const n = now[e.no]![0]!;
      if (n.gb !== e.kind || !n.v.includes('/') || (e.reason && n.v[13] !== e.reason)) throw new UserError(`${e.no}번에 넣은 값이 나이스 화면에 예상대로 나타나지 않아 되돌렸어요. 저장하지 않았어요.`);
    }
    const changed = (await p.run("const d=A(x).lookup('dsListDdAtte'),o=[]; for(let i=0;i<d.getRowCount();i++) if(d.getRowState(i)!=cpr.data.tabledata.RowState.UNCHANGED) o.push(Number(d.getValue(i,'clsNo'))); return o", APP.attend)) as number[];
    const sort = (a: number[]) => [...a].sort((x, y) => x - y).join();
    if (sort(changed) !== sort(input.entries.map((e) => e.no))) throw new UserError('적지 않은 학생의 값이 바뀌어 되돌렸어요. 저장하지 않았어요.');
  }

  private async discard(p: NeisPage, rows: Record<string, Row[]>): Promise<void> {
    await p.run(
      `const a=A(x[0]),d=a.lookup('dsListDdAtte'),c=d.getColumnNames().slice(5); Object.values(x[1]).flat().forEach(r=>c.forEach((k,j)=>{if(d.getValue(r.i,k)!==r.raw[j]) d.setValue(r.i,k,r.raw[j])}));
       d.setRowStateAll(cpr.data.tabledata.RowState.UNCHANGED); a.lookup('cmbAtteScCd').value=''; a.lookup('atteRmkCnSlot').value=''`,
      [APP.attend, rows],
    );
  }

  private async pressSave(p: NeisPage): Promise<void> {
    if ((await this.dialogs(p)).length) throw new UserError('나이스에 다른 알림창이 떠 있어 저장하지 않았어요.');
    await p.run("A(x).lookup('btnSave').click()", APP.attend);
    const end = this.now() + 25_000;
    let confirmed = false;
    while (this.now() < end) {
      await this.sleep(500);
      let last: [string, string] | undefined;
      try {
        last = (await this.dialogs(p)).at(-1);
      } catch {
        throw new UncertainError('화면 연결이 끊겼어요.');
      }
      if (!last) continue;
      const [kind, msg] = last;
      if (kind === 'confirm') {
        if (!confirmed && msg.includes('저장하시겠습니까')&& !msg.includes('그래도')) {
          confirmed = true;
          await this.press(p, 'confirm', 'btnConfirm');
          continue;
        }
        await this.press(p, 'confirm', 'btnCancel');
        throw new UserError(`예상하지 못한 확인창이 떠서 취소했어요. 저장하지 않았어요: ${msg.slice(0, 80)}`);
      }
      await this.press(p, 'alert', 'btnConfirm');
      if (BAD.some((w) => msg.includes(w))) throw new UserError(`나이스가 저장하지 않았거나 확인이 필요해요: ${msg.slice(0, 80)}`);
      return;
    }
    throw new UncertainError('저장 완료 알림을 확인하지 못했어요.');
  }
}

export function localDay(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
