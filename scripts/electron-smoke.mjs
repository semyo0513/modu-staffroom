/**
 * Electron 스모크 테스트 — 실제 앱을 띄워(원격 디버깅 포트) 화면이 뜨는지, preload 브리지·IPC·보안 설정이 동작하는지 확인한다.
 * 사용: xvfb-run -a node scripts/electron-smoke.mjs   (Electron 실행 파일 필요)
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import puppeteer from 'puppeteer-core';

const require = createRequire(import.meta.url);
const electronPath = require('electron');
const home = mkdtempSync(join(tmpdir(), 'staffroom-smoke-'));
const port = 9333;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, extra = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`);
};

const child = spawn(electronPath, ['--no-sandbox', '--disable-gpu', '--use-gl=swiftshader', `--remote-debugging-port=${port}`, '.'], {
  cwd: process.cwd(),
  env: { ...process.env, HOME: home, XDG_CONFIG_HOME: join(home, 'cfg'), XDG_DOCUMENTS_DIR: join(home, 'Documents') },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let log = '';
child.stdout.on('data', (d) => (log += d));
child.stderr.on('data', (d) => (log += d));

let browser;
try {
  for (let i = 0; i < 60 && !browser; i++) {
    await sleep(500);
    try {
      browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${port}`, defaultViewport: null });
    } catch {
      /* 아직 안 떴음 */
    }
  }
  check('앱 프로세스가 떠서 디버그 포트에 연결됨', !!browser);
  if (!browser) throw new Error('연결 실패');

  let page;
  for (let i = 0; i < 40 && !page; i++) {
    page = (await browser.pages()).find((p) => p.url().startsWith('file://'));
    if (!page) await sleep(500);
  }
  check('index.html이 file:// 로 열림', !!page, page?.url());
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.waitForSelector('.top', { timeout: 30000 });
  check('화면(React)이 렌더링됨', true);

  const probe = await page.evaluate(async () => {
    const out = {};
    out.hasBridge = typeof window.staffroom === 'object';
    out.platform = window.staffroom?.platform;
    out.noNode = typeof window.require === 'undefined' && typeof window.process === 'undefined';
    const snap = await window.staffroom.getSnapshot();
    out.snapPlatform = snap.platform;
    out.agents = snap.agents.length;
    out.mode = snap.mode;
    try {
      await window.staffroom.readOutput('../../etc/passwd', false);
      out.traversal = 'allowed';
    } catch (e) {
      out.traversal = e.message;
    }
    try {
      await window.staffroom.updateSettings({ claudeBin: 'C:\\evil\\calc.exe' });
      out.badBin = 'allowed';
    } catch (e) {
      out.badBin = e.message;
    }
    try {
      await window.staffroom.updateSettings({ unknownKey: 1 });
      out.unknownKey = 'allowed';
    } catch (e) {
      out.unknownKey = e.message;
    }
    out.exposed = Object.keys(window.staffroom).sort().join(',');
    return out;
  });
  check('preload 브리지 노출 + 플랫폼 electron', probe.hasBridge && probe.platform === 'electron');
  check('렌더러에 Node 객체가 노출되지 않음', probe.noNode);
  check('IPC getSnapshot 동작 (에이전트 6명, 데모 모드)', probe.snapPlatform === 'electron' && probe.agents === 6 && probe.mode === 'demo', JSON.stringify({ agents: probe.agents, mode: probe.mode }));
  check('경로 이탈 readOutput 거부', probe.traversal !== 'allowed', probe.traversal);
  check('허용되지 않은 claudeBin 거부', probe.badBin !== 'allowed', probe.badBin);
  check('알 수 없는 설정 키 거부', probe.unknownKey !== 'allowed', probe.unknownKey);
  console.log('노출된 API:', probe.exposed);

  // 데모 업무 하나를 끝까지 (메인 프로세스의 Orchestrator + FsStorage)
  await page.evaluate(() => window.staffroom.submitTask({ text: '2학기 말하기 수행평가 채점 기준표를 만들어줘. 만점은 100점이야.', attachments: [] }));
  let done = false;
  for (let i = 0; i < 60 && !done; i++) {
    await sleep(1000);
    done = await page.evaluate(async () => (await window.staffroom.getSnapshot()).tasks.some((t) => t.status === 'done'));
  }
  check('업무가 끝까지 처리됨 (메인 프로세스 코어 + 파일 저장)', done);

  // v0.2 — 에이전트 관리, 학교 카드, 나이스·자동 로그인 IPC (실제 네트워크 호출은 하지 않는다)
  const v2 = await page.evaluate(async () => {
    const o = {};
    const api = window.staffroom;
    const tryIt = async (fn) => {
      try {
        return { ok: true, v: await fn() };
      } catch (e) {
        return { ok: false, msg: String(e.message ?? e) };
      }
    };
    const avatar = { skin: '#f1c9a5', hair: '#3b2a20', hairStyle: 'short', top: '#7b8f86', glasses: false };
    const made = await tryIt(() => api.createAgent({ name: '소담', role: '학급 운영', skills: ['알림장'], systemPrompt: '학급 알림장과 안내문 초안을 쉬운 말로 씁니다.', avatar }));
    o.created = made.ok ? { perms: made.v.permissions, custom: made.v.roleKey } : made.msg;
    o.dupName = (await tryIt(() => api.createAgent({ name: '소담', role: '중복', skills: [], systemPrompt: '이름이 겹치는 에이전트를 만들어 봅니다.', avatar }))).ok;
    o.escalate = (await tryIt(() => api.createAgent({ name: '권한', role: '시험', skills: [], systemPrompt: '권한 승격을 시도해 보는 지침입니다.', avatar, permissions: ['L3'] }))).ok;
    o.secretPrompt = (await tryIt(() => api.createAgent({ name: '비밀', role: '시험', skills: [], systemPrompt: '비밀번호는 abc1234 이고 주민번호는 900101-1234567 입니다.', avatar }))).ok;
    const snap1 = await api.getSnapshot();
    o.agentsAfterCreate = snap1.agents.length;
    if (made.ok) {
      await api.updateAgent(made.v.id, { name: '소담이' });
      o.renamed = (await api.getSnapshot()).agents.some((a) => a.name === '소담이');
      await api.deleteAgent(made.v.id);
      const snap2 = await api.getSnapshot();
      o.deleted = !snap2.agents.some((a) => a.id === made.v.id) && snap2.retired[made.v.id] === '소담이';
    }
    o.deleteDefault = (await tryIt(() => api.deleteAgent('haedeun'))).ok;
    const card = await tryIt(() => api.setSchoolCard({ schoolName: '예시중학교', myRole: '1학년 국어', tone: 'friendly', notes: '', neis: { officeCode: 'S10', officeName: '경상남도교육청', schoolCode: '9999999', schoolName: '예시중학교', schoolKind: '중학교' }, grade: 1, classNo: 3 }));
    o.card = card.ok ? (await api.getSnapshot()).schoolCard.classNo : card.msg;
    o.badOffice = (await tryIt(() => api.neisSearchSchools({ officeCode: 'xx', name: '삼현' }))).ok;
    o.badRange = (await tryIt(() => api.neisMeals({ from: '2026-12-01', to: '20261207' }))).ok;
    const st = await tryIt(() => api.getLoginStatus());
    o.loginAvail = st.ok ? st.v.available : st.msg;
    o.launchBad = (await tryIt(() => api.launchSite('evil'))).ok;
    const launch = await tryIt(() => api.launchSite('portal'));
    o.launchLinux = launch.ok ? launch.v : launch.msg;
    o.badCfg = (await tryIt(() => api.saveLoginConfig({ region: 'evil.com', certName: '홍길동' }))).ok;
    o.secretNames = (await tryIt(() => api.setSecret('../etc', 'x'))).ok;
    o.pwdStored = (await tryIt(async () => { await api.setSecret('certPassword', 'test-only-pass'); return api.hasSecret('certPassword'); })).v;
    o.pwdLeak = JSON.stringify(await api.getSnapshot()).includes('test-only-pass');
    return o;
  });
  console.log('v0.2 점검 값:', JSON.stringify(v2));
  check('커스텀 에이전트 생성 — 권한이 읽기·쓰기(L0,L1)로 고정됨', Array.isArray(v2.created?.perms) && v2.created.perms.join() === 'L0,L1' && v2.created.custom === 'custom', JSON.stringify(v2.created));
  check('같은 이름 에이전트·권한 승격·비밀번호가 든 지침 거부', v2.dupName === false && v2.escalate === false && v2.secretPrompt === false);
  check('이름 변경·삭제 + 삭제된 에이전트 이름 기록 보존', v2.renamed === true && v2.deleted === true);
  check('기본 에이전트(해든) 삭제 거부', v2.deleteDefault === false);
  check('학교 카드 저장 (나이스 코드·학급 포함)', v2.card === 3, String(v2.card));
  check('나이스 IPC가 잘못된 교육청 코드·날짜 형식 거부', v2.badOffice === false && v2.badRange === false);
  check('리눅스에서는 자동 로그인 불가로 안내(윈도우 전용)', v2.loginAvail === false && typeof v2.launchLinux === 'string' ? true : v2.loginAvail === false, JSON.stringify(v2.launchLinux));
  check('잘못된 사이트·교육청·비밀 이름 거부', v2.launchBad === false && v2.badCfg === false && v2.secretNames === false);
  check('인증서 암호가 화면 스냅샷으로 새지 않음 (보안 저장소가 없으면 저장 자체를 거부)', v2.pwdLeak === false, `저장됨=${v2.pwdStored ?? '거부(이 환경엔 보안 저장소 없음)'}`);

  // 새 창·이동 차단
  const before = (await browser.pages()).length;
  await page.evaluate(() => window.open('https://example.com'));
  await sleep(800);
  check('window.open 차단', (await browser.pages()).length === before);
  const url0 = page.url();
  await page.evaluate(() => { location.href = 'https://example.com/'; });
  await sleep(800);
  check('외부 주소 이동 차단', page.url() === url0, page.url());
  const perm = await page.evaluate(async () => (await navigator.permissions.query({ name: 'geolocation' })).state);
  check('권한 요청 기본 거부', perm !== 'granted', perm);
  check('콘솔/페이지 오류 없음', errors.length === 0, errors.slice(0, 3).join(' | '));
  await page.screenshot({ path: 'shots/electron-office.png' });
} catch (e) {
  check('스모크 테스트 진행', false, String(e));
} finally {
  try { await browser?.disconnect(); } catch { /* */ }
  child.kill('SIGTERM');
  await sleep(1500);
  if (child.exitCode === null) child.kill('SIGKILL');
  rmSync(home, { recursive: true, force: true });
  if (results.includes(false)) console.log('--- 앱 로그(마지막) ---\n' + log.split('\n').slice(-25).join('\n'));
  console.log(results.every(Boolean) ? '모두 통과' : '실패 있음');
  process.exit(results.every(Boolean) ? 0 : 1);
}
