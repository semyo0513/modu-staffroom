/**
 * 데모 화면 점검 스크립트 — 빌드된 웹 데모(dist/renderer)를 실제 크롬으로 열어
 * 주요 흐름(업무 요청 → 반려·재작성 → 승인 → 보드·기록·설정, 라이트/다크, 모바일)을 스크린샷으로 남기고
 * 콘솔 오류·CSP 위반을 수집한다.
 *
 * 사용: node scripts/screenshot.mjs [baseUrl] [outDir]
 *   예) node scripts/screenshot.mjs http://127.0.0.1:4173/ shots
 */
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:4173/';
const out = process.argv[3] ?? 'shots';
const chrome = process.env.CHROME_BIN ?? '/usr/bin/google-chrome';
mkdirSync(out, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const problems = [];

const browser = await puppeteer.launch({
  executablePath: chrome,
  headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--lang=ko-KR'],
});
const page = await browser.newPage();
page.on('console', (m) => {
  if (['error', 'warning'].includes(m.type())) problems.push(`[console.${m.type()}] ${m.text()}`);
});
page.on('pageerror', (e) => problems.push(`[pageerror] ${e.message}`));
page.on('requestfailed', (r) => problems.push(`[requestfailed] ${r.url()} ${r.failure()?.errorText}`));

const shot = async (name) => {
  await page.screenshot({ path: `${out}/${name}.png` });
  console.log('saved', name);
};
const waitFor = (fn, timeout = 30000) => page.waitForFunction(fn, { timeout, polling: 200 });
const clickText = async (selector, text) => {
  const ok = await page.evaluate(
    (sel, t) => {
      const el = [...document.querySelectorAll(sel)].find((e) => e.textContent?.includes(t));
      if (!el) return false;
      el.click();
      return true;
    },
    selector,
    text,
  );
  if (!ok) throw new Error(`요소를 찾지 못했습니다: ${selector} "${text}"`);
};

await page.setViewport({ width: 1280, height: 900, deviceScaleFactor: 1 });
page.setDefaultTimeout(60000);
await page.goto(`${base}?speed=120`, { waitUntil: 'domcontentloaded', timeout: 60000 });
await waitFor(() => document.querySelector('.stage canvas'));
await sleep(1500);
await shot('01-office');

// 1) 수행평가 기준표: 검수 반려 → 재작성
await clickText('.chip', '수행평가 채점 기준표');
await page.click('button[type=submit]');
await sleep(900);
await shot('02-working');
await waitFor(() => document.querySelector('.task-card.st-done'));
await sleep(500);
await clickText('.task-card', '채점 기준표');
await waitFor(() => document.querySelector('.timeline') && document.querySelector('.viewer .md table'));
await shot('03-task-rubric');
await page.keyboard.press('Escape');

// 2) 공문 + 승인
await clickText('.chip', '공문 작성');
await page.click('button[type=submit]');
await waitFor(() => document.querySelector('.approval'));
await sleep(600);
await shot('04-approval');
await clickText('.approval .btn', '승인하고 실행');
await waitFor(() => document.querySelectorAll('.task-card.st-done').length >= 2);

// 3) 성적(학생 정보): 비식별 → 최종본 복원
await clickText('.chip', '성적 분석');
await page.click('button[type=submit]');
await waitFor(() => [...document.querySelectorAll('.task-card.st-done')].some((e) => e.textContent.includes('성적')));
await clickText('.task-card', '성적');
await waitFor(() => document.querySelector('.viewer .md table'));
await sleep(300);
await shot('05-task-grades');
const finalText = await page.$eval('.viewer', (e) => e.textContent ?? '');
console.log('최종본에 실명 복원 확인:', /김가나|최사아/.test(finalText), '/ 토큰 잔존:', /\[학생\d+\]/.test(finalText));
await page.keyboard.press('Escape');

// 4) 에이전트 패널
await clickText('.roster-item', '보람');
await waitFor(() => document.querySelector('.agent-head'));
await shot('06-agent');
await page.keyboard.press('Escape');

// 5) 보드·기록·설정
for (const [label, name] of [['업무 보드', '07-board'], ['기록', '08-log'], ['설정', '09-settings']]) {
  await clickText('.tab', label);
  await sleep(500);
  await shot(name);
}

// 6) 다크 + 사무실
await clickText('.tab', '사무실');
await page.click('.top-right .icon-btn');
await sleep(1200);
await shot('10-office-dark');

// 7) 모바일
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await sleep(1000);
await shot('11-mobile-dark');
await page.click('.top-right .icon-btn');
await sleep(600);
await shot('12-mobile-light');

await browser.close();
console.log('--- 콘솔 문제', problems.length, '건 ---');
for (const p of problems) console.log(p);
process.exit(problems.length ? 2 : 0);
