/**
 * 구동 속도 점검 — 앱을 임시 자료 폴더로 여러 번 켜서 "화면이 뜰 때까지의 시간 · 메모리 · 쉬는 동안의 CPU"를 잰다.
 * 사용: node scripts/perf-check.mjs [앱 폴더] [반복 횟수]      (앱 폴더에는 package.json 과 dist 가 있어야 한다)
 * 선생님의 실제 자료 폴더는 건드리지 않는다. Windows 전용(프로세스 측정에 PowerShell 사용).
 */
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import puppeteer from 'puppeteer-core';

const electron = createRequire(import.meta.url)('electron');
const appDir = resolve(process.argv[2] ?? '.');
const runs = Number(process.argv[3] ?? 5);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];

/** 이 앱이 띄운 프로세스들의 전용 메모리(MB)와 누적 CPU(초) */
function usage(rootPid) {
  const ps = `$all=Get-CimInstance Win32_Process|select ProcessId,ParentProcessId;$ids=@(${rootPid});do{$n=$ids.Count;$ids=@($ids+($all|?{$ids -contains $_.ParentProcessId}|%{$_.ProcessId})|select -Unique)}while($ids.Count -gt $n);$p=Get-Process -Id $ids -EA SilentlyContinue;"$(($p|measure PrivateMemorySize64 -Sum).Sum/1MB) $(($p|measure CPU -Sum).Sum) $($p.Count)"`;
  const [mem, cpu, count] = execFileSync('powershell.exe', ['-NoProfile', '-Command', ps], { encoding: 'utf-8' }).trim().split(' ').map(Number);
  return { mem, cpu, count, at: Date.now() };
}

const out = [];
for (let i = 0; i < runs; i++) {
  const home = mkdtempSync(join(tmpdir(), 'staffroom-perf-'));
  mkdirSync(join(home, 'ws'));
  writeFileSync(join(home, 'settings.json'), JSON.stringify({ workspaceDir: join(home, 'ws'), demoMode: true }));
  const port = 9340 + i;
  const t0 = Date.now();
  const child = spawn(electron, [appDir, `--user-data-dir=${home}`, `--remote-debugging-port=${port}`], { stdio: 'ignore' });
  let browser;
  let page;
  while (!page && Date.now() - t0 < 40_000) {
    try {
      browser ??= await puppeteer.connect({ browserURL: `http://127.0.0.1:${port}`, defaultViewport: null });
      page = (await browser.pages()).find((p) => p.url().startsWith('file://'));
    } catch { /* 아직 */ }
    if (!page) await sleep(30);
  }
  if (!page) throw new Error('앱 화면이 뜨지 않았습니다.');
  await page.waitForSelector('.top', { timeout: 30_000 });
  const ready = Date.now() - t0;
  const js = await page.evaluate(() => performance.getEntriesByType('resource').filter((r) => r.name.endsWith('.js')).length);
  await sleep(6000);
  const a = usage(child.pid);
  await sleep(4000);
  const b = usage(child.pid);
  out.push({ ready, mem: Math.round(b.mem), cpu: +(((b.cpu - a.cpu) / ((b.at - a.at) / 1000)) * 100).toFixed(1), js });
  console.log(i === 0 ? '(첫 실행)' : '', JSON.stringify(out.at(-1)));
  await browser.disconnect();
  try { execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* 이미 끝남 */ }
  await sleep(800);
  rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
console.log('중앙값', JSON.stringify({ 화면표시ms: median(out.map((o) => o.ready)), 메모리MB: median(out.map((o) => o.mem)), 쉬는동안CPU: median(out.map((o) => o.cpu)) }));
