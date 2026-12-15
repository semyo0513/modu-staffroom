/**
 * 화면(renderer)이 사용하는 API 인터페이스.
 * - Electron: preload가 IPC로 구현 (window.staffroom)
 * - 웹 데모: 같은 core를 페이지 안에서 직접 실행 (local-api)
 */
import type { AgentPatch, AgentProfile, Briefing, LoginTarget, NewAgentInput, SchoolCard, Settings, SettingsPatch, Snapshot, StaffroomEvent, SubmitTaskInput, Task } from './types';
import type { DemoScenario } from './scenarios';
import type { NeisApi } from './neis';
import type { LoginConfig, LoginOutcome, LoginStatus } from './site-login';

/** 암호화해 보관하는 값의 이름 */
export type SecretName = 'gemini' | 'neisKey' | 'certPassword';
export const SECRET_NAMES = ['gemini', 'neisKey', 'certPassword'] as const;

export interface StaffroomApi extends NeisApi {
  readonly platform: 'web' | 'electron';
  getSnapshot(): Promise<Snapshot>;
  submitTask(input: SubmitTaskInput): Promise<Task>;
  decideApproval(id: string, decision: 'approved' | 'rejected', note?: string): Promise<void>;
  retryTask(taskId: string): Promise<void>;
  cancelTask(taskId: string): Promise<void>;
  chat(agentId: string, text: string): Promise<string>;
  updateAgent(id: string, patch: AgentPatch): Promise<void>;
  createAgent(input: NewAgentInput): Promise<AgentProfile>;
  deleteAgent(id: string): Promise<void>;
  resetAgent(id: string): Promise<void>;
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
}

/** IPC로 호출 가능한 메서드 이름(화이트리스트) */
export const API_METHODS = [
  'getSnapshot',
  'submitTask',
  'decideApproval',
  'retryTask',
  'cancelTask',
  'chat',
  'updateAgent',
  'createAgent',
  'deleteAgent',
  'resetAgent',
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
] as const;
export type ApiMethod = (typeof API_METHODS)[number];
