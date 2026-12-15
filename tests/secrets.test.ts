import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SafeStorageCipher, SecretStore, type SafeStorageLike } from '../src/main/secrets';

/** 진짜 암호화가 아닌 테스트용 변환(평문이 파일에 그대로 남지 않는지만 본다) */
const fakeSafe = (available = true, backend?: string): SafeStorageLike => ({
  isEncryptionAvailable: () => available,
  encryptString: (s) => Buffer.from([...Buffer.from(s, 'utf-8')].map((b) => b ^ 0x5a)),
  decryptString: (b) => Buffer.from([...b].map((x) => x ^ 0x5a)).toString('utf-8'),
  getSelectedStorageBackend: backend ? () => backend : undefined,
});

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'secrets-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('SecretStore', () => {
  it('저장·조회·삭제, 파일에 평문이 남지 않는다', async () => {
    const file = join(dir, 'secrets.json');
    const s = new SecretStore(file, new SafeStorageCipher(fakeSafe()));
    expect(await s.has('gemini')).toBe(false);
    await s.set('gemini', 'AIza-test-key-123');
    expect(await s.get('gemini')).toBe('AIza-test-key-123');
    expect(readFileSync(file, 'utf-8')).not.toContain('AIza-test-key-123');
    await s.set('gemini', '');
    expect(await s.has('gemini')).toBe(false);
  });

  it('암호화를 쓸 수 없으면 저장을 거부한다 (평문 저장 금지)', async () => {
    for (const cipher of [new SafeStorageCipher(fakeSafe(false)), new SafeStorageCipher(fakeSafe(true, 'basic_text'))]) {
      const file = join(dir, `s-${Math.random()}.json`);
      const s = new SecretStore(file, cipher);
      expect(cipher.available).toBe(false);
      await expect(s.set('gemini', 'k')).rejects.toThrow('보안 저장소');
      expect(await s.get('gemini')).toBeNull();
    }
  });

  it('손상된 파일·복호화 불가 값은 null로 처리한다', async () => {
    const file = join(dir, 'secrets.json');
    const s = new SecretStore(file, new SafeStorageCipher(fakeSafe()));
    await s.set('gemini', 'k');
    const other = new SecretStore(file, { available: true, encrypt: async (x) => x, decrypt: async () => { throw new Error('다른 계정'); } });
    expect(await other.get('gemini')).toBeNull();
    const broken = new SecretStore(join(dir, 'nope.json'), new SafeStorageCipher(fakeSafe()));
    expect(await broken.get('gemini')).toBeNull();
  });
});
