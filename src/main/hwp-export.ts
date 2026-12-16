/**
 * docx → 한글(hwp) 변환 (Windows + 한컴오피스 한글이 설치된 PC 전용, Electron 메인).
 *
 * 한글의 COM 자동화(HWPFrame.HwpObject)를 PowerShell로 부른다.
 * - 파일 경로는 명령줄이 아니라 환경 변수로 넘긴다(경로 속 따옴표·특수문자로 인한 명령 주입 방지).
 * - 한글 창은 숨기고, 정해진 시간 안에 끝나지 않으면 프로세스를 끝낸다.
 * - 보안 승인 모듈(FilePathCheckerModule)이 등록되어 있지 않으면 한글이 "접근 허용" 창을 띄울 수 있다.
 *   그 창은 사용자가 직접 눌러야 하므로 시간 제한을 넉넉히 둔다.
 */
import { execFile, spawn } from 'node:child_process';

const SCRIPT = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$h = $null
try {
  $h = New-Object -ComObject HWPFrame.HwpObject
  try { [void]$h.RegisterModule('FilePathCheckDLL', 'FilePathCheckerModule') } catch {}
  # 보안 승인 모듈이 없으면 한글이 "접근 허용" 창을 띄우므로, 그때는 창을 보여 사용자가 직접 누를 수 있게 한다
  try { $h.XHwpWindows.Item(0).Visible = ($env:MS_VISIBLE -eq '1') } catch {}
  $ok = $false
  foreach ($fmt in @('', 'OOXML')) {
    try { if ($h.Open($env:MS_SRC, $fmt, 'forceopen:true')) { $ok = $true; break } } catch {}
  }
  if (-not $ok) { throw '문서를 열지 못했습니다.' }
  if (-not $h.SaveAs($env:MS_DST, $env:MS_FMT, '')) { throw '한글 파일로 저장하지 못했습니다.' }
  Write-Output 'OK'
} catch {
  Write-Output ('ERR ' + $_.Exception.Message)
  exit 1
} finally {
  if ($h) { try { [void]$h.Clear(1) } catch {}; try { $h.Quit() } catch {} }
}
`;

let cached: boolean | null = null;
const MODULE_KEY = 'HKCU\\Software\\HNC\\HwpAutomation\\Modules';

/** 한글 보안 승인 모듈(FilePathCheckerModule)이 등록되어 있는가 — 있으면 "접근 허용" 창 없이 변환된다 */
export function hwpModuleRegistered(): Promise<boolean> {
  if (process.platform !== 'win32') return Promise.resolve(false);
  return new Promise((resolve) => {
    execFile('reg', ['query', MODULE_KEY, '/v', 'FilePathCheckerModule'], { windowsHide: true, timeout: 8000 }, (err) => resolve(!err));
  });
}

/** 교사가 고른 보안 승인 모듈 DLL을 등록한다 (화면에서 확인을 받은 뒤에만 부른다) */
export function registerHwpModule(dllPath: string): Promise<void> {
  if (!/^[A-Za-z]:\\[^"<>|?*]+\.dll$/i.test(dllPath)) return Promise.reject(new Error('DLL 파일 경로가 올바르지 않아요.'));
  return new Promise((resolve, reject) => {
    execFile('reg', ['add', MODULE_KEY, '/v', 'FilePathCheckerModule', '/t', 'REG_SZ', '/d', dllPath, '/f'], { windowsHide: true, timeout: 8000 }, (err) =>
      err ? reject(new Error('등록하지 못했어요.')) : resolve(),
    );
  });
}

/** 한글 COM이 등록되어 있는가 (한 번 확인하면 기억) */
export function hwpAvailable(): Promise<boolean> {
  if (process.platform !== 'win32') return Promise.resolve(false);
  if (cached !== null) return Promise.resolve(cached);
  return new Promise((resolve) => {
    execFile('reg', ['query', 'HKCR\\HWPFrame.HwpObject'], { windowsHide: true, timeout: 8000 }, (err) => {
      cached = !err;
      resolve(cached);
    });
  });
}

export async function convertDocxToHwp(src: string, dst: string, format: 'HWP' | 'HWPX' = 'HWP', timeoutMs = 180_000): Promise<void> {
  const visible = !(await hwpModuleRegistered());
  return new Promise((resolve, reject) => {
    // 여러 줄 스크립트는 표준 입력(-Command -)으로 보내면 블록 단위로 실행되지 않으므로 -EncodedCommand(UTF-16LE base64)로 넘긴다
    const encoded = Buffer.from(SCRIPT, 'utf16le').toString('base64');
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], {
      windowsHide: true,
      env: { ...process.env, MS_SRC: src, MS_DST: dst, MS_FMT: format, MS_VISIBLE: visible ? '1' : '0' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    let done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      try {
        execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }, () => undefined);
      } catch {
        /* 무시 */
      }
      reject(new Error('한글 변환이 너무 오래 걸려 멈췄어요. 한글에 "접근 허용" 창이 떠 있다면 허용을 누르고 다시 해 보세요.'));
    }, timeoutMs);
    child.stdout.setEncoding('utf-8');
    child.stdout.on('data', (c: string) => (out = (out + c).slice(-2000)));
    child.stderr.setEncoding('utf-8');
    child.stderr.on('data', (c: string) => (err = (err + c).slice(-1000)));
    child.on('error', (e) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      reject(e);
    });
    child.on('close', (code) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (code === 0 && /\bOK\b/.test(out)) return resolve();
      const msg = /ERR (.*)/.exec(out)?.[1]?.trim() ?? err.trim().split(/\r?\n/)[0];
      reject(new Error(`한글 파일로 바꾸지 못했어요${msg ? `: ${msg.slice(0, 160)}` : '.'}`));
    });
  });
}
