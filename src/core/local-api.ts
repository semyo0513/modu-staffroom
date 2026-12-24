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
import { DemoNeis, createNeisApi } from './neis';
import { UserError } from './util';

export interface LocalApiOptions {
  version: string;
  /** 모의 엔진의 단계별 지연(ms). 테스트에서는 0 */
  stepDelayMs?: number;
  /** false이면 예약 작업 시계를 돌리지 않는다 (테스트) */
  scheduler?: boolean;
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
  const ready = orchestrator.init().then(() => {
    // 웹 데모: 탭이 열려 있는 동안만 예약 작업을 돌린다 (테스트에서는 시계를 직접 돌린다)
    if (opts.scheduler !== false) orchestrator.startScheduler();
  });
  const neis = createNeisApi(new DemoNeis(), () => orchestrator.getSchoolCard());
  const loginUnavailable = '자동 로그인은 Windows용 데스크톱 앱에서만 쓸 수 있어요.';

  const api: StaffroomApi = {
    platform: 'web',
    getSnapshot: async () => (await ready, orchestrator.getSnapshot()),
    submitTask: async (input) => (await ready, orchestrator.submitTask(input)),
    decideApproval: async (id, d, note) => (await ready, orchestrator.decideApproval(id, d, note)),
    retryTask: async (id) => (await ready, orchestrator.retryTask(id)),
    cancelTask: async (id) => (await ready, orchestrator.cancelTask(id)),
    steerTask: async (id, text) => (await ready, orchestrator.steerTask(id, text)),
    holdTask: async (id, hold) => (await ready, orchestrator.holdTask(id, hold)),
    arrangeTask: async (id, action) => (await ready, orchestrator.arrangeTask(id, action)),
    saveDepartments: async (list) => (await ready, orchestrator.saveDepartments(list)),
    getTaskTrace: async (id) => (await ready, orchestrator.getTaskTrace(id)),
    listSkills: async () => (await ready, orchestrator.listSkills()),
    setSkillEnabled: async (id, on) => (await ready, orchestrator.setSkillEnabled(id, on)),
    saveSkill: async (input) => (await ready, orchestrator.saveSkill(input)),
    deleteSkill: async (id) => (await ready, orchestrator.deleteSkill(id)),
    listTriggers: async () => (await ready, orchestrator.listTriggers()),
    saveTrigger: async (input) => (await ready, orchestrator.saveTrigger(input)),
    deleteTrigger: async (id) => (await ready, orchestrator.deleteTrigger(id)),
    runTrigger: async (id) => (await ready, orchestrator.runTrigger(id)),
    searchMemory: async (q) => (await ready, orchestrator.searchMemory(q)),
    chat: async (agentId, text) => (await ready, orchestrator.chat(agentId, text)),
    updateAgent: async (id, patch) => (await ready, orchestrator.updateAgent(id, patch)),
    createAgent: async (input) => (await ready, orchestrator.createAgent(input)),
    deleteAgent: async (id) => (await ready, orchestrator.deleteAgent(id)),
    resetAgent: async (id) => (await ready, orchestrator.resetAgent(id)),
    setSchoolCard: async (card) => (await ready, orchestrator.setSchoolCard(card)),
    ...{
      neisSearchSchools: async (q: Parameters<typeof neis.neisSearchSchools>[0]) => (await ready, neis.neisSearchSchools(q)),
      neisMeals: async (q: Parameters<typeof neis.neisMeals>[0]) => (await ready, neis.neisMeals(q)),
      neisTimetable: async (q: Parameters<typeof neis.neisTimetable>[0]) => (await ready, neis.neisTimetable(q)),
      neisSchedule: async (q: Parameters<typeof neis.neisSchedule>[0]) => (await ready, neis.neisSchedule(q)),
    },
    getLoginStatus: async () => ({ available: false, reason: loginUnavailable, config: null, hasPassword: false, passwordSuspect: false, agent: null, certNames: [], busy: null, urls: null }),
    saveLoginConfig: async () => {
      throw new UserError(loginUnavailable);
    },
    launchSite: async () => {
      throw new UserError(loginUnavailable);
    },
    updateSettings: async (patch) => (await ready, orchestrator.updateSettings(patch)),
    getBriefing: async () => (await ready, orchestrator.getBriefing()),
    readOutput: async (path, restored) => (await ready, orchestrator.readOutput(path, restored)),
    scenarios: async () => DEMO_SCENARIOS,
    refreshEngines: async () => (await ready, orchestrator.refreshEngines()),
    onEvent: (cb) => orchestrator.events.on(cb),
  };
  return { api, orchestrator };
}
