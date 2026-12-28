/**
 * 화면(renderer)이 사용하는 API 인터페이스.
 * - Electron: preload가 IPC로 구현 (window.staffroom)
 * - 웹 데모: 같은 core를 페이지 안에서 직접 실행 (local-api)
 */
import type { Department } from './departments';
import type { AgentPatch, AgentProfile, ArrangeAction, Briefing, LoginTarget, NewAgentInput, SchoolCard, Settings, SettingsPatch, Snapshot, StaffroomEvent, SubmitTaskInput, Task, TraceEntry } from './types';
import type { DemoScenario } from './scenarios';
import type { NeisApi } from './neis';
import type { Skill, SkillInput } from './skills';
import type { TriggerInput, TriggerView } from './triggers';
import type { LoginConfig, LoginOutcome, LoginStatus } from './site-login';
import type { AttendCheck, AttendInput, LeaveInput, LeaveState, NeisWorkStatus } from './neis-work';
import type { TabPasteConfig, TabPasteStatus } from './tab-paste';

/** 암호화해 보관하는 값의 이름 */
export type SecretName = 'gemini' | 'neisKey' | 'certPassword' | 'telegramToken';
export const SECRET_NAMES = ['gemini', 'neisKey', 'certPassword', 'telegramToken'] as const;

/** Claude 계정 연결 상태 (Claude Code 로그인). 이메일·조직 같은 계정 정보는 담지 않는다. */
export interface ClaudeAccount {
  /** Claude Code 실행 파일을 찾았는가 */
  installed: boolean;
  loggedIn: boolean;
  /** 'claude.ai'(구독) · 'console'(API 결제) 등 */
  method: string;
  /** 'pro' · 'max' 등 (모르면 빈 문자열) */
  plan: string;
  login: {
    /** 브라우저 로그인을 기다리는 중 */
    pending: boolean;
    /** 브라우저가 안 열렸을 때 직접 열 로그인 주소 (claude.com / claude.ai 주소만) */
    url: string | null;
    /** 마지막 로그인 시도가 실패했을 때 이유 */
    error: string | null;
  };
}

/** 지난 업무 결과물 검색 결과 */
export interface MemoryHit {
  taskId: string;
  title: string;
  path: string;
  label: string;
  /** 일치한 부분 앞뒤 글 (실명 복원본) */
  snippet: string;
  updatedAt: number;
  score: number;
}

export type { CheckItem, UpdateInfo } from './checks';

export interface HwpStatus {
  /** 한컴오피스 한글(COM)이 설치되어 있는가 */
  available: boolean;
  /** 보안 승인 모듈이 등록되어 "접근 허용" 창 없이 변환되는가 */
  moduleRegistered: boolean;
}

export interface StaffroomApi extends NeisApi {
  readonly platform: 'web' | 'electron';
  getSnapshot(): Promise<Snapshot>;
  submitTask(input: SubmitTaskInput): Promise<Task>;
  decideApproval(id: string, decision: 'approved' | 'rejected', note?: string): Promise<void>;
  retryTask(taskId: string): Promise<void>;
  cancelTask(taskId: string): Promise<void>;
  /** 업무에 교사 지시를 더한다 (작성 중이면 끝난 뒤 바로 반영, 아니면 다시 작성) */
  steerTask(taskId: string, text: string): Promise<void>;
  /** true: 지금 단계가 끝나면 멈춤 / false: 멈춘 업무 이어서 진행 */
  holdTask(taskId: string, hold: boolean): Promise<void>;
  /** 대기줄 정리 (급한 일 · 순서 · 넘기기) */
  arrangeTask(taskId: string, action: ArrangeAction): Promise<void>;
  /** 업무 진행 기록 (작업 화면) */
  getTaskTrace(taskId: string): Promise<TraceEntry[]>;
  /** 교무 스킬 (업무에 맞춰 작성 지침을 붙인다) */
  listSkills(): Promise<Skill[]>;
  setSkillEnabled(id: string, enabled: boolean): Promise<Skill[]>;
  saveSkill(input: SkillInput): Promise<Skill[]>;
  deleteSkill(id: string): Promise<Skill[]>;
  /** 예약 작업 (아침 브리핑·정기 업무) */
  listTriggers(): Promise<TriggerView[]>;
  saveTrigger(input: TriggerInput): Promise<TriggerView[]>;
  deleteTrigger(id: string): Promise<TriggerView[]>;
  runTrigger(id: string): Promise<void>;
  /** 지난 업무 결과물 찾기 */
  searchMemory(query: string): Promise<MemoryHit[]>;
  chat(agentId: string, text: string): Promise<string>;
  updateAgent(id: string, patch: AgentPatch): Promise<void>;
  createAgent(input: NewAgentInput): Promise<AgentProfile>;
  deleteAgent(id: string): Promise<void>;
  resetAgent(id: string): Promise<void>;
  /** 부서 목록을 통째로 저장한다 (이름 바꾸기·추가·삭제·순서) */
  saveDepartments(list: Department[]): Promise<Department[]>;
  setSchoolCard(card: SchoolCard): Promise<SchoolCard>;
  /** 업무 사이트 자동 로그인 (Windows 데스크톱 앱에서만 동작, 웹 데모는 안내만) */
  getLoginStatus(): Promise<LoginStatus>;
  saveLoginConfig(cfg: LoginConfig): Promise<LoginStatus>;
  launchSite(target: LoginTarget): Promise<LoginOutcome>;
  updateSettings(patch: SettingsPatch): Promise<Settings>;
  getBriefing(): Promise<Briefing>;
  readOutput(path: string, restored: boolean): Promise<string>;
  scenarios(): Promise<DemoScenario[]>;
  /** 엔진 연결 상태를 캐시 없이 다시 확인한다 */
  refreshEngines(): Promise<Snapshot['engines']>;
  onEvent(cb: (e: StaffroomEvent) => void): () => void;
  /** 아래는 Electron에서만 제공 */
  pickWorkspace?(): Promise<string | null>;
  setSecret?(name: SecretName, value: string): Promise<void>;
  hasSecret?(name: SecretName): Promise<boolean>;
  /** 결과물을 Word·한글 파일로 저장 (작업 폴더 exports/). 한글은 한컴오피스가 설치된 PC에서만 */
  exportOutput?(path: string, format: 'docx' | 'hwp'): Promise<{ file: string; name: string }>;
  /** 저장한 파일을 탐색기에서 보여 준다 */
  showExport?(file: string): Promise<void>;
  getHwpStatus?(): Promise<HwpStatus>;
  /** 준비 상태 점검 (Claude Code·작업 폴더·나이스·인증서 프로그램·한글·업데이트) */
  runChecks?(): Promise<import('./checks').CheckItem[]>;
  checkUpdate?(): Promise<import('./checks').UpdateInfo>;
  /** 정해진 안내 페이지만 연다 (설치 안내·내려받기) */
  openGuide?(kind: 'claude-install' | 'release'): Promise<void>;
  /** 텔레그램 시험 알림 보내기 */
  testTelegram?(): Promise<void>;
  /** 한글 보안 승인 모듈을 골라 등록한다 (확인 창을 거친다) */
  setupHwpModule?(): Promise<HwpStatus>;
  /** 나이스 입력 — 선생님이 도구 화면에서 단추를 눌렀을 때만. 에이전트는 부르지 못한다 */
  neisWorkStatus?(): Promise<NeisWorkStatus>;
  /** 복무 1단계: 신청 창에 채우기 */
  neisLeaveFill?(input: LeaveInput): Promise<LeaveState>;
  /** 복무 2단계: 승인요청을 누르고 결재선 목록을 읽는다 */
  neisLeaveRequest?(token: string): Promise<LeaveState>;
  /** 복무 3단계: 고른 결재선으로 상신 */
  neisLeaveSubmit?(token: string, lineName: string): Promise<LeaveState>;
  neisLeaveCancel?(): Promise<LeaveState>;
  /** 출결 1단계: 나이스 화면과 대조 (읽기만) */
  neisAttendCheck?(input: AttendInput): Promise<AttendCheck>;
  /** 출결 2단계: 대조한 내용을 저장하고 다시 조회 */
  neisAttendSave?(token: string): Promise<{ message: string; verified: boolean }>;
  /** 모두의 복붙 켜기·끄기·상태 */
  tabPasteOn?(config: TabPasteConfig): Promise<TabPasteStatus>;
  tabPasteOff?(): Promise<TabPasteStatus>;
  tabPasteStatus?(): Promise<TabPasteStatus>;
  /** Claude 계정 연결 — 브라우저에서 claude.ai 로그인 (Claude Code 공식 로그인 절차) */
  getClaudeAccount?(): Promise<ClaudeAccount>;
  startClaudeLogin?(): Promise<ClaudeAccount>;
  /** 브라우저가 앱으로 결과를 못 돌려줄 때 화면에 나온 코드를 붙여 넣는다 */
  sendClaudeLoginCode?(code: string): Promise<ClaudeAccount>;
  cancelClaudeLogin?(): Promise<ClaudeAccount>;
  /** 로그인 주소를 기본 브라우저로 연다 (claude.com / claude.ai 주소만) */
  openClaudeLoginPage?(): Promise<void>;
}

/** IPC로 호출 가능한 메서드 이름(화이트리스트) */
export const API_METHODS = [
  'getSnapshot',
  'submitTask',
  'decideApproval',
  'retryTask',
  'cancelTask',
  'steerTask',
  'holdTask',
  'arrangeTask',
  'getTaskTrace',
  'listSkills',
  'setSkillEnabled',
  'saveSkill',
  'deleteSkill',
  'listTriggers',
  'saveTrigger',
  'deleteTrigger',
  'runTrigger',
  'searchMemory',
  'exportOutput',
  'showExport',
  'getHwpStatus',
  'runChecks',
  'checkUpdate',
  'openGuide',
  'testTelegram',
  'setupHwpModule',
  'chat',
  'updateAgent',
  'createAgent',
  'deleteAgent',
  'resetAgent',
  'saveDepartments',
  'setSchoolCard',
  'neisSearchSchools',
  'neisMeals',
  'neisTimetable',
  'neisSchedule',
  'getLoginStatus',
  'saveLoginConfig',
  'launchSite',
  'updateSettings',
  'getBriefing',
  'readOutput',
  'scenarios',
  'refreshEngines',
  'pickWorkspace',
  'setSecret',
  'hasSecret',
  'neisWorkStatus',
  'neisLeaveFill',
  'neisLeaveRequest',
  'neisLeaveSubmit',
  'neisLeaveCancel',
  'neisAttendCheck',
  'neisAttendSave',
  'tabPasteOn',
  'tabPasteOff',
  'tabPasteStatus',
  'getClaudeAccount',
  'startClaudeLogin',
  'sendClaudeLoginCode',
  'cancelClaudeLogin',
  'openClaudeLoginPage',
] as const;
export type ApiMethod = (typeof API_METHODS)[number];
