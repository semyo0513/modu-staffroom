/** 업무 사이트 창에서 쓰는 화면 찾기 스크립트와 안내 문구 — 앱 안의 창(site-driver)과 크롬(chrome-driver)이 함께 쓴다. Electron에 의존하지 않는다. */

/** 인증서 창(KCase) 요소 — 실제 화면에서 확인 (gne.eduptl.kr, 2026-12) */
const CERT_PASSWORD = 'input[name="certPassword"]';
const CERT_OK = 'button.kc-btn-blue[tabindex="10"]';

/**
 * 화면에서 요소를 찾는 스크립트. 질의(JSON)만 받고, 암호는 다루지 않는다. 찾으면 화면 가운데로 옮기고 좌표를 돌려준다.
 * free=true 이면 그 좌표에 실제로 그 요소가 있어야(로딩 가림막·안내창에 가려지지 않아야) 돌려준다.
 * 업무포털은 화면이 뜬 뒤 몇 초 동안 "불러오는 중" 가림막이 버튼을 덮고 있어, 그때 누르면 클릭이 가림막에 먹힌다.
 */
export const FIND_SCRIPT = `(q, free) => {
  const vis = (e) => {
    const r = e.getBoundingClientRect();
    const s = getComputedStyle(e);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && s.opacity !== '0';
  };
  const label = (e) => ((e.getAttribute && (e.getAttribute('aria-label') || e.getAttribute('title'))) || e.value || e.innerText || e.textContent || '').replace(/\\s+/g, ' ').trim();
  const own = (e) => [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').replace(/\\s+/g, ' ').trim();
  let list = [];
  if (q.kind === 'button') {
    const all = [...document.querySelectorAll('button,[role=button],input[type=button],input[type=submit],a')].filter(vis);
    const exact = all.filter((e) => q.names.includes(label(e)));
    list = exact.length ? exact : all.filter((e) => { const t = label(e); return t.length <= 40 && q.names.some((n) => t.includes(n)); });
  } else if (q.kind === 'password') {
    list = [...document.querySelectorAll('${CERT_PASSWORD},[aria-label="인증서 암호 입력필드"],input[title*="인증서 암호"],input[type=password]')].filter(vis);
  } else if (q.kind === 'confirm') {
    list = [...document.querySelectorAll('${CERT_OK}')].filter(vis);
  } else if (q.kind === 'cell') {
    list = [...document.querySelectorAll('[role=gridcell],div[title],td')].filter((e) => vis(e) && label(e).includes(q.text)).sort((a, b) => label(a).length - label(b).length);
  } else {
    list = [...document.querySelectorAll('a,button,span,li,div,p,h1,h2,h3,td')].filter((e) => vis(e) && own(e).includes(q.text));
  }
  for (const el of list.slice(0, 10)) {
    el.scrollIntoView({ block: 'center', inline: 'center' });
    const r = el.getBoundingClientRect();
    const x = Math.round(r.left + r.width / 2);
    const y = Math.round(r.top + r.height / 2);
    if (!free) return { x, y };
    const hit = document.elementFromPoint(x, y);
    if (hit && (hit === el || el.contains(hit))) return { x, y };
  }
  return null;
}`;

export const TAKEOVER = /접속 중입니다/;
export const TAKEOVER2 = /기존 사용자를 종료/;
