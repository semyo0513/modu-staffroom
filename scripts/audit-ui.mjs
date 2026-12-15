/**
 * 화면 글자 점검 스크립트 — 여러 화면 크기에서 주요 화면·창을 모두 열어
 *  (1) 가로 스크롤/화면 밖으로 밀려난 요소, (2) 잘려서 안 보이는 글자, (3) 말줄임(…)으로 줄어든 글자,
 *  (4) 한 줄이어야 할 작은 요소(배지·칩·버튼·탭)가 두 줄로 꺾인 경우를 찾아 알려 준다.
 *
 * 사용: node scripts/audit-ui.mjs [baseUrl] [outDir] [--shots] [--vp=390,1280]
 */
import puppeteer from 'puppeteer-core';
import { mkdirSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const flags = args.filter((a) => a.startsWith('--'));
const pos = args.filter((a) => !a.startsWith('--'));
const base = pos[0] ?? 'http://127.0.0.1:4173/';
const out = pos[1] ?? 'shots-audit';
const withShots = flags.includes('--shots');
const vpArg = flags.find((f) => f.startsWith('--vp='))?.slice(5);
const ALL = [[360, 740], [390, 844], [768, 1024], [1024, 768], [1280, 800], [1920, 1080]];
const VPS = vpArg ? ALL.filter(([w]) => vpArg.split(',').map(Number).includes(w)) : ALL;
const chrome = process.env.CHROME_BIN ?? '/usr/bin/google-chrome';
mkdirSync(out, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  executablePath: chrome,
  headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--lang=ko-KR'],
});

/** 페이지 안에서 실행되는 점검 함수 */
const AUDIT = () => {
  const issues = [];
  const vw = document.documentElement.clientWidth;
  const describe = (el) => {
    const t = (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 36);
    const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/).slice(0, 2).join('.') : '';
    return `${el.tagName.toLowerCase()}${cls ? '.' + cls : ''}「${t}」`;
  };
  if (document.documentElement.scrollWidth > vw + 1) issues.push({ kind: 'page-h-scroll', what: `scrollWidth ${document.documentElement.scrollWidth} > ${vw}` });
  const SMALL = '.btn,.chip,.badge,.tab,.status-pill,.count-badge,.level-badge,.level-pill,.subtab,.usage-btn,.icon-btn,.tpl strong,.palette-label,.roster-text strong,.bar-name,.week-day,.range-label,.codes dd';
  const scrollerOf = (el) => {
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const cs = getComputedStyle(p);
      if (['auto', 'scroll'].includes(cs.overflowX) && p.scrollWidth > p.clientWidth + 1) return p;
    }
    return null;
  };
  for (const el of document.body.querySelectorAll('*')) {
    if (el.closest('canvas, svg, #print-root, .toasts, .sr-only')) continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none') continue;
    const hasText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (r.right > vw + 1 && !scrollerOf(el)) issues.push({ kind: 'offscreen-right', what: describe(el), detail: `right ${Math.round(r.right)} > ${vw}` });
    if (r.left < -1 && !scrollerOf(el)) issues.push({ kind: 'offscreen-left', what: describe(el), detail: `left ${Math.round(r.left)}` });
    if (hasText) {
      const clipX = ['hidden', 'clip'].includes(cs.overflowX) && el.scrollWidth > el.clientWidth + 1;
      const clipY = cs.overflowY === 'hidden' && el.scrollHeight > el.clientHeight + 1 && cs.display !== 'flex';
      if (clipX) issues.push({ kind: cs.textOverflow === 'ellipsis' ? 'ellipsis' : 'clipped', what: describe(el), detail: `${el.scrollWidth}>${el.clientWidth}${el.title ? ' (title 있음)' : ''}` });
      else if (clipY) issues.push({ kind: cs.webkitLineClamp !== 'none' ? 'line-clamp' : 'clipped', what: describe(el), detail: `${el.scrollHeight}>${el.clientHeight}${el.title ? ' (title 있음)' : ''}` });
    }
    if (el.matches(SMALL) && hasText) {
      // 글자 마디(텍스트 노드) 하나가 두 줄 이상으로 꺾였는지 — 옆에 배지 같은 자식 요소가 있어도 오탐하지 않는다
      for (const n of el.childNodes) {
        if (n.nodeType !== 3 || !n.textContent.trim()) continue;
        const range = document.createRange();
        range.selectNodeContents(n);
        const tops = new Set([...range.getClientRects()].filter((q) => q.width > 0).map((q) => Math.round(q.top / 4)));
        if (tops.size > 1) issues.push({ kind: 'wrapped-small', what: describe(el), detail: `${tops.size}줄 · 너비 ${Math.round(r.width)}` });
      }
    }
    // 빈 입력 칸의 placeholder가 칸보다 길어 잘리는 경우 (글자 폭을 직접 잰다)
    if (el.matches('input, textarea') && el.placeholder && !el.value && el.type !== 'range') {
      const c = (window.__auditCv ??= document.createElement('canvas')).getContext('2d');
      c.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      const inner = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      const longest = Math.max(...el.placeholder.split('\n').map((l) => c.measureText(l).width));
      if (el.tagName === 'INPUT' && longest > inner + 1) issues.push({ kind: 'placeholder-clipped', what: describe(el) + ` ph:${el.placeholder.slice(0, 24)}`, detail: `${Math.round(longest)}>${Math.round(inner)}` });
    }
    // 입력 칸의 placeholder·값이 잘리는 경우
    if (el.matches('input.input, select.input') && el.scrollWidth > el.clientWidth + 2 && el.type !== 'range') issues.push({ kind: 'input-clipped', what: describe(el) + (el.placeholder ? ` ph:${el.placeholder.slice(0, 20)}` : ''), detail: `${el.scrollWidth}>${el.clientWidth}` });
  }
  return issues;
};

const report = [];
const problems = [];
let shotN = 0;

for (const [w, h] of VPS) {
  const page = await browser.newPage();
  page.setDefaultTimeout(45000);
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && problems.push(`[${w}] console.${m.type()}: ${m.text()}`));
  page.on('pageerror', (e) => problems.push(`[${w}] pageerror: ${e.message}`));
  await page.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
  await page.goto(`${base}?speed=100`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => document.querySelector('.stage canvas, .stage-fallback'), { timeout: 45000 });
  await sleep(1200);

  const click = async (sel, text) => {
    const ok = await page.evaluate(
      (s, t) => {
        const el = [...document.querySelectorAll(s)].find((e) => !t || e.textContent.includes(t));
        if (!el) return false;
        el.scrollIntoView({ block: 'center' });
        el.click();
        return true;
      },
      sel,
      text,
    );
    if (!ok) throw new Error(`요소 없음: ${sel} ${text ?? ''}`);
    await sleep(250);
  };
  const type = async (sel, value) => {
    await page.focus(sel);
    await page.keyboard.down('Control');
    await page.keyboard.press('KeyA');
    await page.keyboard.up('Control');
    await page.keyboard.type(value);
  };
  const step = async (label, fn) => {
    try {
      await fn?.();
      await sleep(400);
      const issues = await page.evaluate(AUDIT);
      report.push({ vp: w, label, issues });
      if (withShots && (w === 390 || w === 1280)) await page.screenshot({ path: `${out}/${String(++shotN).padStart(2, '0')}-${w}-${label.replace(/[^\w가-힣]+/g, '_')}.png` });
    } catch (e) {
      report.push({ vp: w, label, issues: [{ kind: 'script-error', what: String(e.message) }] });
    }
  };
  const closeModal = async () => {
    await page.keyboard.press('Escape');
    await sleep(200);
  };

  await step('사무실', null);
  await step('업무 접수', async () => {
    await click('.chip', '수행평가 채점 기준표');
    await click('button[type=submit]');
    await page.waitForSelector('.board, .task-card, .tabs', { timeout: 10000 });
  });
  await step('업무 보드', async () => {
    await click('.tab', '업무 보드');
    await page.waitForSelector('.task-card');
  });
  await step('업무 창', async () => {
    await click('.task-card');
    await page.waitForSelector('.modal');
  });
  await closeModal();
  await step('학교(학교 미선택)', async () => click('.tab', '학교'));
  await step('학교 검색 결과', async () => {
    await type('.school-search input.input', '예시');
    await click('.school-search .btn.primary');
    await page.waitForSelector('.school-hit');
  });
  await step('학교 선택·급식', async () => {
    await click('.school-hit');
    await page.waitForSelector('.meal-card', { timeout: 15000 });
  });
  await step('시간표', async () => {
    await click('.subtab', '시간표');
    await page.waitForSelector('.tt', { timeout: 15000 });
  });
  await step('학사일정', async () => {
    await click('.subtab', '학사일정');
    await sleep(500);
  });
  await step('설정 화면', async () => click('.tab', '설정'));
  await step('기록', async () => click('.tab', '기록'));
  await step('사무실 복귀', async () => click('.tab', '사무실'));
  await step('사용량 창', async () => {
    await click('.usage-btn');
    await page.waitForSelector('.modal');
  });
  await closeModal();
  await step('업무 레시피 목록', async () => {
    await click('.chip', '업무 레시피');
    await page.waitForSelector('.tpl');
  });
  await step('업무 레시피 입력', async () => {
    await click('.tpl', '수행평가');
    await sleep(200);
  });
  await closeModal();
  await step('새 에이전트', async () => {
    await click('.roster-item.add');
    await page.waitForSelector('.tpl-grid');
    await click('.tpl', '학급 운영');
  });
  await step('새 에이전트 만들기 후', async () => {
    await click('.modal .btn.primary', '에이전트 만들기');
    await page.waitForSelector('.subtabs', { timeout: 10000 });
  });
  await step('에이전트 지침 탭', async () => click('.subtab', '역할 지침'));
  await step('에이전트 대화 탭', async () => click('.subtab', '대화'));
  await closeModal();
  await step('7명 사무실', async () => {
    await page.evaluate(() => document.querySelector('.stage')?.scrollIntoView());
    await sleep(800);
  });
  await step('빠른 명령창', async () => {
    await page.keyboard.down('Control');
    await page.keyboard.press('KeyK');
    await page.keyboard.up('Control');
    await page.waitForSelector('.palette');
    await page.keyboard.type('급식');
  });
  await closeModal();
  await page.close();
}

await browser.close();

// 요약
// 말줄임·줄 수 제한은 title(전체 글)이 붙어 있는 의도된 처리라 참고로만 보여 준다
const NOISE = new Set(['ellipsis', 'line-clamp']);
let bad = 0;
const lines = [];
for (const r of report) {
  const real = r.issues.filter((i) => !NOISE.has(i.kind));
  const ell = r.issues.filter((i) => NOISE.has(i.kind));
  if (real.length || ell.length) lines.push(`\n[${r.vp}px] ${r.label}`);
  for (const i of real) {
    bad++;
    lines.push(`  ✗ ${i.kind}: ${i.what}${i.detail ? ' — ' + i.detail : ''}`);
  }
  const seen = new Set();
  for (const i of ell) {
    if (seen.has(i.what)) continue;
    seen.add(i.what);
    lines.push(`  … ${i.kind}: ${i.what} — ${i.detail}`);
  }
}
const uniqProblems = [...new Set(problems)];
console.log(lines.join('\n') || '문제 없음');
console.log(`\n문제 ${bad}건 · 콘솔 오류/경고 ${uniqProblems.length}건`);
for (const p of uniqProblems.slice(0, 12)) console.log('  ', p);
writeFileSync(`${out}/report.json`, JSON.stringify({ report, problems: uniqProblems }, null, 1));
process.exitCode = bad || uniqProblems.length ? 1 : 0;
