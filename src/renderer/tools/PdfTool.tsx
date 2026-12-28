import { useRef, useState } from 'react';
import { zipStore } from '@core/docx';
import { parsePageRange, splitRanges } from '@core/page-range';
import { errMsg, safeFileName } from '@core/util';
import { toast } from '../store';
import { renderPages, runPdf, saveFile, sizeText, type Progress } from './pdf';

type Mode = 'merge' | 'split' | 'compress' | 'toImage' | 'fromImage';
const MODES: { id: Mode; label: string; go: string; hint: string }[] = [
  { id: 'merge', label: '합치기', go: '합쳐서 저장', hint: 'PDF 여러 개를 위에서부터 차례로 한 파일로 만들어요. 파일마다 넣을 쪽을 정할 수 있어요.' },
  { id: 'split', label: '나누기·쪽 뽑기', go: '나눠서 저장', hint: '쉼표로 나눈 묶음마다 파일 하나가 돼요. 예) 1-3, 4-6 → 파일 두 개' },
  { id: 'compress', label: '용량 줄이기', go: '줄여서 저장', hint: '안에 든 사진을 줄여 메일·공문에 붙이기 쉽게 만들어요.' },
  { id: 'toImage', label: 'PDF → 그림', go: '그림으로 저장', hint: '쪽마다 그림 파일로 바꿔요. 여러 쪽이면 ZIP으로 묶어요.' },
  { id: 'fromImage', label: '그림 → PDF', go: 'PDF로 저장', hint: 'JPG·PNG를 위에서부터 한 쪽씩 A4에 맞춰 넣어요.' },
];
const MAX = 200 * 1024 * 1024;

interface Item {
  key: number;
  name: string;
  bytes: Uint8Array;
  /** PDF 쪽수 */
  pages: number | null;
  range: string;
}
let seq = 1;
const base = (n: string) => safeFileName(n.replace(/\.[^.]+$/, ''), '문서').slice(0, 80);
const isPdf = (b: Uint8Array) => new TextDecoder('latin1').decode(b.subarray(0, 1024)).includes('%PDF-');
const imageKind = (b: Uint8Array): 'jpg' | 'png' | null => (b[0] === 0xff && b[1] === 0xd8 ? 'jpg' : b[0] === 0x89 && b[1] === 0x50 ? 'png' : null);

export default function PdfTool() {
  const [mode, setMode] = useState<Mode>('merge');
  const [items, setItems] = useState<Item[]>([]);
  const [split, setSplit] = useState('');
  const [level, setLevel] = useState<'normal' | 'small' | 'scan'>('normal');
  const [dpi, setDpi] = useState(150);
  const [fmt, setFmt] = useState<'jpg' | 'png'>('jpg');
  const [busy, setBusy] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState('');
  const [over, setOver] = useState(false);
  const cancel = useRef(false);
  const pick = useRef<HTMLInputElement>(null);
  const many = mode === 'merge' || mode === 'fromImage';
  const info = MODES.find((m) => m.id === mode)!;

  const change = (m: Mode) => {
    setMode(m);
    setSplit('');
    setResult('');
    // 그림 → PDF 를 오갈 때만 목록을 비운다 (파일 종류가 다르다)
    if ((m === 'fromImage') !== (mode === 'fromImage')) setItems([]);
    else if (m !== 'merge') setItems((l) => l.slice(0, 1));
  };

  const add = async (files: File[]) => {
    setResult('');
    const next: Item[] = [];
    let total = many ? items.reduce((n, i) => n + i.bytes.length, 0) : 0;
    for (const f of many ? files : files.slice(0, 1)) {
      total += f.size;
      if (total > MAX) {
        toast('err', '한 번에 200MB까지 다룰 수 있어요.');
        break;
      }
      const bytes = new Uint8Array(await f.arrayBuffer());
      if (mode === 'fromImage' ? !imageKind(bytes) : !isPdf(bytes)) {
        toast('err', `${f.name}: ${mode === 'fromImage' ? 'JPG나 PNG 그림' : 'PDF 파일'}이 아니에요.`);
        continue;
      }
      let pages: number | null = null;
      if (mode !== 'fromImage') {
        try {
          pages = await runPdf<number>({ op: 'count', name: f.name, bytes });
        } catch (e) {
          toast('err', errMsg(e));
          continue;
        }
      }
      next.push({ key: seq++, name: f.name, bytes, pages, range: '' });
    }
    if (next.length) setItems((l) => (many ? [...l, ...next] : next));
  };
  const move = (i: number, d: number) =>
    setItems((l) => {
      const n = [...l];
      const [x] = n.splice(i, 1);
      n.splice(i + d, 0, x!);
      return n;
    });

  const work = async () => {
    const one = items[0]!;
    const progress: Progress = (done, total) => setBusy({ done, total });
    cancel.current = false;
    setBusy({ done: 0, total: 0 });
    setResult('');
    try {
      if (mode === 'merge') {
        const out = await runPdf<Uint8Array>({ op: 'merge', files: items.map((i) => ({ name: i.name, bytes: i.bytes, pages: parsePageRange(i.range, i.pages!) })) });
        saveFile(out, `${base(one.name)}_합침.pdf`, 'application/pdf');
        setResult(`${items.length}개를 합쳤어요 (${sizeText(out.length)}).`);
      } else if (mode === 'fromImage') {
        const out = await runPdf<Uint8Array>({ op: 'images', images: items.map((i) => ({ name: i.name, bytes: i.bytes, kind: imageKind(i.bytes)! })) });
        saveFile(out, `${base(one.name)}.pdf`, 'application/pdf');
        setResult(`그림 ${items.length}장을 PDF로 만들었어요 (${sizeText(out.length)}).`);
      } else if (mode === 'split') {
        const parts = splitRanges(split, one.pages!);
        const out = await runPdf<Uint8Array[]>({ op: 'split', name: one.name, bytes: one.bytes, parts }, progress);
        const names = parts.map((p, i) => `${base(one.name)}_${i + 1}_${p.length > 1 ? `${p[0]! + 1}-${p.at(-1)! + 1}` : p[0]! + 1}쪽.pdf`);
        if (out.length === 1) saveFile(out[0]!, names[0]!, 'application/pdf');
        else saveFile(zipStore(out.map((data, i) => ({ name: names[i]!, data }))), `${base(one.name)}_나눔.zip`, 'application/zip');
        setResult(out.length === 1 ? '고른 쪽만 뽑았어요.' : `파일 ${out.length}개로 나눠 ZIP으로 묶었어요.`);
      } else if (mode === 'compress') {
        let out: Uint8Array;
        if (level === 'scan') {
          const pics = await renderPages(one.bytes, (n) => parsePageRange('', n), { dpi: 130, type: 'image/jpeg', quality: 0.6 }, progress, () => cancel.current);
          out = await runPdf<Uint8Array>({ op: 'images', images: pics.map((p) => ({ name: one.name, bytes: p.bytes, kind: 'jpg' as const, size: p.size })) });
        } else out = (await runPdf<{ bytes: Uint8Array }>({ op: 'compress', bytes: one.bytes, ...(level === 'normal' ? { maxSide: 2000, quality: 0.72 } : { maxSide: 1300, quality: 0.55 }) }, progress)).bytes;
        if (out.length >= one.bytes.length * 0.97) {
          setResult(`더 줄일 수 있는 사진이 거의 없어요 (${sizeText(one.bytes.length)}).${level === 'scan' ? '' : ' 꼭 줄여야 하면 다른 방법을 골라 보세요.'}`);
        } else {
          saveFile(out, `${base(one.name)}_줄임.pdf`, 'application/pdf');
          setResult(`${sizeText(one.bytes.length)} → ${sizeText(out.length)} (${Math.round((1 - out.length / one.bytes.length) * 100)}% 줄었어요).`);
        }
      } else {
        let list: number[] = [];
        const type = fmt === 'jpg' ? ('image/jpeg' as const) : ('image/png' as const);
        const pics = await renderPages(one.bytes, (n) => (list = parsePageRange(split, n)), { dpi, type, quality: 0.9 }, progress, () => cancel.current);
        const w = String(one.pages ?? 1).length;
        const names = list.map((p) => `${base(one.name)}_${String(p + 1).padStart(w, '0')}.${fmt}`);
        if (pics.length === 1) saveFile(pics[0]!.bytes, names[0]!, type);
        else saveFile(zipStore(pics.map((p, i) => ({ name: names[i]!, data: p.bytes }))), `${base(one.name)}_그림.zip`, 'application/zip');
        setResult(`${pics.length}쪽을 그림으로 바꿨어요.`);
      }
    } catch (e) {
      toast('err', errMsg(e));
    } finally {
      setBusy(null);
    }
  };
  const ready = items.length >= (mode === 'merge' ? 2 : 1) && (mode !== 'split' || split.trim() !== '');
  const onlyOneMerge = mode === 'merge' && items.length === 1;

  return (
    <div className="tool-grid">
      <section className="panel" aria-labelledby="pdf-h">
        <h2 id="pdf-h">📄 PDF 도구</h2>
        <div className="chips" role="group" aria-label="할 일">
          {MODES.map((m) => (
            <button key={m.id} className={`chip${mode === m.id ? ' on' : ''}`} aria-pressed={mode === m.id} disabled={!!busy} onClick={() => change(m.id)}>
              {m.label}
            </button>
          ))}
        </div>
        <p className="muted small">{info.hint}</p>
        <div
          className={`drop${over ? ' over' : ''}`}
          onDragOver={(e) => (e.preventDefault(), setOver(true))}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setOver(false);
            if (!busy) void add([...e.dataTransfer.files]);
          }}
        >
          <span>{mode === 'fromImage' ? '그림(JPG·PNG)' : 'PDF 파일'}을 여기로 끌어다 놓거나</span>
          <button className="btn" disabled={!!busy} onClick={() => pick.current?.click()}>
            파일 고르기
          </button>
          <input
            ref={pick}
            type="file"
            hidden
            multiple={many}
            accept={mode === 'fromImage' ? 'image/jpeg,image/png' : 'application/pdf,.pdf'}
            onChange={(e) => {
              const fs = [...(e.target.files ?? [])];
              e.target.value = '';
              void add(fs);
            }}
          />
        </div>
        {items.length > 0 && (
          <ul className="pdf-list">
            {items.map((it, i) => (
              <li key={it.key}>
                <span className="name" title={it.name}>
                  {it.name}
                </span>
                <small className="muted nowrap">
                  {it.pages !== null && `${it.pages}쪽 · `}
                  {sizeText(it.bytes.length)}
                </small>
                {mode === 'merge' && <input className="input range" aria-label={`${it.name} 넣을 쪽`} placeholder="전체 (예: 1-3,5)" value={it.range} onChange={(e) => setItems((l) => l.map((x) => (x.key === it.key ? { ...x, range: e.target.value } : x)))} />}
                {many && (
                  <>
                    <button className="icon-btn small" aria-label={`${it.name} 위로`} disabled={i === 0 || !!busy} onClick={() => move(i, -1)}>
                      ↑
                    </button>
                    <button className="icon-btn small" aria-label={`${it.name} 아래로`} disabled={i === items.length - 1 || !!busy} onClick={() => move(i, 1)}>
                      ↓
                    </button>
                  </>
                )}
                <button className="icon-btn small" aria-label={`${it.name} 빼기`} disabled={!!busy} onClick={() => setItems((l) => l.filter((x) => x.key !== it.key))}>
                  ✕
                </button>
              </li>
            ))}
          </ul>
        )}

        {(mode === 'split' || mode === 'toImage') && (
          <label className="field">
            <span>{mode === 'split' ? '나눌 쪽' : '바꿀 쪽 (비우면 전체)'}</span>
            <input className="input" value={split} placeholder={mode === 'split' ? '예) 1-3, 4-6, 7-' : '예) 1-3, 5'} onChange={(e) => setSplit(e.target.value)} />
          </label>
        )}
        {mode === 'compress' && (
          <label className="field">
            <span>얼마나 줄일까요?</span>
            <select className="input" value={level} onChange={(e) => setLevel(e.target.value as typeof level)}>
              <option value="normal">보통 — 인쇄해도 괜찮은 화질</option>
              <option value="small">작게 — 화면으로 볼 용도</option>
              <option value="scan">가장 작게 — 쪽 전체를 사진으로 (글자 검색·복사 안 됨)</option>
            </select>
          </label>
        )}
        {mode === 'toImage' && (
          <div className="grid-2">
            <label className="field">
              <span>해상도</span>
              <select className="input" value={dpi} onChange={(e) => setDpi(Number(e.target.value))}>
                <option value={100}>100dpi (화면용)</option>
                <option value={150}>150dpi (보통)</option>
                <option value={200}>200dpi (선명)</option>
                <option value={300}>300dpi (인쇄용)</option>
              </select>
            </label>
            <label className="field">
              <span>그림 종류</span>
              <select className="input" value={fmt} onChange={(e) => setFmt(e.target.value as 'jpg' | 'png')}>
                <option value="jpg">JPG (작음)</option>
                <option value="png">PNG (글자가 또렷함)</option>
              </select>
            </label>
          </div>
        )}
        {busy && (
          <div role="status">
            <p className="small">{busy.total ? `${busy.total} 가운데 ${busy.done} 끝남` : '처리하는 중…'}</p>
            <div className="meter">
              <i style={{ width: busy.total ? `${(busy.done / busy.total) * 100}%` : '15%' }} />
            </div>
          </div>
        )}
        {result && (
          <p className="callout" role="status">
            {result}
          </p>
        )}
        <div className="row end">
          {onlyOneMerge && <span className="small muted grow">합칠 PDF를 하나 더 넣어 주세요.</span>}
          {busy && (mode === 'toImage' || (mode === 'compress' && level === 'scan')) && (
            <button className="btn" onClick={() => (cancel.current = true)}>
              그만두기
            </button>
          )}
          <button className="btn primary" disabled={!ready || !!busy} onClick={() => void work()}>
            {info.go}
          </button>
        </div>
      </section>

      <section className="panel" aria-labelledby="pdf-help">
        <h2 id="pdf-help">🛡 알아 두세요</h2>
        <ul className="plain small">
          <li>파일은 이 컴퓨터 안에서만 처리해요. 인터넷이나 AI로 보내지 않아요.</li>
          <li>원본은 그대로 두고 새 파일로 저장해요.</li>
          <li>암호가 걸리거나 편집이 제한된 PDF는 다루지 않아요.</li>
          <li>전자서명이 있는 PDF를 합치거나 줄이면 서명의 효력이 없어져요. 원본을 꼭 보관하세요.</li>
          <li>한 번에 200MB까지 다룰 수 있어요.</li>
        </ul>
      </section>
    </div>
  );
}
