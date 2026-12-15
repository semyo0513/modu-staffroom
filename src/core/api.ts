/**
 * 화면(renderer)이 사용하는 API 인터페이스.
 * - Electron: preload가 IPC로 구현 (window.staffroom)
 * - 웹 데모: 같은 core를 페이지 안에서 직접 실행 (local-api)
 */
import type { AgentPatch, Briefing, Settings, SettingsPatch, Snapshot, StaffroomEvent, SubmitTaskInput, Task } from './types';
import type { DemoScenario } from './scenarios';

export interface StaffroomApi {
  readonly platform: 'web' | 'electron';
  getSnapshot(): Promise<Snapshot>;
  submitTask(input: SubmitTaskInput): Promise<Task>;
  decideApproval(id: string, decision: 'approved' | 'rejected', note?: string): Promise<void>;
  retryTask(taskId: string): Promise<void>;
  cancelTask(taskId: string): Promise<void>;
  chat(agentId: string, text: string): Promise<string>;
  updateAgent(id: string, patch: AgentPatch): Promise<void>;
  updateSettings(patch: SettingsPatch): Promise<Settings>;
  getBriefing(): Promise<Briefing>;
  readOutput(path: string, restored: boolean): Promise<string>;
  scenarios(): Promise<DemoScenario[]>;
  /** 엔진 연결 상태를 캐시 없이 다시 확인한다 */
  refreshEngines(): Promise<Snapshot['engines']>;
  onEvent(cb: (e: StaffroomEvent) => void): () => void;
  /** 아래는 Electron에서만 제공 */
  pickWorkspace?(): Promise<string | null>;
  setSecret?(name: 'gemini', value: string): Promise<void>;
  hasSecret?(name: 'gemini'): Promise<boolean>;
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
