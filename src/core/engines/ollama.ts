/**
 * Ollama(로컬 LLM) 엔진 — 데이터가 컴퓨터 밖으로 나가지 않으므로 "외부 전송 차단 모드"에서 사용한다.
 * 단, 설정한 주소가 localhost가 아니면 외부 엔진으로 취급한다.
 */
import type { Engine, EngineRequest, EngineResult } from './types';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

export class OllamaEngine implements Engine {
  readonly id = 'ollama' as const;
  readonly label = 'Ollama (로컬)';

  constructor(
    private getUrl: () => string,
    private getModel: () => string,
    private fetchFn: typeof fetch = (...a) => fetch(...a),
  ) {}

  isExternal(): boolean {
    try {
      return !LOCAL_HOSTS.has(new URL(this.getUrl()).hostname);
    } catch {
      return true;
    }
  }

  async available(): Promise<{ ok: boolean; reason?: string }> {
    try {
      const res = await this.fetchFn(`${this.getUrl()}/api/tags`, { signal: AbortSignal.timeout(3000) });
      return res.ok ? { ok: true } : { ok: false, reason: `HTTP ${res.status}` };
    } catch {
      return { ok: false, reason: 'Ollama에 연결할 수 없습니다. 실행 중인지 확인하세요.' };
    }
  }

  async run(req: EngineRequest): Promise<EngineResult> {
    req.onEvent?.({ type: 'status', label: '로컬 모델이 작성하는 중' });
    const res = await this.fetchFn(`${this.getUrl()}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: req.model || this.getModel(),
        stream: false,
        messages: [
          { role: 'system', content: req.system },
          { role: 'user', content: req.prompt },
        ],
      }),
      signal: req.signal,
    });
    if (!res.ok) throw new Error(`Ollama 요청 실패 (HTTP ${res.status})`);
    const j = (await res.json()) as { message?: { content?: string }; prompt_eval_count?: number; eval_count?: number };
    const text = j.message?.content ?? '';
    if (!text.trim()) throw new Error('Ollama가 빈 응답을 반환했습니다.');
    const usage = { inputTokens: j.prompt_eval_count ?? 0, outputTokens: j.eval_count ?? 0 };
    req.onEvent?.({ type: 'text', delta: text });
    req.onEvent?.({ type: 'tokens', input: usage.inputTokens, output: usage.outputTokens });
    return { text, usage, files: [] };
  }
}
