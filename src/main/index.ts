/**
 * Electron 메인 프로세스 — 창 생성, 보안 설정, 코어(Orchestrator)와 IPC 연결.
 *
 * 보안 원칙: contextIsolation + sandbox, Node 통합 끔, 외부 이동·새 창·권한 요청 전부 거부,
 * IPC는 허용 목록 + 인자 검증 + 발신자 확인.
 */
import { app, BrowserWindow, clipboard, dialog, globalShortcut, ipcMain, Menu, nativeImage, net, Notification, safeStorage, session, shell, Tray } from 'electron';
import { promises as fs } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ConnectorHost } from '../core/connectors';
import { GeminiEngine } from '../core/engines/gemini';
import { MockEngine } from '../core/engines/mock';
import { OllamaEngine } from '../core/engines/ollama';
import { EngineRegistry } from '../core/engines/registry';
import { Orchestrator, type SettingsStore } from '../core/orchestrator';
import { CachedNeis, NEIS_HUB, NeisClient, createNeisApi, dateToYmd, type FetchLike } from '../core/neis';
import { DEMO_SCENARIOS } from '../core/scenarios';
import { isAllowedSiteUrl, TARGET_LABEL } from '../core/site-login';
import { migrateGeminiModel } from '../core/gemini-model';
import { DEFAULT_SETTINGS, SettingsSchema, type Settings } from '../core/types';
import { ClaudeCliEngine } from './claude-cli-engine';
import { CodexEngine } from './codex-engine';
import { FsStorage } from './fs-storage';
import { dispatch, type Handlers } from './ipc';
import { LoginService, defaultAgentState, defaultCertNames } from './login-service';
import { SiteWindow } from './site-driver';
import { ChromeHost, ChromeSession, findChromium, findNeisPage } from './chrome-driver';
import { NeisWork } from './neis-work';
import { TabPaste, startKeySender } from './tab-paste';
import tray16 from './assets/tray-16.png';
import tray20 from './assets/tray-20.png';
import tray24 from './assets/tray-24.png';
import tray32 from './assets/tray-32.png';
import { SafeStorageCipher, SecretStore, type SecretName } from './secrets';
import { convertDocxToHwp, hwpAvailable, hwpModuleRegistered, registerHwpModule } from './hwp-export';
import { markdownToDocx } from '../core/docx';
import type { TriggerInput } from '../core/triggers';
import { CLAUDE_INSTALL_URL, RELEASES_URL, compareVersions, type CheckItem, type UpdateInfo } from '../core/checks';
import { UserError, safeFileName } from '../core/util';

const isDev = !app.isPackaged && process.argv.includes('--dev');
const indexFile = join(__dirname, '..', 'renderer', 'index.html');
const indexUrl = pathToFileURL(indexFile).href;

let win: BrowserWindow | null = null;
let orchestrator: Orchestrator | null = null;
let quitting = false;
let loginService: LoginService | null = null;
let chromeHost: ChromeHost | null = null;
let tabPaste: TabPaste | null = null;
let tray: Tray | null = null;
let trayHintShown = false;

if (!app.requestSingleInstanceLock()) {
  app.quit();
}
app.on('second-instance', () => showWindow());
if (process.platform === 'win32') app.setAppUserModelId('kr.changsun.modu-staffroom');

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
    const r = SettingsSchema.partial().safeParse(migrateGeminiModel(JSON.parse(await fs.readFile(file, 'utf-8')) as object));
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
  const claudeEngine = new ClaudeCliEngine({ getBin: () => current.claudeBin || 'claude', getFallbackCwd: () => storage.realDir('scratch') });
  engines.register(claudeEngine);
  engines.register(new CodexEngine({ getCwd: () => storage.realDir('scratch') }));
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
    briefingSource: () => briefingLines(),
  });
  await orch.init();
  current = orch.getSettings();
  orch.events.on(() => {
    current = orch.getSettings();
  });
  orchestrator = orch;

  // NEIS 교육정보 개방포털 — 공개 학교 정보(급식·시간표·학사일정). Chromium 네트워크(net.fetch)로 시스템 프록시를 따른다.
  let neisKey: string | undefined = (await secrets.get('neisKey').catch(() => null)) ?? undefined;
  const neisFetch: FetchLike = (url, init) => {
    if (!url.startsWith(NEIS_HUB)) throw new Error('허용되지 않은 주소');
    return net.fetch(url, { signal: init.signal, headers: init.headers });
  };
  const neisSource = new CachedNeis(new NeisClient(neisFetch, () => neisKey));
  const neisApi = createNeisApi(neisSource, () => orch.getSchoolCard());
  // 아침 브리핑에 넣는 오늘의 학교 정보 (학교를 골라 두었을 때만)
  briefingLines = async () => {
    if (!orch.getSchoolCard().neis) return [];
    const today = dateToYmd(new Date());
    const out: string[] = [];
    const [meals, events] = await Promise.allSettled([neisApi.neisMeals({ from: today, to: today }), neisApi.neisSchedule({ from: today, to: today })]);
    if (events.status === 'fulfilled') for (const e of events.value.items.slice(0, 4)) out.push(`학사일정: ${e.name}${e.dayType && e.dayType !== '해당없음' ? ` (${e.dayType})` : ''}`);
    if (meals.status === 'fulfilled') {
      const lunch = meals.value.items.find((m) => m.type.includes('중식')) ?? meals.value.items[0];
      if (lunch) out.push(`${lunch.type}: ${lunch.dishes.map((d) => d.name).slice(0, 7).join(', ')}`);
    }
    return out;
  };

  // 업무 사이트 자동 로그인 — 로그인 창은 앱 화면과 분리된 세션에서 열린다
  const sitePartition = 'persist:site-login';
  const siteSession = session.fromPartition(sitePartition);
  siteSession.setPermissionRequestHandler((_wc, permission, cb, details) => cb(permission.includes('local-network') && isAllowedSiteUrl(details.requestingUrl)));
  siteSession.setPermissionCheckHandler((_wc, permission, origin) => permission.includes('local-network') && isAllowedSiteUrl(origin));
  siteSession.on('will-download', (e) => e.preventDefault());
  // 에듀파인·나이스는 이 PC의 크롬(없으면 엣지)으로 연다 — 앱 안의 창에서는 문서 열람 팝업이 뜨지 않았다.
  // 크롬·엣지가 모두 없을 때만 앱 안의 창(SiteWindow)으로 연다.
  const chromium = process.platform === 'win32' ? findChromium() : null;
  chromeHost = chromium ? new ChromeHost(chromium.exe, chromium.label, join(userData, 'chrome-site-profile')) : null;
  const confirmTakeover = async (message: string) => {
    const opts = { type: 'question' as const, buttons: ['기존 접속 끊고 계속', '취소'], defaultId: 1, cancelId: 1, title: '다른 곳에서 접속 중', message: '다른 곳에서 이미 접속 중이에요.', detail: `계속하면 다른 곳(학교 PC 등)의 접속이 끊겨요.\n\n사이트 안내: ${message.slice(0, 160)}` };
    const r = win && !win.isDestroyed() ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts);
    return r.response === 0;
  };
  const host = chromeHost;
  const login = new LoginService({
    file: join(userData, 'login.json'),
    platform: process.platform,
    secrets,
    cipherAvailable: () => cipher.available,
    agentState: defaultAgentState,
    certNames: defaultCertNames,
    emit: (progress) => orch.events.emit({ type: 'login', progress }),
    openWindow: (target) =>
      host
        ? new ChromeSession({ host, confirmTakeover })
        : new SiteWindow({ partition: sitePartition, title: `업무 사이트 · ${TARGET_LABEL[target]}`, confirmTakeover }),
  });
  await login.load();
  loginService = login;

  // 나이스 입력(복무·출결) — 선생님이 도구 화면에서 누를 때만. 이미 로그인된 업무용 크롬에서만 움직인다
  const neisWork = new NeisWork({
    findPage: async () => (host ? findNeisPage(host) : null),
    log: (event, detail) => void orch.noteTool(event, detail).catch(() => undefined),
  });
  // 모두의 복붙 — 켜기 전에는 단축키도 도우미 프로그램도 없다
  const paste = new TabPaste({
    platform: process.platform,
    shortcuts: { register: (k, cb) => globalShortcut.register(k, cb), unregister: (k) => globalShortcut.unregister(k) },
    clipboard: {
      read: () => clipboard.readText(),
      write: (t) => clipboard.writeText(t),
      keep: () => {
        const [text, html, rtf] = [clipboard.readText(), clipboard.readHTML(), clipboard.readRTF()];
        return () => clipboard.write({ text, ...(html ? { html } : {}), ...(rtf ? { rtf } : {}) });
      },
    },
    startSender: () => startKeySender(),
    emit: (status) => {
      orch.events.emit({ type: 'tabPaste', status });
      // 선생님은 다른 프로그램을 보고 있으므로, 멈췄을 때만 알림으로 알린다 (자료 내용은 넣지 않는다)
      if ((status.state === 'error' || status.state === 'stopped') && status.on && !win?.isFocused() && Notification.isSupported()) new Notification({ title: '모두의 복붙', body: status.message, silent: true }).show();
    },
  });
  tabPaste = paste;

  const handlers: Partial<Handlers> = {
    neisWorkStatus: async () => {
      const reason = !host ? '나이스 입력은 크롬(또는 엣지)이 있는 Windows PC에서만 쓸 수 있어요.' : '';
      const connected = !reason && (await neisWork.connected());
      return { available: !reason, connected, message: reason || (connected ? '나이스에 연결됐어요.' : "'학교' 화면에서 나이스를 열어 로그인해 주세요."), leave: neisWork.leaveState() };
    },
    neisLeaveFill: (input: never) => neisWork.leaveFill(input),
    neisLeaveRequest: (token: string) => neisWork.leaveRequest(token),
    neisLeaveSubmit: (token: string, line: string) => neisWork.leaveSubmit(token, line),
    neisLeaveCancel: () => neisWork.leaveCancel(),
    neisAttendCheck: (input: never) => neisWork.attendCheck(input),
    neisAttendSave: (token: string) => neisWork.attendSave(token),
    tabPasteOn: (config: never) => paste.on(config),
    tabPasteOff: async () => paste.off(),
    tabPasteStatus: async () => paste.get(),
    getSnapshot: () => orch.getSnapshot(),
    submitTask: (input: never) => orch.submitTask(input),
    decideApproval: (id: string, d: 'approved' | 'rejected', note?: string) => orch.decideApproval(id, d, note),
    retryTask: (id: string) => orch.retryTask(id),
    cancelTask: (id: string) => orch.cancelTask(id),
    steerTask: (id: string, text: string) => orch.steerTask(id, text),
    holdTask: (id: string, hold: boolean) => orch.holdTask(id, hold),
    arrangeTask: (id: string, action: never) => orch.arrangeTask(id, action),
    saveDepartments: (list: never) => orch.saveDepartments(list),
    getTaskTrace: (id: string) => orch.getTaskTrace(id),
    // 결과물을 Word(docx)·한글(hwp) 파일로 작업 폴더의 exports/<업무ID>/에 저장한다 (실명 복원본)
    exportOutput: async (path: string, format: 'docx' | 'hwp') => {
      const md = await orch.readOutput(path, true);
      const m = /^outputs\/([^/]+)\//.exec(path);
      const task = m ? orch.getTask(m[1]!) : undefined;
      if (!m || !task) throw new UserError('업무를 찾을 수 없어요.');
      const label = task.outputs.find((o) => o.path === path)?.label ?? '결과';
      const base = safeFileName(`${task.title} - ${label}`, '결과').slice(0, 80);
      const dir = await storage.realDir(`exports/${task.id}`);
      if (!dir) throw new UserError('저장할 폴더를 만들지 못했어요.');
      const docx = join(dir, `${base}.docx`);
      await fs.writeFile(docx, markdownToDocx(md, base));
      if (format === 'docx') return { file: docx, name: `${base}.docx` };
      if (!(await hwpAvailable())) throw new UserError('이 컴퓨터에서 한컴오피스 한글을 찾지 못했어요. Word(docx) 파일로 저장해 한글에서 열어 주세요.');
      const hwp = join(dir, `${base}.hwp`);
      await convertDocxToHwp(docx, hwp);
      return { file: hwp, name: `${base}.hwp` };
    },
    showExport: async (file: string) => {
      const root = await storage.realDir('exports');
      const rel = root ? relative(root, file) : '..';
      if (!root || !isAbsolute(file) || rel.startsWith('..') || isAbsolute(rel) || rel.split(sep).includes('..')) throw new UserError('열 수 없는 파일이에요.');
      shell.showItemInFolder(file);
    },
    testTelegram: async () => {
      if (!testTelegramRef) throw new UserError('아직 준비되지 않았어요.');
      await testTelegramRef();
    },
    getHwpStatus: async () => ({ available: await hwpAvailable(), moduleRegistered: await hwpModuleRegistered() }),
    setupHwpModule: async () => {
      if (!win) throw new UserError('창이 없어요.');
      const pick = await dialog.showOpenDialog(win, { title: '한글 보안 승인 모듈(FilePathCheckerModule.dll) 선택', properties: ['openFile'], filters: [{ name: 'DLL', extensions: ['dll'] }] });
      const dll = pick.canceled ? undefined : pick.filePaths[0];
      if (!dll) return { available: await hwpAvailable(), moduleRegistered: await hwpModuleRegistered() };
      const ok = await dialog.showMessageBox(win, {
        type: 'question',
        buttons: ['등록', '취소'],
        defaultId: 1,
        cancelId: 1,
        title: '한글 자동 변환 승인',
        message: '이 모듈을 한글 자동화 보안 승인 모듈로 등록할까요?',
        detail: `${dll}\n\n등록하면 한글이 "접근 허용" 창 없이 파일을 열고 저장해요. 한컴에서 받은 모듈인지 확인한 뒤 등록하세요. (사용자 레지스트리 HKCU\\Software\\HNC\\HwpAutomation\\Modules)`,
      });
      if (ok.response === 0) await registerHwpModule(dll);
      return { available: await hwpAvailable(), moduleRegistered: await hwpModuleRegistered() };
    },
    listSkills: () => orch.listSkills(),
    setSkillEnabled: (id: string, on: boolean) => orch.setSkillEnabled(id, on),
    saveSkill: (input: never) => orch.saveSkill(input),
    deleteSkill: (id: string) => orch.deleteSkill(id),
    listTriggers: async () => orch.listTriggers(),
    saveTrigger: (input: TriggerInput) => orch.saveTrigger(input),
    deleteTrigger: (id: string) => orch.deleteTrigger(id),
    runTrigger: (id: string) => orch.runTrigger(id),
    searchMemory: (q: string) => orch.searchMemory(q),
    chat: (agentId: string, text: string) => orch.chat(agentId, text),
    updateAgent: (id: string, patch: never) => orch.updateAgent(id, patch),
    createAgent: (input: never) => orch.createAgent(input),
    deleteAgent: (id: string) => orch.deleteAgent(id),
    resetAgent: (id: string) => orch.resetAgent(id),
    setSchoolCard: (card: never) => orch.setSchoolCard(card),
    neisSearchSchools: (q: never) => neisApi.neisSearchSchools(q),
    neisMeals: (q: never) => neisApi.neisMeals(q),
    neisTimetable: (q: never) => neisApi.neisTimetable(q),
    neisSchedule: (q: never) => neisApi.neisSchedule(q),
    getLoginStatus: async () => login.status(await secrets.has('certPassword')),
    saveLoginConfig: async (cfg: never) => {
      await login.save(cfg);
      return login.status(await secrets.has('certPassword'));
    },
    launchSite: (target: never) => login.launch(target),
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
    setSecret: async (name: SecretName, value: string) => {
      // 암호는 앞뒤 공백을 지우지 않는다(공백이 포함된 암호도 있을 수 있다). 인증키·API 키는 지운다.
      await secrets.set(name, name === 'certPassword' ? value : value.trim());
      if (name === 'neisKey') {
        neisKey = value.trim() || undefined;
        neisSource.clear();
      }
      if (name === 'certPassword') await login.passwordChanged();
    },
    hasSecret: (name: SecretName) => secrets.has(name),
    // Claude 계정 연결 — Claude Code 공식 로그인(브라우저에서 claude.ai 로그인). 앱은 암호·토큰을 다루지 않는다.
    getClaudeAccount: () => claudeEngine.account(),
    startClaudeLogin: () => claudeEngine.startLogin(),
    sendClaudeLoginCode: (code: string) => claudeEngine.sendLoginCode(code),
    cancelClaudeLogin: () => claudeEngine.cancelLogin(),
    checkUpdate: () => checkUpdate(),
    openGuide: async (kind: 'claude-install' | 'release') => {
      await shell.openExternal(kind === 'release' ? RELEASES_URL : CLAUDE_INSTALL_URL);
    },
    runChecks: async (): Promise<CheckItem[]> => {
      const out: CheckItem[] = [];
      const [acct, ws, neisOk, agent, hwp, upd] = await Promise.allSettled([
        claudeEngine.account(),
        (async () => {
          await storage.write('scratch/.write-test', 'ok');
          await storage.remove('scratch/.write-test');
        })(),
        (async () => {
          const ac = new AbortController();
          const t = setTimeout(() => ac.abort(), 6000);
          try {
            const r = await net.fetch(`${NEIS_HUB}schoolInfo?Type=json&pIndex=1&pSize=1`, { signal: ac.signal });
            return r.ok;
          } finally {
            clearTimeout(t);
          }
        })(),
        defaultAgentState(),
        hwpAvailable(),
        checkUpdate(),
      ]);
      const settings = orch.getSettings();
      if (acct.status === 'fulfilled' && acct.value.installed) {
        out.push(
          acct.value.loggedIn
            ? { id: 'claude', label: 'Claude Code', state: 'ok', required: true, detail: `설치·로그인됨${acct.value.plan ? ` (${acct.value.plan} 구독)` : ''}` }
            : { id: 'claude', label: 'Claude Code', state: 'err', required: true, detail: '설치되어 있지만 로그인이 필요해요.', action: 'claude-login' },
        );
      } else out.push({ id: 'claude', label: 'Claude Code', state: settings.demoMode ? 'warn' : 'err', required: true, detail: '설치되어 있지 않아요. 안내에 따라 설치한 뒤 다시 점검하세요. (데모 모드는 없이도 돼요)', action: 'claude-install' });
      out.push(
        ws.status === 'fulfilled'
          ? { id: 'workspace', label: '작업 폴더', state: 'ok', required: true, detail: settings.workspaceDir }
          : { id: 'workspace', label: '작업 폴더', state: 'err', required: true, detail: '작업 폴더에 쓸 수 없어요. 다른 폴더를 골라 주세요.', action: 'pick-folder' },
      );
      out.push(
        neisOk.status === 'fulfilled' && neisOk.value
          ? { id: 'neis', label: '나이스 교육정보(급식·학사일정)', state: orch.getSchoolCard().neis ? 'ok' : 'warn', required: false, detail: orch.getSchoolCard().neis ? '연결됨' : '연결됨 — 학교를 골라 두면 아침 브리핑에 급식·일정이 들어가요.', action: orch.getSchoolCard().neis ? undefined : 'school' }
          : { id: 'neis', label: '나이스 교육정보(급식·학사일정)', state: 'warn', required: false, detail: '교육정보 개방포털에 연결하지 못했어요. 학교 망·프록시를 확인해 주세요.' },
      );
      if (process.platform === 'win32') {
        const a = agent.status === 'fulfilled' ? agent.value : { installed: false, running: false };
        out.push({ id: 'kcase', label: '인증서 프로그램(업무 사이트 로그인)', state: a.running ? 'ok' : 'warn', required: false, detail: a.running ? '실행 중' : a.installed ? '설치됨 — 실행 중이 아니에요(로그인할 때 켜져 있어야 해요).' : '설치되어 있지 않아요 (업무 사이트 자동 로그인을 쓸 때만 필요).' });
        out.push({ id: 'hwp', label: '한컴오피스 한글', state: hwp.status === 'fulfilled' && hwp.value ? 'ok' : 'warn', required: false, detail: hwp.status === 'fulfilled' && hwp.value ? '설치됨 — 결과물을 한글로 저장할 수 있어요.' : '없음 — Word로 저장해 한글에서 열 수 있어요.' });
      }
      if (upd.status === 'fulfilled') {
        const u = upd.value;
        out.push(u.latest === null ? { id: 'update', label: '업데이트', state: 'warn', required: false, detail: `현재 ${u.current} · 새 버전을 확인하지 못했어요.` } : u.newer ? { id: 'update', label: '업데이트', state: 'warn', required: false, detail: `새 버전 ${u.latest}이 나왔어요 (현재 ${u.current}).`, action: 'release' } : { id: 'update', label: '업데이트', state: 'ok', required: false, detail: `최신 버전이에요 (${u.current}).` });
      }
      return out;
    },
    openClaudeLoginPage: async () => {
      const url = claudeEngine.pendingLoginUrl();
      if (url) await shell.openExternal(url);
    },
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
    if (e.type === 'notify') {
      // 화면이 앞에 있으면 앱 안의 토스트로 충분하다 — 창이 숨었거나 다른 창 뒤에 있을 때만 데스크톱 알림
      const focused = !!win && !win.isDestroyed() && win.isVisible() && win.isFocused();
      if (!focused && Notification.isSupported()) {
        const n = new Notification({ title: `모두의 교무실 · ${e.title}`, body: orch.restoreText(e.body).slice(0, 240), silent: e.level !== 'warn' });
        n.on('click', () => showWindow());
        n.show();
      }
      const s = orch.getSettings();
      if (s.telegramNotify && s.telegramChatId && !s.demoMode) void sendTelegram(`[모두의 교무실] ${e.title}\n${e.plain}`).catch(() => undefined);
    }
  });

  // 텔레그램 알림 — 비식별 상태 글만 보낸다(실명 복원 없음). 봇 토큰은 암호화 저장소에서만 읽는다.
  async function sendTelegram(text: string): Promise<void> {
    const token = await secrets.get('telegramToken');
    const chat = orch.getSettings().telegramChatId;
    if (!token || !/^\d{5,15}:[A-Za-z0-9_-]{20,80}$/.test(token)) throw new UserError('텔레그램 봇 토큰을 먼저 저장해 주세요.');
    if (!chat) throw new UserError('텔레그램 대화방 번호를 먼저 입력해 주세요.');
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), 10_000);
    try {
      const r = await net.fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chat, text: text.slice(0, 1000), disable_web_page_preview: true }),
        signal: ac.signal,
      });
      if (!r.ok) throw new UserError(`텔레그램이 보내기를 거절했어요 (${r.status}). 토큰과 대화방 번호, 봇에게 먼저 말을 걸었는지 확인해 주세요.`);
    } finally {
      clearTimeout(t);
    }
  }
  testTelegramRef = () => sendTelegram('[모두의 교무실] 시험 알림이에요. 이 메시지가 보이면 알림 연결이 된 거예요.');

  // 예약 작업 — 앱(또는 트레이)이 켜져 있는 동안 1분마다 확인
  orch.startScheduler();
}

let briefingLines: () => Promise<string[]> = async () => [];

/** GitHub 공개 릴리스에서 최신 판을 읽는다 (자동 설치는 하지 않고 알려만 준다) */
let updateCache: { at: number; info: UpdateInfo } | null = null;
async function checkUpdate(): Promise<UpdateInfo> {
  const current = app.getVersion();
  if (updateCache && Date.now() - updateCache.at < 30 * 60_000) return updateCache.info;
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 8000);
  try {
    const r = await net.fetch('https://api.github.com/repos/semyo0513/modu-staffroom/releases/latest', { signal: ac.signal, headers: { Accept: 'application/vnd.github+json' } });
    // 아직 공개 릴리스가 하나도 없으면 404 — 지금 판이 최신이다
    if (r.status === 404) return { current, latest: current, newer: false, url: RELEASES_URL };
    if (!r.ok) return { current, latest: null, newer: false, url: null };
    const j = (await r.json()) as { tag_name?: unknown };
    const latest = typeof j.tag_name === 'string' ? j.tag_name.slice(0, 30) : null;
    const info: UpdateInfo = { current, latest, newer: !!latest && compareVersions(latest, current) > 0, url: RELEASES_URL };
    updateCache = { at: Date.now(), info };
    return info;
  } catch {
    return { current, latest: null, newer: false, url: null };
  } finally {
    clearTimeout(t);
  }
}
let testTelegramRef: (() => Promise<void>) | null = null;

function showWindow(): void {
  if (!win || win.isDestroyed()) createWindow();
  else {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }
}

function createTray(): void {
  if (tray) return;
  try {
    // 화면 배율(100~200%)마다 또렷하게 보이도록 크기별 그림을 함께 넣는다
    const icon = nativeImage.createEmpty();
    for (const [scaleFactor, dataURL] of [[1, tray16], [1.25, tray20], [1.5, tray24], [2, tray32]] as const) icon.addRepresentation({ scaleFactor, dataURL });
    tray = new Tray(icon);
  } catch {
    return;
  }
  tray.setToolTip('모두의 교무실');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: '모두의 교무실 열기', click: () => showWindow() },
      { label: '아침 브리핑 지금 만들기', click: () => void orchestrator?.runTrigger('morning-brief').catch(() => undefined) },
      { type: 'separator' },
      { label: '끝내기', click: () => app.quit() },
    ]),
  );
  tray.on('click', () => showWindow());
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
  // 창을 닫아도 트레이에 남아 예약 작업·알림을 계속한다 (설정에서 끌 수 있음)
  win.on('close', (e) => {
    if (quitting || !orchestrator?.getSettings().keepInTray || !tray) return;
    e.preventDefault();
    win?.hide();
    if (!trayHintShown && Notification.isSupported()) {
      trayHintShown = true;
      new Notification({ title: '모두의 교무실', body: '알림 영역(트레이)에서 계속 실행 중이에요. 완전히 끄려면 트레이 아이콘을 오른쪽 클릭해 [끝내기]를 누르세요.', silent: true }).show();
    }
  });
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
  createTray();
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
  tabPaste?.off();
  loginService?.closeAll();
  chromeHost?.detach(); // 크롬 창은 열어 둔다 — 작업 중인 문서를 잃지 않게
  tray?.destroy();
  tray = null;
  void o.flush().finally(() => app.exit(0));
});
