/**
 * 웹 데모용 API — core를 브라우저 안에서 직접 실행한다.
 * 저장소는 메모리(새로고침하면 사라짐), 엔진은 모의 엔진뿐이다. 외부로 나가는 통신은 없다.
 */
import type { StaffroomApi } from './api';
import { ConnectorHost } from './connectors';
import { MockEngine } from './engines/mock';
import { EngineRegistry } from './engines/registry';
import { Orchestrator } from './orchestrator';
import { DEMO_SCENARIOS } from './scenarios';
import { MemoryStorage } from './storage';

export interface LocalApiOptions {
  version: string;
  /** 모의 엔진의 단계별 지연(ms). 테스트에서는 0 */
  stepDelayMs?: number;
}

export function createLocalApi(opts: LocalApiOptions): { api: StaffroomApi; orchestrator: Orchestrator } {
  const engines = new EngineRegistry();
  engines.register(new MockEngine({ stepDelayMs: opts.stepDelayMs }));
  const orchestrator = new Orchestrator({
    storage: new MemoryStorage(),
    engines,
    connectors: new ConnectorHost(),
    platform: 'web',
    version: opts.version,
    initialSettings: { demoMode: true },
  });
  const ready = orchestrator.init();

  const api: StaffroomApi = {
    platform: 'web',
    getSnapshot: async () => (await ready, orchestrator.getSnapshot()),
    submitTask: async (input) => (await ready, orchestrator.submitTask(input)),
    decideApproval: async (id, d, note) => (await ready, orchestrator.decideApproval(id, d, note)),
    retryTask: async (id) => (await ready, orchestrator.retryTask(id)),
    cancelTask: async (id) => (await ready, orchestrator.cancelTask(id)),
    chat: async (agentId, text) => (await ready, orchestrator.chat(agentId, text)),
    updateAgent: async (id, patch) => (await ready, orchestrator.updateAgent(id, patch)),
    updateSettings: async (patch) => (await ready, orchestrator.updateSettings(patch)),
    getBriefing: async () => (await ready, orchestrator.getBriefing()),
    readOutput: async (path, restored) => (await ready, orchestrator.readOutput(path, restored)),
    scenarios: async () => DEMO_SCENARIOS,
    refreshEngines: async () => (await ready, orchestrator.refreshEngines()),
    onEvent: (cb) => orchestrator.events.on(cb),
  };
  return { api, orchestrator };
}
