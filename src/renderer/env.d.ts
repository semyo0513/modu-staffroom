/// <reference types="vite/client" />
import type { StaffroomApi } from '@core/api';

declare global {
  const __APP_VERSION__: string;
  interface Window {
    /** Electron preload가 노출하는 API (웹에서는 없음) */
    staffroom?: StaffroomApi;
  }
}
export {};
