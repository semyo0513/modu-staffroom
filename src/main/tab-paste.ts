/**
 * 모두의 복붙 — 단축키를 누르면 클립보드 자료를 지금 커서가 있는 칸부터 "넣고 Tab × 정한 횟수"로 차례로 넣는다. (Windows 전용)
 *
 *  - 켜 둔 동안에만 단축키를 잡고 키 입력 도우미(PowerShell)를 띄운다. 끄면 둘 다 없어지므로 평소에는 아무 부담이 없다.
 *  - 클립보드는 단축키를 누른 순간에만 읽는다(계속 감시하지 않는다). 내용은 기록·저장·AI 전송을 하지 않는다.
 *  - Esc 를 누르거나 다른 창으로 옮겨 가면 그 자리에서 멈춘다. 엉뚱한 창에 자료가 들어가지 않게 하기 위함이다.
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { MAX_CELLS, MAX_CELL_TEXT, TAB_PASTE_OFF, TabPasteConfigSchema, parseCells, pasteSteps, type TabPasteConfig, type TabPasteStatus } from '../core/tab-paste';
import { UserError } from '../core/util';

export interface KeySender {
  /** 지금 맨 앞에 있는 창 번호 */
  window(): Promise<string>;
  /** 창이 바뀌었으면 아무 키도 누르지 않고 false */
  send(step: { paste: boolean; type: string; tabs: number; enter: boolean; gap: number }, window: string): Promise<boolean>;
  close(): void;
}

export interface TabPasteDeps {
  platform: NodeJS.Platform;
  shortcuts: { register(key: string, cb: () => void): boolean; unregister(key: string): void };
  clipboard: { read(): string; write(text: string): void; keep(): () => void };
  startSender(): Promise<KeySender>;
  emit(s: TabPasteStatus): void;
  /** 이 시간 동안 쓰지 않으면 저절로 끈다 */
  idleMs?: number;
}

export class TabPaste {
  private status: TabPasteStatus = TAB_PASTE_OFF;
  private sender: KeySender | null = null;
  private stop: string | null = null;
  private idle: NodeJS.Timeout | null = null;
  private seq = 0;

  constructor(private readonly deps: TabPasteDeps) {}

  get(): TabPasteStatus {
    return this.status;
  }

  private set(p: Partial<TabPasteStatus>): void {
    this.status = { ...this.status, ...p };
    this.deps.emit(this.status);
  }

  async on(raw: TabPasteConfig): Promise<TabPasteStatus> {
    const config = TabPasteConfigSchema.parse(raw);
    if (this.deps.platform !== 'win32') throw new UserError('이 기능은 Windows용 데스크톱 앱에서만 쓸 수 있어요.');
    if (this.status.state === 'running') throw new UserError('넣는 중이에요. Esc로 멈춘 뒤 바꿔 주세요.');
    this.off();
    const mine = ++this.seq;
    this.set({ on: true, state: 'starting', message: '준비하는 중이에요…', done: 0, total: 0, config });
    let s: KeySender;
    try {
      s = await this.deps.startSender();
    } catch {
      if (mine === this.seq) this.off();
      throw new UserError('키 입력 도우미를 켜지 못했어요. 보안 프로그램이 PowerShell을 막고 있을 수 있어요.');
    }
    if (mine !== this.seq) {
      s.close(); // 준비하는 사이에 껐다
      return this.status;
    }
    this.sender = s;
    if (!this.deps.shortcuts.register(config.hotkey, () => void this.run())) {
      this.off();
      throw new UserError(`${config.hotkey} 단축키를 다른 프로그램이 쓰고 있어요. 다른 단축키를 골라 주세요.`);
    }
    this.set({ state: 'ready', message: `자료를 복사하고, 넣을 첫 칸을 누른 뒤 ${config.hotkey}을(를) 누르세요.` });
    this.touch();
    return this.status;
  }

  off(message = ''): TabPasteStatus {
    this.seq++;
    this.stop = '껐어요.';
    if (this.idle) clearTimeout(this.idle);
    this.idle = null;
    if (this.status.config) this.deps.shortcuts.unregister(this.status.config.hotkey);
    this.sender?.close();
    this.sender = null;
    if (this.status.on) this.set({ ...TAB_PASTE_OFF, message });
    return this.status;
  }

  private touch(): void {
    if (this.idle) clearTimeout(this.idle);
    this.idle = setTimeout(() => this.off('30분 동안 쓰지 않아 껐어요.'), this.deps.idleMs ?? 30 * 60_000);
    this.idle.unref?.();
  }

  /** 단축키를 눌렀을 때 */
  async run(): Promise<void> {
    const { config: c, state } = this.status;
    const s = this.sender;
    if (!c || !s || state === 'running' || state === 'starting') return;
    this.touch();
    const rows = parseCells(this.deps.clipboard.read());
    const steps = pasteSteps(rows, c);
    const fail = (message: string) => this.set({ state: 'error', message, done: 0, total: 0 });
    if (!steps.some((x) => x.text)) return fail('클립보드에 넣을 글자가 없어요. 먼저 자료를 복사해 주세요.');
    if (steps.length > MAX_CELLS) return fail(`한 번에 ${MAX_CELLS}칸까지 넣을 수 있어요 (지금 ${steps.length}칸).`);
    if (steps.some((x) => x.text.length > MAX_CELL_TEXT)) return fail(`한 칸에 ${MAX_CELL_TEXT}자가 넘는 글이 있어요.`);

    this.stop = null;
    this.set({ state: 'running', message: '넣는 중이에요. 멈추려면 Esc를 누르세요.', done: 0, total: steps.length });
    const restore = this.deps.clipboard.keep();
    const esc = this.deps.shortcuts.register('Escape', () => (this.stop = 'Esc를 눌러 멈췄어요.'));
    let done = 0;
    try {
      const target = await s.window();
      for (const x of steps) {
        if (this.stop) break;
        const paste = c.mode === 'paste' && x.text !== '';
        if (paste) this.deps.clipboard.write(x.text);
        const ok = await s.send({ paste, type: c.mode === 'type' ? x.text.replace(/\s*\n\s*/g, ' ') : '', tabs: x.tabs, enter: x.enter, gap: c.gap }, target);
        if (!ok) {
          this.stop = '창이 바뀌어 멈췄어요.';
          break;
        }
        done++;
        if (done % 5 === 0) this.set({ done });
      }
    } catch {
      this.stop ??= '키 입력 도우미가 멈췄어요. 껐다가 다시 켜 주세요.';
    } finally {
      if (esc) this.deps.shortcuts.unregister('Escape');
      restore();
    }
    if (!this.status.on) return; // 도중에 껐다
    this.set(this.stop ? { state: 'stopped', message: `${this.stop} (${done}/${steps.length}칸)`, done } : { state: 'done', message: `${done}칸을 모두 넣었어요. 빠진 칸이 없는지 확인해 주세요.`, done });
  }
}

/* ───────── 키 입력 도우미 (PowerShell + user32 SendInput) ───────── */

/**
 * 한 줄에 명령 하나를 받아 한 줄로 답한다.
 *   W                                          → 맨 앞 창 번호
 *   K <창> <붙여넣기 0|1> <글(base64)|-> <Tab 수> <Enter 0|1> <쉬는 ms>  → OK | MOVED
 * 글은 명령줄이 아니라 표준 입력으로만 넘긴다. 단축키로 눌려 있는 Shift·Ctrl·Alt 를 떼는 것 말고는 키 상태를 보지 않고, 무엇도 기록하지 않는다.
 */
export const HELPER_SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Threading;
public static class MsKeys {
  [StructLayout(LayoutKind.Sequential)] struct KI { public ushort vk; public ushort scan; public uint flags; public uint time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] struct MI { public int dx; public int dy; public uint data; public uint flags; public uint time; public IntPtr extra; }
  [StructLayout(LayoutKind.Explicit)] struct U { [FieldOffset(0)] public MI mi; [FieldOffset(0)] public KI ki; }
  [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public U u; }
  [DllImport("user32.dll", SetLastError=true)] static extern uint SendInput(uint n, INPUT[] p, int size);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vk);
  static INPUT K(ushort vk, ushort ch, uint f) { var i = new INPUT(); i.type = 1; i.u.ki.vk = vk; i.u.ki.scan = ch; i.u.ki.flags = f; return i; }
  static void Send(List<INPUT> l) { if (l.Count > 0 && SendInput((uint)l.Count, l.ToArray(), Marshal.SizeOf(typeof(INPUT))) != l.Count) throw new Exception("SendInput"); }
  static void Tap(ushort vk) { var l = new List<INPUT>(); l.Add(K(vk,0,0)); l.Add(K(vk,0,2)); Send(l); }
  public static string Win() { return GetForegroundWindow().ToInt64().ToString(); }
  public static string Step(string win, bool paste, string text, int tabs, bool enter, int gap) {
    if (Win() != win) return "MOVED";
    var up = new List<INPUT>(); foreach (ushort m in new ushort[] { 0x10, 0x11, 0x12 }) if (GetAsyncKeyState(m) < 0) up.Add(K(m,0,2)); Send(up);
    if (paste) { var l = new List<INPUT>(); l.Add(K(0x11,0,0)); l.Add(K(0x56,0,0)); l.Add(K(0x56,0,2)); l.Add(K(0x11,0,2)); Send(l); Thread.Sleep(gap); }
    foreach (char c in text) { var l = new List<INPUT>(); l.Add(K(0,c,4)); l.Add(K(0,c,6)); Send(l); Thread.Sleep(4); }
    if (text.Length > 0) Thread.Sleep(gap);
    for (int i = 0; i < tabs; i++) { if (Win() != win) return "MOVED"; Tap(0x09); Thread.Sleep(Math.Max(15, gap / 4)); }
    if (enter) { if (Win() != win) return "MOVED"; Tap(0x0D); Thread.Sleep(gap); }
    return "OK";
  }
}
'@
[Console]::Out.WriteLine('READY')
while ($null -ne ($line = [Console]::In.ReadLine())) {
  try {
    $a = $line.Split(' ')
    if ($a[0] -eq 'W') { [Console]::Out.WriteLine([MsKeys]::Win()) }
    elseif ($a[0] -eq 'K') {
      $t = ''; if ($a[3] -ne '-') { $t = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($a[3])) }
      [Console]::Out.WriteLine([MsKeys]::Step($a[1], $a[2] -eq '1', $t, [int]$a[4], $a[5] -eq '1', [int]$a[6]))
    }
  } catch { [Console]::Out.WriteLine('ERR') }
}
`;

export function startKeySender(timeoutMs = 20_000): Promise<KeySender> {
  return new Promise((resolve, reject) => {
    const encoded = Buffer.from(HELPER_SCRIPT, 'utf16le').toString('base64');
    const child: ChildProcessWithoutNullStreams = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let waiting: { ok(line: string): void; no(e: Error): void } | null = null;
    let dead = false;
    const die = (e: Error) => {
      dead = true;
      waiting?.no(e);
      waiting = null;
    };
    const ask = (line: string | null, ms: number): Promise<string> =>
      new Promise((ok, no) => {
        if (dead) return no(new Error('도우미가 꺼졌습니다.'));
        const t = setTimeout(() => {
          die(new Error('도우미 응답이 없습니다.'));
          child.kill();
        }, ms);
        waiting = { ok: (l) => (clearTimeout(t), ok(l)), no: (e) => (clearTimeout(t), no(e)) };
        if (line !== null) child.stdin.write(`${line}\n`);
      });
    createInterface({ input: child.stdout }).on('line', (l) => {
      const w = waiting;
      waiting = null;
      w?.ok(l.trim());
    });
    child.stderr.resume();
    child.stdin.on('error', () => undefined);
    child.on('error', die);
    child.on('exit', () => die(new Error('도우미가 끝났습니다.')));
    ask(null, timeoutMs).then((l) => {
      if (l !== 'READY') throw new Error('도우미를 켜지 못했습니다.');
      resolve({
        window: () => ask('W', 5000),
        send: async (s, win) => {
          const r = await ask(`K ${win} ${s.paste ? 1 : 0} ${s.type ? Buffer.from(s.type, 'utf-8').toString('base64') : '-'} ${s.tabs} ${s.enter ? 1 : 0} ${s.gap}`, 60_000);
          if (r === 'MOVED') return false;
          if (r !== 'OK') throw new Error('키를 누르지 못했습니다.');
          return true;
        },
        close: () => {
          dead = true;
          child.stdin.end();
          child.kill();
        },
      });
    }).catch((e) => {
      child.kill();
      reject(e);
    });
  });
}
