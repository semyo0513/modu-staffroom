/**
 * 미리 로드 스크립트 — 화면에는 window.staffroom 하나만 노출한다.
 * Node/Electron 객체는 넘기지 않고, 허용 메서드 이름만 IPC로 연결한다.
 */
import { contextBridge, ipcRenderer } from 'electron';
import { API_METHODS, type StaffroomApi } from '../core/api';
import type { StaffroomEvent } from '../core/types';

type Envelope = { ok: true; value: unknown } | { ok: false; error: string };

const invoke = async (method: string, args: unknown[]): Promise<unknown> => {
  const res = (await ipcRenderer.invoke('staffroom:invoke', method, args)) as Envelope;
  if (!res || typeof res !== 'object') throw new Error('응답 형식이 올바르지 않습니다.');
  if (res.ok) return res.value;
  throw new Error(res.error);
};

const api: Record<string, unknown> = {
  platform: 'electron',
  onEvent: (cb: (e: StaffroomEvent) => void) => {
    const handler = (_: unknown, e: StaffroomEvent): void => cb(e);
    ipcRenderer.on('staffroom:event', handler);
    return () => ipcRenderer.removeListener('staffroom:event', handler);
  },
};
for (const m of API_METHODS) api[m] = (...args: unknown[]) => invoke(m, args);

contextBridge.exposeInMainWorld('staffroom', api as unknown as StaffroomApi);
