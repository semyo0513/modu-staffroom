/**
 * Gemini 모델 이름 — 형식 점검과 예전 이름 전환.
 * 실제로 있는 모델인지는 확인하지 않는다(구글에 요청해 봐야 알 수 있음). 새 모델이 나와도 앱을 고치지 않고 쓸 수 있게 목록으로 막지 않는다.
 */
export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';

/** 입력칸에서 골라 넣을 수 있는 예시 (이 밖의 이름도 직접 입력할 수 있다) */
export const GEMINI_MODEL_EXAMPLES = ['gemini-3.5-flash-lite', 'gemini-3.8-flash'] as const;

/** 종료되어 구글이 다른 모델로 넘기는 이름 → 새 이름 (https://ai.google.dev/gemini-api/docs/deprecations) */
const RETIRED: Record<string, string> = {
  'gemini-2.5-flash': 'gemini-3.5-flash-lite',
};

const MODEL_RE = /^(gemini|gemma)(-[a-z0-9]+(\.[a-z0-9]+)*)+$/;

export const GEMINI_MODEL_RULE = 'gemini- 또는 gemma-로 시작하고 영문 소문자·숫자·점(.)·붙임표(-)만 쓸 수 있어요. 예: gemini-3.5-flash-lite';

/** 붙여 넣은 값 다듬기: 앞뒤 공백, 구글 문서의 models/ 접두어, 대문자 */
export function normalizeGeminiModel(input: string): string {
  return input.trim().toLowerCase().replace(/^models\//, '');
}

export function isGeminiModelName(name: string): boolean {
  return name.length <= 80 && MODEL_RE.test(name);
}

/** 종료된 이름이면 새 이름, 아니면 그대로 */
export function currentGeminiModel(name: string): string {
  return Object.hasOwn(RETIRED, name) ? RETIRED[name]! : name;
}

/** 저장된 설정을 읽을 때: 종료된 이름은 새 이름으로, 형식이 틀린 이름은 기본값으로 바꾼다 (다른 설정은 건드리지 않는다) */
export function migrateGeminiModel<T extends object>(saved: T): T {
  const v = (saved as { geminiModel?: unknown }).geminiModel;
  if (v === undefined) return saved;
  const name = typeof v === 'string' ? normalizeGeminiModel(v) : '';
  return { ...saved, geminiModel: isGeminiModelName(name) ? currentGeminiModel(name) : DEFAULT_GEMINI_MODEL };
}
