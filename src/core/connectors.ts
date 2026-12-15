/**
 * 커넥터 — 에듀파인·나이스·쪽지·캘린더 같은 "외부 쓰기"를 실제로 수행하는 자리.
 * 이 버전에는 실제 커넥터가 없으므로 기본값은 DryRunConnector(아무것도 보내지 않고 기록만 남김)이다.
 * 실제 커넥터(P4)는 별도 프로세스로 격리해 ConnectorHost에 등록한다.
 */
import type { ExternalKind } from './types';

export interface ExternalActionRequest {
  kind: ExternalKind;
  label: string;
  title: string;
  /** 교사가 승인한 최종 내용 (실명 복원 상태) */
  body: string;
  taskId: string;
}

export interface ConnectorResult {
  ok: boolean;
  message: string;
  /** true이면 실제로 외부에 아무것도 하지 않았다 */
  dryRun: boolean;
}

export interface Connector {
  readonly id: string;
  readonly label: string;
  perform(req: ExternalActionRequest): Promise<ConnectorResult>;
}

export class DryRunConnector implements Connector {
  readonly id = 'dry-run';
  readonly label = '모의 실행 (커넥터 미연결)';
  async perform(req: ExternalActionRequest): Promise<ConnectorResult> {
    return {
      ok: true,
      dryRun: true,
      message: `[모의 실행] '${req.label}'을(를) 실제로 수행하지 않았습니다. 이 버전에는 외부 시스템 커넥터가 연결되어 있지 않습니다.`,
    };
  }
}

export class ConnectorHost {
  private map = new Map<ExternalKind, Connector>();
  private fallback = new DryRunConnector();

  register(kind: ExternalKind, connector: Connector): void {
    this.map.set(kind, connector);
  }
  for(kind: ExternalKind): Connector {
    return this.map.get(kind) ?? this.fallback;
  }
}
