/**
 * 서식 그대로 복사·인쇄 — 한글·워드·메일에 붙여 넣어도 표와 제목이 유지되도록 인라인 스타일을 입힌 HTML을 만든다.
 * 입력은 renderMarkdown의 결과(모든 글자를 이스케이프한 뒤 자체 태그만 삽입)이고, 여기서는 스타일만 입힌다.
 */
import { renderMarkdown } from './markdown';

const STYLE: Record<string, string> = {
  h2: 'font-size:16pt;margin:14pt 0 6pt;font-weight:bold;',
  h3: 'font-size:13pt;margin:12pt 0 5pt;font-weight:bold;',
  h4: 'font-size:11pt;margin:10pt 0 4pt;font-weight:bold;',
  h5: 'font-size:10.5pt;margin:8pt 0 3pt;font-weight:bold;',
  p: 'margin:4pt 0;line-height:1.6;',
  ul: 'margin:4pt 0;padding-left:18pt;',
  ol: 'margin:4pt 0;padding-left:18pt;',
  li: 'margin:2pt 0;line-height:1.6;',
  table: 'border-collapse:collapse;width:100%;margin:6pt 0;font-size:10pt;',
  th: 'border:1px solid #666;padding:4pt 6pt;background:#e9eee6;text-align:left;vertical-align:top;font-weight:bold;',
  td: 'border:1px solid #666;padding:4pt 6pt;text-align:left;vertical-align:top;',
  blockquote: 'margin:6pt 0;padding:4pt 10pt;border-left:3px solid #b9792f;background:#f6efdc;',
  pre: 'white-space:pre-wrap;background:#f3f3f3;padding:6pt;font-family:Consolas,monospace;font-size:9.5pt;',
  hr: 'border:0;border-top:1px solid #999;margin:8pt 0;',
};

/** 마크다운 → 인라인 스타일이 붙은 HTML 문자열 */
export function styledHtml(markdown: string): string {
  const doc = new DOMParser().parseFromString(`<div id="r">${renderMarkdown(markdown)}</div>`, 'text/html');
  const root = doc.getElementById('r')!;
  for (const wrap of Array.from(root.querySelectorAll('.md-table'))) wrap.replaceWith(...Array.from(wrap.childNodes));
  for (const el of Array.from(root.querySelectorAll('*'))) {
    const st = STYLE[el.tagName.toLowerCase()];
    if (st) el.setAttribute('style', st);
    el.removeAttribute('class');
  }
  root.setAttribute('style', 'font-family:"Malgun Gothic","Noto Sans KR",sans-serif;font-size:10.5pt;color:#111;');
  return root.outerHTML;
}

/** HTML과 글자를 함께 클립보드에 넣는다. 먼저 Clipboard API, 안 되면 선택 영역 복사로 대신한다. */
export async function copyRich(html: string, text: string): Promise<void> {
  try {
    if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
      await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) })]);
      return;
    }
  } catch {
    /* 아래 대체 방식으로 */
  }
  const holder = document.createElement('div');
  holder.setAttribute('contenteditable', 'true');
  holder.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
  holder.innerHTML = html;
  document.body.appendChild(holder);
  const sel = window.getSelection();
  const range = document.createRange();
  range.selectNodeContents(holder);
  sel?.removeAllRanges();
  sel?.addRange(range);
  const ok = document.execCommand('copy');
  sel?.removeAllRanges();
  holder.remove();
  if (!ok) throw new Error('복사하지 못했어요. 결과를 직접 선택해서 복사해 주세요.');
}

/** 인쇄(또는 PDF로 저장) — 결과물만 담은 영역을 잠깐 만들어 브라우저 인쇄 창을 연다. */
export function printHtml(html: string, title: string): void {
  const root = document.createElement('div');
  root.id = 'print-root';
  const h = document.createElement('h1');
  h.textContent = title;
  h.setAttribute('style', 'font-size:18pt;margin:0 0 10pt;');
  root.append(h);
  root.insertAdjacentHTML('beforeend', html);
  document.body.appendChild(root);
  document.body.classList.add('printing');
  const done = () => {
    document.body.classList.remove('printing');
    root.remove();
    window.removeEventListener('afterprint', done);
  };
  window.addEventListener('afterprint', done);
  window.print();
  // afterprint가 오지 않는 환경(일부 미리보기)에서도 화면이 남지 않게 한다
  setTimeout(() => document.body.contains(root) && done(), 60_000);
}
