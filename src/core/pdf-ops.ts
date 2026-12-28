/**
 * PDF 도구의 계산 부분 — 합치기 · 쪽 뽑기 · 그림을 PDF로 · 용량 줄이기. 파일은 이 컴퓨터 안에서만 다룬다.
 * 화면에서는 별도 작업자(Worker)가 불러 쓴다. 덩치가 커서 PDF 도구를 처음 쓸 때만 내려받아진다.
 */
import { EncryptedPDFError, PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFRef, decodePDFRawStream } from 'pdf-lib';
import { UserError } from './util';

export async function openPdf(bytes: Uint8Array, name = 'PDF'): Promise<PDFDocument> {
  try {
    return await PDFDocument.load(bytes, { updateMetadata: false });
  } catch (e) {
    if (e instanceof EncryptedPDFError || /encrypted/i.test(String(e))) throw new UserError(`${name}: 암호가 걸렸거나 편집이 제한된 PDF라서 다룰 수 없어요.`);
    throw new UserError(`${name}: PDF를 읽지 못했어요. 파일이 손상됐을 수 있어요.`);
  }
}

/** 여러 PDF를 차례로 합친다. pages 는 0부터 세는 쪽 번호 (없으면 전체) */
export async function mergePdfs(files: { name: string; bytes: Uint8Array; pages?: number[] }[]): Promise<Uint8Array> {
  const out = await PDFDocument.create();
  for (const f of files) {
    const src = await openPdf(f.bytes, f.name);
    const pages = await out.copyPages(src, f.pages ?? src.getPageIndices());
    for (const p of pages) out.addPage(p);
  }
  return out.save({ useObjectStreams: true });
}

/** 한 PDF를 묶음마다 따로 나눈다 (원본은 한 번만 읽는다) */
export async function splitPdf(name: string, bytes: Uint8Array, parts: number[][], progress: (done: number, total: number) => void = () => undefined): Promise<Uint8Array[]> {
  const src = await openPdf(bytes, name);
  const out: Uint8Array[] = [];
  for (const part of parts) {
    const doc = await PDFDocument.create();
    for (const p of await doc.copyPages(src, part)) doc.addPage(p);
    out.push(await doc.save({ useObjectStreams: true }));
    progress(out.length, parts.length);
  }
  return out;
}

const A4: [number, number] = [595.28, 841.89];

/** 그림(JPG·PNG)마다 한 쪽. size 를 주면 그 크기(pt) 그대로, 없으면 A4에 여백을 두고 맞춘다 */
export async function imagesToPdf(images: { name: string; bytes: Uint8Array; kind: 'jpg' | 'png'; size?: [number, number] }[]): Promise<Uint8Array> {
  const out = await PDFDocument.create();
  for (const im of images) {
    let pic;
    try {
      pic = im.kind === 'jpg' ? await out.embedJpg(im.bytes) : await out.embedPng(im.bytes);
    } catch {
      throw new UserError(`${im.name}: 그림을 읽지 못했어요.`);
    }
    if (im.size) {
      out.addPage(im.size).drawImage(pic, { x: 0, y: 0, width: im.size[0], height: im.size[1] });
      continue;
    }
    const [w, h]: [number, number] = pic.width > pic.height ? [A4[1], A4[0]] : A4;
    const m = 24;
    const k = Math.min((w - m * 2) / pic.width, (h - m * 2) / pic.height);
    out.addPage([w, h]).drawImage(pic, { x: (w - pic.width * k) / 2, y: (h - pic.height * k) / 2, width: pic.width * k, height: pic.height * k });
  }
  return out.save({ useObjectStreams: true });
}

/** PNG 예측 필터 되돌리기 (FlateDecode + Predictor 10~15) */
export function unpredict(data: Uint8Array, colors: number, columns: number): Uint8Array | null {
  const row = colors * columns;
  const rows = Math.floor(data.length / (row + 1));
  const out = new Uint8Array(rows * row);
  for (let y = 0; y < rows; y++) {
    const f = data[y * (row + 1)]!;
    if (f > 4) return null;
    for (let x = 0; x < row; x++) {
      const v = data[y * (row + 1) + 1 + x]!;
      const a = x >= colors ? out[y * row + x - colors]! : 0;
      const b = y ? out[(y - 1) * row + x]! : 0;
      const c = y && x >= colors ? out[(y - 1) * row + x - colors]! : 0;
      let p = 0;
      if (f === 1) p = a;
      else if (f === 2) p = b;
      else if (f === 3) p = (a + b) >> 1;
      else if (f === 4) {
        const e = a + b - c;
        const pa = Math.abs(e - a);
        const pb = Math.abs(e - b);
        const pc = Math.abs(e - c);
        p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[y * row + x] = v + p;
    }
  }
  return out;
}

export type RawImage = { type: 'jpeg'; bytes: Uint8Array } | { type: 'rgba'; data: Uint8ClampedArray; width: number; height: number };
/** 그림을 maxSide 이하 JPEG로 다시 만든다 (작업자에서는 OffscreenCanvas, 시험에서는 가짜) */
export type Recompress = (img: RawImage, maxSide: number, quality: number) => Promise<{ bytes: Uint8Array; width: number; height: number } | null>;

/**
 * 용량 줄이기 — 글자는 그대로 두고 안에 든 사진만 다시 줄인다.
 * 투명 정보(SMask)로 쓰는 그림, 인쇄용(CMYK)·색인 색상 그림은 색이 틀어질 수 있어 건드리지 않는다.
 */
export async function compressPdf(bytes: Uint8Array, opt: { maxSide: number; quality: number }, recompress: Recompress, progress: (done: number, total: number) => void = () => undefined): Promise<{ bytes: Uint8Array; images: number }> {
  const doc = await openPdf(bytes);
  const ctx = doc.context;
  const name = (s: string) => PDFName.of(s);
  const masks = new Set<PDFRef>();
  const pics: [PDFRef, PDFRawStream][] = [];
  for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream) || obj.dict.lookup(name('Subtype')) !== name('Image')) continue;
    for (const k of ['SMask', 'Mask']) {
      const m = obj.dict.get(name(k));
      if (m instanceof PDFRef) masks.add(m);
    }
    pics.push([ref, obj]);
  }
  const num = (d: PDFDict, k: string): number => {
    const v = d.lookup(name(k));
    return v instanceof PDFNumber ? v.asNumber() : 0;
  };
  const channels = (d: PDFDict): number => {
    const cs = d.lookup(name('ColorSpace'));
    if (cs === name('DeviceRGB')) return 3;
    if (cs === name('DeviceGray')) return 1;
    if (cs instanceof PDFArray && cs.lookup(0) === name('ICCBased')) {
      const p = cs.lookup(1);
      if (p instanceof PDFRawStream) return num(p.dict, 'N');
    }
    return 0;
  };

  let changed = 0;
  let i = 0;
  for (const [ref, obj] of pics) {
    progress(i++, pics.length);
    const d = obj.dict;
    const w = num(d, 'Width');
    const h = num(d, 'Height');
    const n = channels(d);
    if (masks.has(ref) || w * h < 40_000 || w * h > 120_000_000 || (n !== 1 && n !== 3) || num(d, 'BitsPerComponent') !== 8) continue;
    if (d.has(name('Decode')) || d.has(name('ImageMask')) || d.lookup(name('Mask')) instanceof PDFArray) continue;
    const sm = d.lookup(name('SMask'));
    if (sm instanceof PDFRawStream && sm.dict.has(name('Matte'))) continue;
    let filter = d.lookup(name('Filter'));
    if (filter instanceof PDFArray) filter = filter.size() === 1 ? filter.lookup(0) : undefined;

    let raw: RawImage | null = null;
    if (filter === name('DCTDecode')) raw = { type: 'jpeg', bytes: obj.contents };
    else if (filter === name('FlateDecode')) {
      let px: Uint8Array | null = null;
      try {
        px = decodePDFRawStream(obj).decode();
      } catch {
        continue;
      }
      let parms = d.lookup(name('DecodeParms'));
      if (parms instanceof PDFArray) parms = parms.size() ? parms.lookup(0) : undefined;
      const pred = parms instanceof PDFDict ? num(parms, 'Predictor') || 1 : 1;
      if (pred >= 10) px = unpredict(px, n, w);
      else if (pred !== 1) continue;
      if (!px || px.length < w * h * n) continue;
      const data = new Uint8ClampedArray(w * h * 4);
      for (let p = 0, q = 0; p < data.length; p += 4, q += n) {
        data[p] = px[q]!;
        data[p + 1] = n === 3 ? px[q + 1]! : px[q]!;
        data[p + 2] = n === 3 ? px[q + 2]! : px[q]!;
        data[p + 3] = 255;
      }
      raw = { type: 'rgba', data, width: w, height: h };
    }
    if (!raw) continue;
    const r = await recompress(raw, opt.maxSide, opt.quality).catch(() => null);
    if (!r || r.bytes.length > obj.contents.length * 0.9) continue;
    const nd = d.clone(ctx);
    for (const k of ['DecodeParms', 'Length']) nd.delete(name(k));
    nd.set(name('Filter'), name('DCTDecode'));
    nd.set(name('ColorSpace'), name('DeviceRGB'));
    nd.set(name('Width'), PDFNumber.of(r.width));
    nd.set(name('Height'), PDFNumber.of(r.height));
    ctx.assign(ref, PDFRawStream.of(nd, r.bytes));
    changed++;
  }
  progress(pics.length, pics.length);
  const out = await doc.save({ useObjectStreams: true });
  return out.length < bytes.length ? { bytes: out, images: changed } : { bytes, images: 0 };
}
