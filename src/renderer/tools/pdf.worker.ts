/** PDF 계산 작업자 — 화면이 멈추지 않도록 따로 돌고, 일이 끝나면 없어진다(메모리를 돌려준다). */
import { compressPdf, imagesToPdf, mergePdfs, openPdf, splitPdf, type Recompress } from '@core/pdf-ops';
import { errMsg } from '@core/util';

export type PdfJob =
  | { op: 'count'; name: string; bytes: Uint8Array }
  | { op: 'merge'; files: Parameters<typeof mergePdfs>[0] }
  | { op: 'split'; name: string; bytes: Uint8Array; parts: number[][] }
  | { op: 'images'; images: Parameters<typeof imagesToPdf>[0] }
  | { op: 'compress'; bytes: Uint8Array; maxSide: number; quality: number };
export type PdfReply = { type: 'progress'; done: number; total: number } | { type: 'done'; value: unknown } | { type: 'error'; message: string };

const post = (m: PdfReply, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);

const recompress: Recompress = async (img, maxSide, quality) => {
  const src: ImageBitmap = img.type === 'jpeg' ? await createImageBitmap(new Blob([img.bytes as BlobPart], { type: 'image/jpeg' }), { imageOrientation: 'none' }) : await createImageBitmap(new ImageData(img.data as unknown as Uint8ClampedArray<ArrayBuffer>, img.width, img.height));
  const k = Math.min(1, maxSide / Math.max(src.width, src.height));
  const width = Math.max(1, Math.round(src.width * k));
  const height = Math.max(1, Math.round(src.height * k));
  const c = new OffscreenCanvas(width, height);
  const g = c.getContext('2d');
  if (!g) return null;
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, 0, 0, width, height);
  src.close();
  const blob = await c.convertToBlob({ type: 'image/jpeg', quality });
  return { bytes: new Uint8Array(await blob.arrayBuffer()), width, height };
};

async function run(j: PdfJob): Promise<unknown> {
  const progress = (done: number, total: number) => post({ type: 'progress', done, total });
  switch (j.op) {
    case 'count':
      return (await openPdf(j.bytes, j.name)).getPageCount();
    case 'merge':
      return mergePdfs(j.files);
    case 'images':
      return imagesToPdf(j.images);
    case 'split':
      return splitPdf(j.name, j.bytes, j.parts, progress);
    case 'compress':
      return compressPdf(j.bytes, j, recompress, progress);
  }
}

self.onmessage = (e: MessageEvent<PdfJob>) => {
  run(e.data)
    .then((value) => post({ type: 'done', value }))
    .catch((err: unknown) => post({ type: 'error', message: err instanceof Error && err.name === 'UserError' ? errMsg(err) : 'PDF를 처리하지 못했어요. 파일이 손상됐거나 너무 클 수 있어요.' }));
};
