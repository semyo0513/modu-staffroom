/**
 * Gemini API 엔진 — API 키는 URL이 아니라 헤더로 보내 로그·히스토리 노출을 피한다.
 * 키 저장은 호출자(보안 저장소)가 담당하고, 이 클래스는 getKey()로만 받아온다.
 */
import type { Engine, EngineRequest, EngineResult } from './types';

export class GeminiEngine implements Engine {
  readonly id = 'gemini' as const;
  readonly label = 'Gemini API';

  constructor(
    private getKey: () => Promise<string | null>,
    private getModel: () => string,
    private fetchFn: typeof fetch = (...a) => fetch(...a),
  ) {}

  isExternal(): boolean {
    return true;
  }

  async available(): Promise<{ ok: boolean; reason?: string }> {
    const key = await this.getKey();
    return key ? { ok: true } : { ok: false, reason: 'API 키가 설정되지 않았습니다.' };
  }

  async run(req: EngineRequest): Promise<EngineResult> {
    const key = await this.getKey();
    if (!key) throw new Error('Gemini API 키가 설정되지 않았습니다.');
    const model = req.model || this.getModel();
    if (!/^[a-zA-Z0-9._-]{1,80}$/.test(model)) throw new Error('모델 이름이 올바르지 않습니다.');
    req.onEvent?.({ type: 'status', label: 'Gemini에 요청하는 중' });

    const res = await this.fetchFn(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: req.system }] },
        contents: [{ role: 'user', parts: [{ text: req.prompt }] }],
        generationConfig: { maxOutputTokens: 8192 },
      }),
      signal: req.signal,
    });
    if (!res.ok) {
      let detail = '';
      try {
        const j = (await res.json()) as { error?: { message?: string } };
        detail = j.error?.message?.slice(0, 200) ?? '';
      } catch {
        /* 본문 없음 */
      }
      throw new Error(`Gemini 요청 실패 (HTTP ${res.status}) ${detail}`.trim());
    }
    const j = (await res.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] } }[];
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
    };
    const text = (j.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('');
    if (!text.trim()) throw new Error('Gemini가 빈 응답을 반환했습니다.');
    const usage = {
      inputTokens: j.usageMetadata?.promptTokenCount ?? 0,
      outputTokens: j.usageMetadata?.candidatesTokenCount ?? 0,
    };
    req.onEvent?.({ type: 'text', delta: text });
    req.onEvent?.({ type: 'tokens', input: usage.inputTokens, output: usage.outputTokens });
    return { text, usage, files: [] };
  }
}
