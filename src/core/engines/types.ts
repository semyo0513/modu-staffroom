/**
 * 엔진 어댑터 인터페이스 — Claude Code·Codex(헤드리스)·Gemini·Ollama·모의 엔진이 같은 모양으로 동작한다.
 */
import type { AgentProfile, Sensitivity, SubscriptionLimits } from '../types';
export type { SubscriptionLimits } from '../types';

export type EngineEvent =
  | { type: 'status'; label: string }
  | { type: 'tool'; name: string; detail?: string }
  | { type: 'text'; delta: string }
  /** 이번 호출에서 새로 쓴 토큰(증분). input에는 캐시에 새로 쓴 토큰을 포함하고, 캐시 읽기는 cacheRead로 따로 센다 */
  | { type: 'tokens'; input: number; output: number; cacheRead?: number }
  | { type: 'file'; path: string }
  /** 구독 사용 한도 (Claude Code가 보내 주는 실제 사용률) */
  | { type: 'limits'; limits: SubscriptionLimits };


export interface EngineRequest {
  agent: AgentProfile;
  taskId: string | null;
  system: string;
  prompt: string;
  sensitivity: Sensitivity;
  /** 엔진이 파일을 직접 쓸 수 있는 실제 작업 디렉터리 (지원 엔진만) */
  cwd?: string;
  sessionId?: string;
  model?: string;
  signal?: AbortSignal;
  onEvent?: (e: EngineEvent) => void;
}

export interface EngineResult {
  text: string;
  usage: { inputTokens: number; outputTokens: number; cacheReadTokens?: number };
  /** 엔진이 알려 준 비용(달러). 구독 계정이면 참고용 환산값 */
  costUsd?: number;
  sessionId?: string;
  /** 엔진이 직접 만든 파일(작업 디렉터리 기준 절대/상대 경로) */
  files: string[];
}

export interface Engine {
  readonly id: 'mock' | 'claude-cli' | 'codex' | 'gemini' | 'ollama';
  readonly label: string;
  /** 데이터가 이 컴퓨터 밖으로 나가면 true */
  isExternal(): boolean;
  available(): Promise<{ ok: boolean; reason?: string }>;
  run(req: EngineRequest): Promise<EngineResult>;
}
