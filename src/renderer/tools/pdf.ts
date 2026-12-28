/** PDF 도구가 쓰는 함수 모음 — 작업자 부르기, 쪽을 그림으로 그리기, 파일로 저장 */
import type { PdfJob, PdfReply } from './pdf.worker';
import { UserError } from '@core/util';

export type Progress = (done: number, total: number) => void;

export function runPdf<T>(job: PdfJob, progress: Progress = () => undefined): Promise<T> {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL('./pdf.worker.ts', import.meta.url), { type: 'module' });
    const end = (fn: () => void) => {
      w.terminate();
      fn();
    };
    w.onmessage = (e: MessageEvent<PdfReply>) => {
      const m = e.data;
      if (m.type === 'progress') progress(m.done, m.total);
      else if (m.type === 'done') end(() => resolve(m.value as T));
      else end(() => reject(new UserError(m.message)));
    };
    w.onerror = () => end(() => reject(new UserError('PDF 도구를 시작하지 못했어요.')));
    w.postMessage(job);
  });
}

export interface PageImage {
  bytes: Uint8Array;
  /** 원래 쪽 크기(pt) */
  size: [number, number];
}

/** 고른 쪽을 차례로 그림으로 그린다. 한 쪽씩 그리고 바로 비워 메모리를 아낀다. */
export async function renderPages(bytes: Uint8Array, pages: (total: number) => number[], opt: { dpi: number; type: 'image/jpeg' | 'image/png'; quality: number }, progress: Progress, cancelled: () => boolean): Promise<PageImage[]> {
  const pdfjs = await import('pdfjs-dist');
  // 작업자를 직접 만들어 준다 — 설치형 앱(file://)에서도 앱 안의 파일만 쓰게
  const port = new Worker(new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url), { type: 'module' });
  const worker = pdfjs.PDFWorker.fromPort({ port });
  const base = new URL('./pdfjs/', document.baseURI).href;
  const task = pdfjs.getDocument({ data: bytes.slice(), worker, isEvalSupported: false, cMapUrl: `${base}cmaps/`, cMapPacked: true, standardFontDataUrl: `${base}standard_fonts/` });
  const canvas = document.createElement('canvas');
  try {
    const doc = await task.promise.catch((e: { name?: string }) => {
      throw new UserError(e?.name === 'PasswordException' ? '암호가 걸린 PDF라서 열 수 없어요.' : 'PDF를 읽지 못했어요. 파일이 손상됐을 수 있어요.');
    });
    const list = pages(doc.numPages);
    const g = canvas.getContext('2d', { alpha: false })!;
    const out: PageImage[] = [];
    let total = 0;
    for (const n of list) {
      if (cancelled()) throw new UserError('그만두었어요.');
      const page = await doc.getPage(n + 1);
      const one = page.getViewport({ scale: 1 });
      // 한 변 8000px 를 넘지 않게 (아주 큰 도면에서 메모리가 모자라지 않도록)
      const scale = Math.min(opt.dpi / 72, 8000 / Math.max(one.width, one.height));
      const viewport = page.getViewport({ scale });
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      // 창이 가려져 있으면 화면용 그리기가 멈추므로 인쇄용으로 그린다
      await page.render({ canvasContext: g, viewport, intent: document.hidden ? 'print' : 'display', background: '#ffffff' }).promise;
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, opt.type, opt.quality));
      if (!blob) throw new UserError(`${n + 1}쪽을 그림으로 바꾸지 못했어요. 해상도를 낮춰 보세요.`);
      total += blob.size;
      if (total > 600 * 1024 * 1024) throw new UserError('결과가 너무 커요. 쪽을 나누거나 해상도를 낮춰 주세요.');
      out.push({ bytes: new Uint8Array(await blob.arrayBuffer()), size: [one.width, one.height] });
      page.cleanup();
      progress(out.length, list.length);
    }
    return out;
  } finally {
    canvas.width = canvas.height = 0;
    await task.destroy().catch(() => undefined);
    worker.destroy();
    port.terminate();
  }
}

/** 파일로 저장 — 데스크톱 앱에서는 저장 위치를 묻는 창이 뜬다 */
export function saveFile(bytes: Uint8Array, name: string, type: string): void {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10 * 60_000);
}

export const sizeText = (n: number): string => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))}KB` : `${(n / 1024 / 1024).toFixed(1)}MB`);
