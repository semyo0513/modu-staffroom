import { PDFDocument, PDFName, PDFRawStream, PDFNumber } from 'pdf-lib';
import { deflateSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parsePageRange, splitRanges } from '../src/core/page-range';
import { compressPdf, imagesToPdf, mergePdfs, openPdf, splitPdf, unpredict, type Recompress } from '../src/core/pdf-ops';
import { DEFAULT_TAB_PASTE, parseCells, pasteSteps, toTabbedText, type TabPasteStatus } from '../src/core/tab-paste';
import { TabPaste, startKeySender, type KeySender } from '../src/main/tab-paste';

describe('모두의 복붙 — 자료 읽기', () => {
  it('엑셀에서 복사한 모양을 칸으로 나눈다', () => {
    expect(parseCells('90\r\n85\r\n\r\n70\r\n')).toEqual([['90'], ['85'], [''], ['70']]);
    expect(parseCells('a\tb\nc\t')).toEqual([['a', 'b'], ['c', '']]);
    expect(parseCells('"첫 줄\n둘째 ""줄"""\t2')).toEqual([['첫 줄\n둘째 "줄"', '2']]);
    expect(parseCells('"그냥 따옴표" 글\tb')).toEqual([['"그냥 따옴표" 글', 'b']]);
    expect(parseCells('\n')).toEqual([]);
  });

  it('정한 횟수만큼 Tab을 넣고, 마지막 칸 뒤에는 아무것도 누르지 않는다', () => {
    const rows = parseCells('1\t2\n3\t4');
    expect(pasteSteps(rows, { tabs: 2, rowEnd: 'same', rowTabs: 1 }).map((s) => s.tabs)).toEqual([2, 2, 2, 0]);
    expect(pasteSteps(rows, { tabs: 1, rowEnd: 'tabs', rowTabs: 5 }).map((s) => s.tabs)).toEqual([1, 5, 1, 0]);
    expect(pasteSteps(rows, { tabs: 1, rowEnd: 'enter', rowTabs: 1 }).map((s) => s.enter)).toEqual([false, true, false, false]);
    expect(toTabbedText(rows, { tabs: 3, rowEnd: 'enter', rowTabs: 1 })).toBe('1\t\t\t2\r\n3\t\t\t4');
  });
});

describe('모두의 복붙 — 동작', () => {
  function setup(clip: string, sendOk: (i: number, keys: Map<string, () => void>) => boolean = () => true) {
    const keys = new Map<string, () => void>();
    const sent: string[] = [];
    let text = clip;
    const closed = vi.fn();
    const states: TabPasteStatus[] = [];
    const sender: KeySender = {
      window: async () => '7',
      send: async (s) => {
        if (!sendOk(sent.length, keys)) return false;
        sent.push(`${s.paste ? text : s.type}|${s.tabs}`);
        return true;
      },
      close: closed,
    };
    const p = new TabPaste({
      platform: 'win32',
      shortcuts: { register: (k, cb) => (keys.has(k) ? false : (keys.set(k, cb), true)), unregister: (k) => void keys.delete(k) },
      clipboard: { read: () => text, write: (t) => (text = t), keep: () => { const old = text; return () => (text = old); } },
      startSender: async () => sender,
      emit: (s) => states.push(s),
    });
    return { p, keys, sent, closed, states, clip: () => text };
  }
  let live: TabPaste | null = null;
  afterEach(() => void live?.off());

  it('켜기 전에는 단축키가 없고, 끄면 단축키와 도우미가 모두 사라진다', async () => {
    const t = setup('1');
    live = t.p;
    expect(t.keys.size).toBe(0);
    await t.p.on({ ...DEFAULT_TAB_PASTE });
    expect([...t.keys.keys()]).toEqual(['F8']);
    t.p.off();
    expect(t.keys.size).toBe(0);
    expect(t.closed).toHaveBeenCalled();
  });

  it('차례로 넣고 원래 클립보드로 되돌린다. 상태에는 자료 내용이 없다', async () => {
    const t = setup('김치\n\n찌개');
    live = t.p;
    await t.p.on({ ...DEFAULT_TAB_PASTE, tabs: 2 });
    await t.p.run();
    expect(t.sent).toEqual(['김치|2', '|2', '찌개|0']);
    expect(t.clip()).toBe('김치\n\n찌개');
    expect(t.p.get().state).toBe('done');
    expect(t.keys.has('Escape')).toBe(false);
    expect(JSON.stringify(t.states)).not.toContain('김치');
  });

  it('창이 바뀌거나 Esc를 누르면 멈춘다', async () => {
    const a = setup('1\n2\n3', (i) => i < 1);
    await a.p.on({ ...DEFAULT_TAB_PASTE });
    await a.p.run();
    expect(a.p.get()).toMatchObject({ state: 'stopped', done: 1 });
    a.p.off();
    const b = setup('1\n2\n3', (i, keys) => (i === 1 && keys.get('Escape')?.(), true));
    await b.p.on({ ...DEFAULT_TAB_PASTE });
    await b.p.run();
    expect(b.p.get()).toMatchObject({ state: 'stopped', done: 2 });
    expect(b.p.get().message).toContain('Esc');
    b.p.off();
  });

  it('단축키를 이미 다른 프로그램이 쓰면 알려 주고 켜지지 않는다', async () => {
    const t = setup('1');
    t.keys.set('F8', () => undefined);
    await expect(t.p.on({ ...DEFAULT_TAB_PASTE })).rejects.toThrow('다른 프로그램');
    expect(t.p.get().on).toBe(false);
  });

  // 실제 PowerShell 도우미: 뜨는지, 창 번호를 돌려주는지, 창이 다르면 아무 키도 누르지 않는지만 본다 (키는 누르지 않는다)
  it.runIf(process.platform === 'win32')('키 입력 도우미가 뜨고, 다른 창이면 누르지 않는다', async () => {
    const s = await startKeySender(40_000);
    expect(await s.window()).toMatch(/^-?\d+$/);
    expect(await s.send({ paste: true, type: '가', tabs: 1, enter: false, gap: 40 }, '-1')).toBe(false);
    s.close();
  }, 50_000);
});

describe('쪽 번호 읽기', () => {
  it('묶음과 열린 범위를 읽고, 벗어나면 알려 준다', () => {
    expect(parsePageRange('', 3)).toEqual([0, 1, 2]);
    expect(parsePageRange('3, 1~2쪽', 3)).toEqual([2, 0, 1]);
    expect(splitRanges('1-2, 3-', 5)).toEqual([[0, 1], [2, 3, 4]]);
    for (const bad of ['0', '4-2', '6', 'a']) expect(() => parsePageRange(bad, 5)).toThrow();
  });
});

describe('PDF 도구', () => {
  const make = async (sizes: number[]) => {
    const d = await PDFDocument.create();
    for (const w of sizes) d.addPage([w, 200]).drawText(`page ${w}`);
    return d.save();
  };
  const widths = async (b: Uint8Array) => (await openPdf(b)).getPages().map((p) => p.getWidth());

  it('합치기·나누기', async () => {
    const [a, b] = [await make([101, 102, 103]), await make([201, 202])];
    expect(await widths(await mergePdfs([{ name: 'a', bytes: a, pages: [2, 0] }, { name: 'b', bytes: b }]))).toEqual([103, 101, 201, 202]);
    const parts = await splitPdf('a', a, [[0], [1, 2]]);
    expect(await Promise.all(parts.map(widths))).toEqual([[101], [102, 103]]);
    await expect(openPdf(new Uint8Array([1, 2, 3]), '깨진파일')).rejects.toThrow('깨진파일');
  });

  it('그림을 PDF로', async () => {
    const png = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
    expect((await openPdf(await imagesToPdf([{ name: 'x', bytes: png, kind: 'png' }, { name: 'y', bytes: png, kind: 'png', size: [300, 200] }]))).getPages().map((p) => Math.round(p.getWidth()))).toEqual([595, 300]);
  });

  it('줄이기: 사진만 바꾸고 투명 정보·색인 그림은 건드리지 않는다', async () => {
    const d = await PDFDocument.create();
    const page = d.addPage([400, 400]);
    page.drawText('keep');
    const [w, h] = [300, 300];
    const noise = Uint8Array.from({ length: w * h * 3 }, (_, i) => (i * 7919 + (i >> 3) * 104729) & 255);
    const add = (cs: PDFName | string, data: Uint8Array, extra: Record<string, unknown> = {}) => d.context.register(PDFRawStream.of(d.context.obj({ Type: 'XObject', Subtype: 'Image', Width: w, Height: h, BitsPerComponent: 8, ColorSpace: cs, Filter: 'FlateDecode', ...extra } as never) as never, new Uint8Array(deflateSync(data))));
    const mask = add('DeviceGray', noise.subarray(0, w * h));
    const pic = add('DeviceRGB', noise, { SMask: mask });
    const src = await d.save({ useObjectStreams: false });
    const calls: number[] = [];
    const fake: Recompress = async (img) => {
      calls.push(img.type === 'rgba' ? img.data.length : 0);
      return { bytes: new Uint8Array(500), width: 100, height: 100 };
    };
    const r = await compressPdf(src, { maxSide: 100, quality: 0.5 }, fake);
    expect(calls).toEqual([w * h * 4]);
    expect(r.images).toBe(1);
    expect(r.bytes.length).toBeLessThan(src.length);
    const out = await openPdf(r.bytes);
    const o = out.context.lookup(pic) as PDFRawStream;
    expect(o.dict.lookup(PDFName.of('Filter'))).toBe(PDFName.of('DCTDecode'));
    expect((o.dict.lookup(PDFName.of('Width')) as PDFNumber).asNumber()).toBe(100);
    expect((out.context.lookup(mask) as PDFRawStream).dict.lookup(PDFName.of('Filter'))).toBe(PDFName.of('FlateDecode'));
    expect(out.getPageCount()).toBe(1);
  });

  it('PNG 예측 필터를 되돌린다', () => {
    expect([...unpredict(Uint8Array.from([1, 5, 1, 1, 2, 1, 1, 1]), 1, 3)!]).toEqual([5, 6, 7, 6, 7, 8]);
    expect(unpredict(Uint8Array.from([9, 1]), 1, 1)).toBeNull();
  });
});
