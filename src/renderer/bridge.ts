/**
 * 화면이 사용할 API를 고른다.
 *  - Electron: preload가 노출한 window.staffroom (IPC)
 *  - 웹(GitHub Pages): 브라우저 안에서 core를 직접 실행하는 데모
 */
import { createLocalApi } from '@core/local-api';
import type { StaffroomApi } from '@core/api';

export function getApi(): StaffroomApi {
  if (typeof window !== 'undefined' && window.staffroom) return window.staffroom;
  const stepDelayMs = Number(new URLSearchParams(location.search).get('speed') ?? '') || 900;
  return createLocalApi({ version: __APP_VERSION__, stepDelayMs }).api;
}
