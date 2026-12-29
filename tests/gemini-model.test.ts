import { describe, expect, it } from 'vitest';
import { GeminiEngine } from '../src/core/engines/gemini';
import { DEFAULT_GEMINI_MODEL, GEMINI_MODEL_EXAMPLES, currentGeminiModel, isGeminiModelName, migrateGeminiModel, normalizeGeminiModel } from '../src/core/gemini-model';
import { DEFAULT_SETTINGS } from '../src/core/types';
import { makeOrch } from './helpers';

describe('Gemini 모델 이름', () => {
  it('기본값과 예시는 규칙에 맞고 종료된 이름이 아니다', () => {
    expect(DEFAULT_SETTINGS.geminiModel).toBe('gemini-3.5-flash-lite');
    for (const m of [DEFAULT_GEMINI_MODEL, ...GEMINI_MODEL_EXAMPLES]) {
      expect(isGeminiModelName(m)).toBe(true);
      expect(currentGeminiModel(m)).toBe(m);
    }
  });

  it.each(['gemini-2.5-flash-lite', 'gemini-flash-latest', 'gemini-4-carbon', 'gemini-2.5-flash-preview-09-2025', 'gemma-3-27b-it'])('허용: %s', (m) => expect(isGeminiModelName(m)).toBe(true));

  it.each(['', 'gemini', 'gemini-', 'gemini--3', 'gemini-3.', 'gemini-3..5', 'gpt-5', 'gemini 3.5 flash', 'gemini-3.5/../x', 'gemini-3?key=a', '제미나이', `gemini-${'a'.repeat(80)}`])('거부: "%s"', (m) =>
    expect(isGeminiModelName(m)).toBe(false),
  );

  it('공백·models/·대문자를 다듬는다', () => expect(normalizeGeminiModel('  models/Gemini-3.8-Flash ')).toBe('gemini-3.8-flash'));

  it('저장된 설정: 종료된 이름은 전환, 틀린 이름은 기본값, 나머지는 그대로', () => {
    expect(migrateGeminiModel({ geminiModel: 'gemini-2.5-flash', reviewRounds: 1 })).toEqual({ geminiModel: 'gemini-3.5-flash-lite', reviewRounds: 1 });
    expect(migrateGeminiModel({ geminiModel: 'gemini-2.5-flash-lite' })).toEqual({ geminiModel: 'gemini-2.5-flash-lite' });
    expect(migrateGeminiModel({ geminiModel: '../x' })).toEqual({ geminiModel: DEFAULT_GEMINI_MODEL });
    expect(migrateGeminiModel({ geminiModel: 3 })).toEqual({ geminiModel: DEFAULT_GEMINI_MODEL });
    expect(migrateGeminiModel({ reviewRounds: 1 })).toEqual({ reviewRounds: 1 });
  });

  it('앱을 켤 때 예전 이름을 바꾸고 다른 설정은 지킨다', async () => {
    const o = makeOrch();
    await o.storage.write('config/settings.json', JSON.stringify({ ...DEFAULT_SETTINGS, geminiModel: 'gemini-2.5-flash', reviewRounds: 1 }));
    await o.orch.init();
    expect(o.orch.getSettings()).toMatchObject({ geminiModel: 'gemini-3.5-flash-lite', reviewRounds: 1 });
  });

  it('설정 저장: 다듬어 저장하고, 틀린 이름은 이유를 알리며 기존 값을 지킨다', async () => {
    const o = makeOrch();
    await o.orch.init();
    expect((await o.orch.updateSettings({ geminiModel: ' models/gemini-3.8-flash ' })).geminiModel).toBe('gemini-3.8-flash');
    await expect(o.orch.updateSettings({ geminiModel: 'gpt-5' })).rejects.toThrow(/규칙에 맞지 않아요/);
    expect(o.orch.getSettings().geminiModel).toBe('gemini-3.8-flash');
    expect(JSON.parse((await o.storage.read('config/settings.json'))!).geminiModel).toBe('gemini-3.8-flash');
    expect((await o.orch.updateSettings({ geminiModel: 'gemini-2.5-flash' })).geminiModel).toBe('gemini-3.5-flash-lite');
  });

  it('저장한 이름으로 구글에 요청한다', async () => {
    let url = '';
    const f = (async (u: string) => ((url = u), new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '네' }] } }] })))) as unknown as typeof fetch;
    const e = new GeminiEngine(async () => 'k', () => 'gemini-3.8-flash', f);
    await e.run({ system: 's', prompt: 'p' } as never);
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent');
  });
});
