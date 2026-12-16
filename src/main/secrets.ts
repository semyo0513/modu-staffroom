/**
 * 비밀 저장소 (Electron 메인 전용) — 운영체제 보안 저장소(safeStorage)로 암호화해 보관한다.
 * 암호화를 쓸 수 없는 환경에서는 평문으로 저장하지 않고 거부한다.
 */
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import type { Cipher } from '../core/pii';

/** safeStorage 중 이 모듈이 쓰는 부분 (테스트에서 가짜로 바꿀 수 있게 분리) */
export interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  encryptString(plain: string): Buffer;
  decryptString(encrypted: Buffer): string;
  /** Linux 전용: 'basic_text'이면 실질적 보호가 없다 */
  getSelectedStorageBackend?(): string;
}

export class SafeStorageCipher implements Cipher {
  constructor(private readonly ss: SafeStorageLike) {}

  get available(): boolean {
    try {
      if (!this.ss.isEncryptionAvailable()) return false;
      const backend = this.ss.getSelectedStorageBackend?.();
      return backend !== 'basic_text' && backend !== 'unknown';
    } catch {
      return false;
    }
  }

  async encrypt(plain: string): Promise<string> {
    if (!this.available) throw new Error('이 컴퓨터에서는 보안 저장소를 쓸 수 없습니다.');
    return this.ss.encryptString(plain).toString('base64');
  }

  async decrypt(encrypted: string): Promise<string> {
    if (!this.available) throw new Error('이 컴퓨터에서는 보안 저장소를 쓸 수 없습니다.');
    return this.ss.decryptString(Buffer.from(encrypted, 'base64'));
  }
}

export type SecretName = 'gemini' | 'neisKey' | 'certPassword' | 'telegramToken';

export class SecretStore {
  constructor(
    private readonly file: string,
    private readonly cipher: Cipher,
  ) {}

  private async load(): Promise<Partial<Record<SecretName, string>>> {
    try {
      const j = JSON.parse(await fs.readFile(this.file, 'utf-8')) as unknown;
      return j && typeof j === 'object' ? (j as Partial<Record<SecretName, string>>) : {};
    } catch {
      return {};
    }
  }

  async set(name: SecretName, value: string): Promise<void> {
    if (!this.cipher.available) throw new Error('이 컴퓨터의 보안 저장소를 쓸 수 없어 키를 저장하지 않았어요.');
    const all = await this.load();
    if (value) all[name] = await this.cipher.encrypt(value);
    else delete all[name];
    await fs.mkdir(join(this.file, '..'), { recursive: true });
    const tmp = `${this.file}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(all), { encoding: 'utf-8', mode: 0o600 });
    await fs.rename(tmp, this.file);
  }

  async get(name: SecretName): Promise<string | null> {
    if (!this.cipher.available) return null;
    const enc = (await this.load())[name];
    if (!enc) return null;
    try {
      return await this.cipher.decrypt(enc);
    } catch {
      return null; // 다른 계정·컴퓨터에서 만든 값 등 복호화 불가
    }
  }

  async has(name: SecretName): Promise<boolean> {
    return (await this.get(name)) !== null;
  }
}
