import { describe, expect, it } from 'vitest';
import { DEFAULT_TIMEOUTS, LoginConfigSchema, certNameFromFile, isAllowedSiteUrl, regionByOffice, runLogin, siteUrls, type LoginContext } from '../src/core/site-login';
import { FAST, FakePage } from './helpers/fake-page';

const ctxOf = (getPassword: () => string | undefined = () => 'pw-1234'): LoginContext => ({ region: 'gne', certName: '홍길동', getPassword });
const hooks = () => { const msgs: string[] = []; return { msgs, progress: (m: string) => msgs.push(m) }; };

describe('주소 허용 목록', () => {
  it('끝부분이 허용 도메인과 일치하고 https 일 때만 통과한다', () => {
    for (const ok of ['https://gne.eduptl.kr', 'https://klef.gne.go.kr/', 'https://gne.neis.go.kr/jsp/main.jsp', 'https://idp1-gne.neis.go.kr:9443/x', 'https://gne.edmgr.kr/taskPotlMain', 'https://klef.gbe.kr/']) {
      expect(isAllowedSiteUrl(ok), ok).toBe(true);
    }
    for (const bad of ['http://gne.eduptl.kr', 'https://gne.neis.go.kr.evil.example/', 'https://evil.example/?u=gne.eduptl.kr', 'https://evil-eduptl.kr', 'https://user:pw@gne.eduptl.kr', 'https://gne.eduptl.kr:8443', 'file:///C:/a.html', 'javascript:alert(1)', 'not a url', 'https://go.kr.evil.com']) {
      expect(isAllowedSiteUrl(bad), bad).toBe(false);
    }
  });

  it('지역별 주소와 교육청 코드', () => {
    expect(siteUrls('gne')).toMatchObject({ portal: 'https://gne.eduptl.kr/', edufineMain: 'https://klef.gne.go.kr/keris_ui/main.do', neis: 'https://gne.neis.go.kr/' });
    expect(siteUrls('gbe').edufine).toBe('https://klef.gbe.kr/');
    expect(regionByOffice('S10')).toBe('gne');
    expect(regionByOffice('X99')).toBeUndefined();
    for (const r of ['sen', 'pen', 'dge', 'ice', 'gen', 'dje', 'use', 'sje', 'goe', 'gwe', 'cbe', 'cne', 'jbe', 'jne', 'gbe', 'gne', 'jje'] as const) {
      expect(Object.values(siteUrls(r)).every(isAllowedSiteUrl), r).toBe(true);
    }
  });

  it('설정 검증과 인증서 파일 이름', () => {
    expect(LoginConfigSchema.safeParse({ region: 'gne', certName: '홍길동' }).success).toBe(true);
    expect(LoginConfigSchema.safeParse({ region: 'xxx', certName: '홍길동' }).success).toBe(false);
    expect(LoginConfigSchema.safeParse({ region: 'gne', certName: '<script>' }).success).toBe(false);
    expect(LoginConfigSchema.safeParse({ region: 'gne', certName: '홍길동', password: 'x' }).success).toBe(false);
    expect(certNameFromFile('865홍길동001_sig.cer')).toBe('홍길동');
    expect(certNameFromFile('readme.txt')).toBeNull();
  });
});

describe('runLogin', () => {
  it('업무포털: 버튼 → 인증서 칸 → 암호 한 번 → 완료', async () => {
    const p = new FakePage();
    let asked = 0;
    const h = hooks();
    const r = await runLogin(p, 'portal', ctxOf(() => (asked++, 'pw-1234')), h, FAST);
    expect(r.state).toBe('done');
    expect(p.typed).toEqual(['pw-1234']);
    expect(asked).toBe(1);
    expect(p.log).toEqual(['goto https://gne.eduptl.kr/', 'click button', 'click cell', 'focus', 'type', 'enter']);
    expect(h.msgs.join('|')).not.toContain('pw-1234');
    expect(JSON.stringify(r)).not.toContain('pw-1234');
  });

  it('입력칸에 들어간 글자 수가 다르면 제출하지 않고 칸을 비운다', async () => {
    const p = new FakePage();
    p.typedLoss = 2;
    const r = await runLogin(p, 'portal', ctxOf(), hooks(), FAST);
    expect(r.state).toBe('manual');
    expect(r.message).toMatch(/제출하지 않았/);
    expect(p.log).not.toContain('enter');
    expect(p.cleared).toBe(1);
  });

  it('첫 클릭이 무시돼 인증서 창이 안 뜨면 버튼을 한 번 더 누른다 (암호는 한 번)', async () => {
    const p = new FakePage();
    p.ignoreClicks = 1;
    const r = await runLogin(p, 'portal', ctxOf(), hooks(), FAST);
    expect(r.state).toBe('done');
    expect(p.log.filter((x) => x === 'click button')).toHaveLength(2);
    expect(p.typed).toHaveLength(1);
  });

  it('이미 로그인된 상태면 암호를 넣지 않는다', async () => {
    const p = new FakePage();
    p.startUrl = 'https://gne.eduptl.kr/main.html';
    const r = await runLogin(p, 'portal', ctxOf(), hooks(), FAST);
    expect(r).toMatchObject({ state: 'done' });
    expect(p.typed).toEqual([]);
  });

  it('인증서 프로그램이 없어 암호칸이 안 뜨면 사람에게 넘긴다 (암호 미입력)', async () => {
    const p = new FakePage();
    p.pwAfter = Infinity;
    const r = await runLogin(p, 'portal', ctxOf(), hooks(), FAST);
    expect(r.state).toBe('manual');
    expect(r.message).toMatch(/KCaseAgent/);
    expect(p.typed).toEqual([]);
  });

  it('인증서 칸이 없으면 사람에게 넘기고 암호는 꺼내지 않는다', async () => {
    const p = new FakePage();
    p.hasCell = false;
    let asked = 0;
    const r = await runLogin(p, 'portal', ctxOf(() => (asked++, 'x')), hooks(), FAST);
    expect(r.state).toBe('manual');
    expect(asked).toBe(0);
    expect(p.typed).toEqual([]);
  });

  it('저장된 암호가 없으면 입력하지 않고 사람에게 넘긴다', async () => {
    const p = new FakePage();
    const r = await runLogin(p, 'portal', ctxOf(() => undefined), hooks(), FAST);
    expect(r.state).toBe('manual');
    expect(p.log).not.toContain('type');
  });

  it('허용되지 않은 주소면 버튼도 누르지 않고 암호도 넣지 않는다', async () => {
    const p = new FakePage();
    p.startUrl = 'https://gne.eduptl.kr.evil.example/';
    let asked = 0;
    const r = await runLogin(p, 'portal', ctxOf(() => (asked++, 'x')), hooks(), FAST);
    expect(r.state).toBe('manual');
    expect(asked).toBe(0);
    expect(p.log.filter((l) => l.startsWith('click'))).toEqual([]);
  });

  it('암호 오류 알림이 보이면 다시 시도하지 않는다', async () => {
    const p = new FakePage();
    p.afterEnter = 'badpw';
    const r = await runLogin(p, 'portal', ctxOf(), hooks(), FAST);
    expect(r).toMatchObject({ state: 'failed', badPassword: true });
    expect(p.typed).toHaveLength(1);
  });

  it('로그인 결과를 확인하지 못하면 manual 로 두고 창을 닫지 않는다', async () => {
    const p = new FakePage();
    p.afterEnter = 'nothing';
    const r = await runLogin(p, 'portal', ctxOf(), hooks(), FAST);
    expect(r.state).toBe('manual');
    expect(p.typed).toHaveLength(1);
  });

  it('창이 닫히면 failed', async () => {
    const p = new FakePage();
    p.afterEnter = 'nothing';
    const origSleep = p.sleep.bind(p);
    p.sleep = async (ms) => { await origSleep(ms); if (p.log.includes('enter')) p.isClosed = true; };
    const r = await runLogin(p, 'portal', ctxOf(), hooks(), FAST);
    expect(r.state).toBe('failed');
  });

  it('에듀파인: 포털 로그인 뒤 klef 주소로 이동', async () => {
    const p = new FakePage();
    const origGoto = p.goto.bind(p);
    p.goto = async (u) => { await origGoto(u); if (u.includes('klef')) p.current = u; };
    const r = await runLogin(p, 'edufine', ctxOf(), hooks(), FAST);
    expect(r).toMatchObject({ state: 'done', message: '에듀파인을 열었어요.' });
    expect(p.log.filter((l) => l.startsWith('goto'))).toEqual(['goto https://gne.eduptl.kr/', 'goto https://klef.gne.go.kr/keris_ui/main.do']);
    expect(p.typed).toHaveLength(1);
  });

  it('나이스: 자기 주소에서 [인증서 로그인]', async () => {
    const p = new FakePage();
    const r = await runLogin(p, 'neis', ctxOf(), hooks(), FAST);
    expect(r.state).toBe('done');
    expect(p.log[0]).toBe('goto https://gne.neis.go.kr/');
  });

  it('교데통: 포털 로그인 → 메뉴 → 새 창 (이미 로그인된 새 창이면 암호는 한 번만)', async () => {
    const p = new FakePage();
    const r = await runLogin(p, 'gyodetong', ctxOf(), hooks(), FAST);
    expect(r).toMatchObject({ state: 'done', message: '교데통을 열었어요.' });
    expect(p.typed).toHaveLength(1);
  });

  it('교데통 새 창이 다시 로그인을 요구하면 한 번 더 (총 두 번까지)', async () => {
    const p = new FakePage();
    p.gyoNeedsLogin = true;
    const r = await runLogin(p, 'gyodetong', ctxOf(), hooks(), FAST);
    expect(r).toMatchObject({ state: 'done', message: '교데통에 로그인했어요.' });
    expect(p.typed).toHaveLength(2);
  });

  it('교데통 메뉴나 새 창을 못 찾으면 manual', async () => {
    const a = new FakePage();
    a.menuVisible = false;
    expect((await runLogin(a, 'gyodetong', ctxOf(), hooks(), FAST)).state).toBe('manual');
    const b = new FakePage();
    b.popupHost = null;
    const r = await runLogin(b, 'gyodetong', ctxOf(), hooks(), FAST);
    expect(r.state).toBe('manual');
    expect(b.typed).toHaveLength(1);
  });

  it('기본 대기 시간은 사람이 느끼기에 합리적인 범위', () => {
    expect(DEFAULT_TIMEOUTS.button).toBeGreaterThanOrEqual(20_000);
    expect(DEFAULT_TIMEOUTS.loggedIn).toBeLessThanOrEqual(120_000);
  });
});
