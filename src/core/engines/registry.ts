/**
 * 엔진 레지스트리 — 업무마다 어떤 엔진을 쓸지 정한다.
 * 데모 모드, 외부 전송 차단 모드, 엔진 사용 가능 여부를 여기서 일관되게 처리한다.
 */
import type { EngineId, EngineStatus, Sensitivity, Settings } from '../types';
import type { Engine } from './types';

export interface ResolveCtx {
  /** 에이전트 개별 지정 (null이면 기본 엔진) */
  preferred: EngineId | null;
  settings: Pick<Settings, 'demoMode' | 'defaultEngine' | 'offlineMode'>;
  sensitivity: Sensitivity;
}

const ALL_IDS: EngineId[] = ['mock', 'claude-cli', 'codex', 'gemini', 'ollama'];

export class EngineRegistry {
  private map = new Map<EngineId, Engine>();
  private cache = new Map<EngineId, { at: number; ok: boolean; reason?: string }>();

  constructor(private ttlMs = 30_000) {}

  register(engine: Engine): void {
    this.map.set(engine.id, engine);
  }
  get(id: EngineId): Engine | undefined {
    return this.map.get(id);
  }

  private async check(engine: Engine, force = false): Promise<{ ok: boolean; reason?: string }> {
    const c = this.cache.get(engine.id);
    if (!force && c && Date.now() - c.at < this.ttlMs) return c;
    let r: { ok: boolean; reason?: string };
    try {
      r = await engine.available();
    } catch (e) {
      r = { ok: false, reason: e instanceof Error ? e.message : String(e) };
    }
    this.cache.set(engine.id, { at: Date.now(), ...r });
    return r;
  }

  async resolve(ctx: ResolveCtx): Promise<{ engine: Engine } | { error: string }> {
    const mock = this.map.get('mock');
    if (ctx.settings.demoMode) {
      return mock ? { engine: mock } : { error: '모의 엔진이 등록되지 않았습니다.' };
    }
    const id = ctx.preferred ?? ctx.settings.defaultEngine;
    let engine = this.map.get(id);
    if (!engine) return { error: `엔진 '${id}'이(가) 등록되지 않았습니다.` };

    if (ctx.settings.offlineMode && ctx.sensitivity >= 2 && engine.isExternal()) {
      const local = [...this.map.values()].find((e) => e.id !== 'mock' && !e.isExternal());
      if (!local) return { error: '외부 전송 차단 모드입니다. 로컬 엔진(Ollama)을 설정하세요.' };
      engine = local;
    }
    const st = await this.check(engine);
    if (!st.ok) return { error: `${engine.label}을(를) 사용할 수 없습니다: ${st.reason ?? '연결 실패'}` };
    return { engine };
  }

  async status(force = false): Promise<Record<EngineId, EngineStatus>> {
    const out = {} as Record<EngineId, EngineStatus>;
    for (const id of ALL_IDS) {
      const e = this.map.get(id);
      if (!e) {
        out[id] = { ok: false, label: id, external: false, reason: '이 환경에서는 지원하지 않습니다.' };
        continue;
      }
      const st = await this.check(e, force);
      out[id] = { ok: st.ok, label: e.label, external: e.isExternal(), reason: st.reason };
    }
    return out;
  }
}
