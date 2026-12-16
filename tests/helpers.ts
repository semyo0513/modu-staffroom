import { ConnectorHost, type Connector, type ExternalActionRequest } from '../src/core/connectors';
import { MockEngine } from '../src/core/engines/mock';
import { EngineRegistry } from '../src/core/engines/registry';
import type { Engine, EngineRequest, EngineResult } from '../src/core/engines/types';
import { Orchestrator, type OrchestratorOptions } from '../src/core/orchestrator';
import { MemoryStorage } from '../src/core/storage';
import type { StaffroomEvent } from '../src/core/types';

/** 받은 프롬프트를 기록하는 모의 엔진 */
export class SpyEngine extends MockEngine {
  prompts: string[] = [];
  override async run(req: EngineRequest): Promise<EngineResult> {
    this.prompts.push(req.system + '\n' + req.prompt);
    return super.run(req);
  }
}

export class CountingConnector implements Connector {
  readonly id = 'count';
  readonly label = '테스트 커넥터';
  calls: ExternalActionRequest[] = [];
  async perform(req: ExternalActionRequest) {
    this.calls.push(req);
    return { ok: true, dryRun: false, message: '테스트 실행됨' };
  }
}

export function makeEngine(over: Partial<Engine> & { id: Engine['id']; run: Engine['run'] }): Engine {
  return {
    label: over.id,
    isExternal: () => false,
    available: async () => ({ ok: true }),
    ...over,
  } as Engine;
}

export function makeOrch(opts: Partial<OrchestratorOptions> & { engine?: Engine; storage?: MemoryStorage } = {}) {
  const storage = opts.storage ?? new MemoryStorage();
  const spy = new SpyEngine({ stepDelayMs: 0 });
  const engines = opts.engines ?? new EngineRegistry();
  if (!opts.engines) engines.register(opts.engine ?? spy);
  const connector = new CountingConnector();
  const connectors = new ConnectorHost();
  for (const k of ['send_official_doc', 'submit_approval', 'neis_input', 'calendar_event', 'send_note'] as const) connectors.register(k, connector);
  const orch = new Orchestrator({
    storage,
    engines,
    connectors: opts.connectors ?? connectors,
    platform: opts.platform ?? 'web',
    version: 'test',
    initialSettings: { demoMode: true, ...opts.initialSettings },
    cipher: opts.cipher,
    clock: opts.clock,
    briefingSource: opts.briefingSource,
  });
  const events: StaffroomEvent[] = [];
  orch.events.on((e) => events.push(e));
  return { orch, storage, spy, connector, events, engines };
}

export async function allFiles(storage: MemoryStorage, prefixes = ['tasks', 'outputs', 'hive', 'logs', 'approvals', 'config']) {
  const out: Record<string, string> = {};
  for (const p of prefixes) for (const f of await storage.list(p)) out[f] = (await storage.read(f)) ?? '';
  return out;
}
