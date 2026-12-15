/**
 * 안전 게이트 — 권한 등급(L0~L3), 폴더 샌드박스, 개인정보 전송 규칙, 서킷 브레이커.
 * 모든 에이전트 동작은 이 게이트를 통과해야 하며, 우회 경로를 두지 않는다.
 */
import type { AgentProfile, PermissionLevel, Sensitivity, Settings } from './types';
import { normalizeRelPath, type Clock } from './util';

export type ActionKind = 'read' | 'write' | 'external_read' | 'external_write';

export const LEVEL_FOR_KIND: Record<ActionKind, PermissionLevel> = {
  read: 'L0',
  write: 'L1',
  external_read: 'L2',
  external_write: 'L3',
};

export interface ActionRequest {
  agent: Pick<AgentProfile, 'id' | 'name' | 'permissions'>;
  kind: ActionKind;
  /** 작업 폴더 기준 상대 경로 (read/write) */
  path?: string;
  /** 외부 대상 이름 (external_*) */
  target?: string;
  summary: string;
  sensitivity: Sensitivity;
  /** 이 작업에 쓰이는 엔진이 데이터를 컴퓨터 밖으로 보내는지 */
  engineExternal?: boolean;
  /** 학생 개인정보가 비식별 처리되었는지 */
  deidentified?: boolean;
}

export interface GateDecision {
  decision: 'allow' | 'needs_approval' | 'deny';
  level: PermissionLevel;
  reason: string;
}

export class SafetyGate {
  /** L2 최초 1회 허용 기록: `${agentId}:${target}` */
  private grants = new Set<string>();

  constructor(private getSettings: () => Pick<Settings, 'offlineMode'>) {}

  grant(agentId: string, target: string): void {
    this.grants.add(`${agentId}:${target}`);
  }

  check(req: ActionRequest): GateDecision {
    const level = LEVEL_FOR_KIND[req.kind];
    const deny = (reason: string): GateDecision => ({ decision: 'deny', level, reason });

    // 1) 인증정보는 어떤 에이전트·엔진에도 전달하지 않는다
    if (req.sensitivity === 3) return deny('인증정보(등급 3)는 에이전트에 전달할 수 없습니다.');

    // 2) 폴더 샌드박스
    if ((req.kind === 'read' || req.kind === 'write') && req.path !== undefined) {
      if (!normalizeRelPath(req.path)) return deny('작업 폴더 밖이거나 허용되지 않는 경로입니다.');
    }

    // 3) 학생 개인정보의 외부 전송 규칙
    if (req.sensitivity === 2 && req.engineExternal) {
      if (this.getSettings().offlineMode) {
        return deny('외부 전송 차단 모드: 학생 개인정보 업무는 로컬 엔진만 사용할 수 있습니다.');
      }
      if (!req.deidentified) {
        return deny('학생 개인정보는 비식별 처리 후에만 외부 엔진에 전달할 수 있습니다.');
      }
    }

    // 4) 권한 등급
    if (req.kind === 'external_write') {
      // L3는 에이전트가 보유하는 권한이 아니라 "건별 승인"이다. 단, 쓰기 권한(L1)이 없는 에이전트는 요청할 수 없다.
      if (!req.agent.permissions.includes('L1')) return deny(`${req.agent.name}에게는 외부 작업을 요청할 권한이 없습니다.`);
      return { decision: 'needs_approval', level, reason: '외부 쓰기·발송은 항상 교사의 승인이 필요합니다.' };
    }
    if (!req.agent.permissions.includes(level)) {
      return deny(`${req.agent.name}에게는 ${level} 권한이 없습니다.`);
    }
    if (req.kind === 'external_read') {
      const key = `${req.agent.id}:${req.target ?? ''}`;
      if (!this.grants.has(key)) {
        return { decision: 'needs_approval', level, reason: '처음 접근하는 외부 대상입니다. 최초 1회 허용이 필요합니다.' };
      }
    }
    return { decision: 'allow', level, reason: '허용' };
  }
}

/* ───────── 서킷 브레이커 ───────── */

export type TripReason = 'tokens' | 'time' | 'errors' | 'loop';

export interface BreakerLimits {
  maxTokens: number;
  maxMinutes: number;
  maxConsecutiveErrors?: number;
  maxRepeats?: number;
}

/** 루프·오류 폭주·토큰/시간 초과를 감시해 에이전트 실행을 멈춘다. */
export class CircuitBreaker {
  private tokens = 0;
  private errors = 0;
  private repeats = 0;
  private lastOutput = '';
  private startedAt: number;

  constructor(private limits: BreakerLimits, private clock: Clock) {
    this.startedAt = clock.now();
  }

  addTokens(n: number): void {
    if (Number.isFinite(n) && n > 0) this.tokens += n;
  }
  recordError(): void {
    this.errors++;
  }
  recordSuccess(): void {
    this.errors = 0;
  }
  /** 같은 출력이 연속 반복되면 루프로 본다 */
  recordOutput(text: string): void {
    const t = text.trim();
    if (!t) return;
    if (t === this.lastOutput) this.repeats++;
    else {
      this.lastOutput = t;
      this.repeats = 0;
    }
  }

  check(): { tripped: boolean; reason?: TripReason; message?: string } {
    if (this.tokens > this.limits.maxTokens) {
      return { tripped: true, reason: 'tokens', message: `토큰 한도(${this.limits.maxTokens.toLocaleString()})를 넘었습니다.` };
    }
    const minutes = (this.clock.now() - this.startedAt) / 60000;
    if (minutes > this.limits.maxMinutes) {
      return { tripped: true, reason: 'time', message: `작업 시간 한도(${this.limits.maxMinutes}분)를 넘었습니다.` };
    }
    if (this.errors >= (this.limits.maxConsecutiveErrors ?? 3)) {
      return { tripped: true, reason: 'errors', message: '오류가 연속으로 발생했습니다.' };
    }
    if (this.repeats >= (this.limits.maxRepeats ?? 3)) {
      return { tripped: true, reason: 'loop', message: '같은 출력이 반복되어 루프로 판단했습니다.' };
    }
    return { tripped: false };
  }
}
