/**
 * Electron 메인 프로세스 — 창 생성, 보안 설정, 코어(Orchestrator)와 IPC 연결.
 *
 * 보안 원칙: contextIsolation + sandbox, Node 통합 끔, 외부 이동·새 창·권한 요청 전부 거부,
 * IPC는 허용 목록 + 인자 검증 + 발신자 확인.
 */
import { app, BrowserWindow, dialog, ipcMain, Menu, safeStorage, session } from 'electron';
import { promises as fs } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ConnectorHost } from '../core/connectors';
import { GeminiEngine } from '../core/engines/gemini';
import { MockEngine } from '../core/engines/mock';
import { OllamaEngine } from '../core/engines/ollama';
import { EngineRegistry } from '../core/engines/registry';
import { Orchestrator, type SettingsStore } from '../core/orchestrator';
import { DEMO_SCENARIOS } from '../core/scenarios';
import { DEFAULT_SETTINGS, SettingsSchema, type Settings } from '../core/types';
import { ClaudeCliEngine } from './claude-cli-engine';
import { FsStorage } from './fs-storage';
import { dispatch, type Handlers } from './ipc';
import { SafeStorageCipher, SecretStore } from './secrets';

const isDev = !app.isPackaged && process.argv.includes('--dev');
const indexFile = join(__dirname, '..', 'renderer', 'index.html');
const indexUrl = pathToFileURL(indexFile).href;

let win: BrowserWindow | null = null;
let orchestrator: Orchestrator | null = null;
let quitting = false;

if (!app.requestSingleInstanceLock()) {
  app.quit();
}
app.on('second-instance', () => {
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
});

/** 설정은 작업 폴더 밖(userData)에 둔다 — 작업 폴더 위치와 Claude 실행 경로가 작업 폴더 파일로 바뀌는 일을 막는다. */
function fileSettingsStore(file: string): SettingsStore {
  return {
    load: async () => {
      try {
        return JSON.parse(await fs.readFile(file, 'utf-8')) as unknown;
      } catch {
        return null;
      }
    },
    save: async (s) => {
      await fs.mkdir(join(file, '..'), { recursive: true });
      const tmp = `${file}.tmp`;
      await fs.writeFile(tmp, JSON.stringify(s, null, 2), 'utf-8');
      await fs.rename(tmp, file);
    },
  };
}

async function readSavedSettings(file: string): Promise<Partial<Settings>> {
  try {
    const r = SettingsSchema.partial().safeParse(JSON.parse(await fs.readFile(file, 'utf-8')));
    return r.success ? r.data : {};
  } catch {
    return {};
  }
}

async function boot(): Promise<void> {
  const userData = app.getPath('userData');
  const settingsFile = join(userData, 'settings.json');
  const saved = await readSavedSettings(settingsFile);
  const defaultWorkspace = join(app.getPath('documents'), 'ModuStaffroom');
  const workspaceDir = saved.workspaceDir && isAbsolute(saved.workspaceDir) ? saved.workspaceDir : defaultWorkspace;

  const storage = new FsStorage(workspaceDir);
  await storage.init();

  const cipher = new SafeStorageCipher(safeStorage);
  const secrets = new SecretStore(join(userData, 'secrets.json'), cipher);

  let current: Settings = { ...DEFAULT_SETTINGS, ...saved, workspaceDir };
  const engines = new EngineRegistry();
  engines.register(new MockEngine({ stepDelayMs: 700 }));
  engines.register(new ClaudeCliEngine({ getBin: () => current.claudeBin || 'claude', getFallbackCwd: () => storage.realDir('scratch') }));
  engines.register(new GeminiEngine(() => secrets.get('gemini'), () => current.geminiModel));
  engines.register(new OllamaEngine(() => current.ollamaUrl, () => current.ollamaModel));

  const orch = new Orchestrator({
    storage,
    engines,
    connectors: new ConnectorHost(), // 외부 연동은 기본 DryRun — 승인해도 실제로 보내지 않는다
    platform: 'electron',
    version: app.getVersion(),
    cipher,
    settingsStore: fileSettingsStore(settingsFile),
    initialSettings: current,
  });
  await orch.init();
  current = orch.getSettings();
  orch.events.on(() => {
    current = orch.getSettings();
  });
  orchestrator = orch;

  const handlers: Partial<Handlers> = {
    getSnapshot: () => orch.getSnapshot(),
    submitTask: (input: never) => orch.submitTask(input),
    decideApproval: (id: string, d: 'approved' | 'rejected', note?: string) => orch.decideApproval(id, d, note),
    retryTask: (id: string) => orch.retryTask(id),
    cancelTask: (id: string) => orch.cancelTask(id),
    chat: (agentId: string, text: string) => orch.chat(agentId, text),
    updateAgent: (id: string, patch: never) => orch.updateAgent(id, patch),
    updateSettings: async (patch: never) => {
      const s = await orch.updateSettings(patch);
      current = s;
      return s;
    },
    getBriefing: () => orch.getBriefing(),
    readOutput: (path: string, restored: boolean) => orch.readOutput(path, restored),
    scenarios: () => DEMO_SCENARIOS,
    refreshEngines: () => orch.refreshEngines(),
    pickWorkspace: async () => {
      if (!win) return null;
      const r = await dialog.showOpenDialog(win, { title: '작업 폴더 선택', properties: ['openDirectory', 'createDirectory'] });
      const dir = r.canceled ? undefined : r.filePaths[0];
      if (!dir) return null;
      await orch.updateSettings({ workspaceDir: dir });
      return dir;
    },
    setSecret: (name: 'gemini', value: string) => secrets.set(name, value.trim()),
    hasSecret: (name: 'gemini') => secrets.has(name),
  } as Partial<Handlers>;

  ipcMain.handle('staffroom:invoke', async (event, method: unknown, args: unknown) => {
    const url = event.senderFrame?.url ?? '';
    if (!win || event.sender !== win.webContents || url.split('#')[0].split('?')[0] !== indexUrl) {
      return { ok: false, error: '허용되지 않는 요청입니다.' };
    }
    return dispatch(handlers, method, args, (e) => console.error('[ipc]', method, e));
  });

  orch.events.on((e) => {
    if (win && !win.isDestroyed()) win.webContents.send('staffroom:event', e);
  });
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1360,
    height: 900,
    minWidth: 380,
    minHeight: 560,
    show: false,
    title: '모두의 교무실',
    backgroundColor: '#f4efe4',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '..', 'preload', 'index.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      devTools: isDev,
    },
  });
  win.once('ready-to-show', () => win?.show());
  win.on('closed', () => {
    win = null;
  });

  const wc = win.webContents;
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', (e, url) => {
    if (url.split('#')[0].split('?')[0] !== indexUrl) e.preventDefault();
  });
  wc.on('will-attach-webview', (e) => e.preventDefault());

  void win.loadFile(indexFile);
}

app.whenReady().then(async () => {
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  if (!isDev) Menu.setApplicationMenu(null);
  try {
    await boot();
  } catch (e) {
    dialog.showErrorBox('모두의 교무실', `시작하지 못했습니다.\n${e instanceof Error ? e.message : String(e)}`);
    app.exit(1);
    return;
  }
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => app.quit());

/** 종료 전에 저장 대기열을 비운다 */
app.on('before-quit', (e) => {
  if (quitting || !orchestrator) return;
  e.preventDefault();
  quitting = true;
  const o = orchestrator;
  o.dispose();
  void o.flush().finally(() => app.exit(0));
});
