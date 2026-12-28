/**
 * 로고 만들기 — SVG로 그린 학교 휘장을 PNG·ICO로 굽는다. (로고를 고칠 때만 실행. 결과 파일은 저장소에 함께 둔다)
 * 사용: node scripts/make-icon.mjs        (이 PC의 크롬과 나눔스퀘어 글꼴 필요)
 *
 *  - 큰 그림(64px 이상): 테두리에 "모두의학교 · 창순기획" 글자, 월계수, 학교 건물이 모두 들어간 휘장
 *  - 작은 그림(32~48px): 글자가 뭉개지므로 학교 건물만 크게 넣은 휘장
 *  - 아주 작은 그림(24px 이하 · 트레이): 건물 윤곽만
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import puppeteer from 'puppeteer-core';

const NAVY = '#0f3f72';
const GOLD = '#e0a83a';
const PAPER = '#ffffff';

/** 시계탑이 있는 학교 건물 (중심 0,0 · 폭 약 200) */
const school = (c, bg, simple = false) => `
  <g fill="${c}">
    <path d="M0 -104 v26" stroke="${c}" stroke-width="${simple ? 9 : 5}" fill="none"/>
    <path d="M3 -104 l26 9 l-26 9 z" fill="${GOLD}"/>
    <path d="M-32 -46 L0 -80 L32 -46 z"/>
    <rect x="-27" y="-48" width="54" height="112"/>
    <path d="M-104 -2 L-34 -16 V64 H-104 z"/>
    <path d="M104 -2 L34 -16 V64 H104 z"/>
    <rect x="-114" y="68" width="228" height="11" rx="2"/>
  </g>
  <circle cx="0" cy="-24" r="${simple ? 15 : 14}" fill="${bg}"/>
  ${simple ? '' : `<path d="M0 -33 V-24 H7" stroke="${c}" stroke-width="3.4" fill="none" stroke-linecap="round"/>`}
  <g fill="${bg}">
    <path d="M-12 64 V32 a12 12 0 0 1 24 0 V64 z"/>
    ${(simple ? [-90, -62] : [-94, -76, -58]).map((x) => { const w = simple ? 16 : 10; return `<rect x="${x}" y="14" width="${w}" height="34"/><rect x="${-x - w}" y="14" width="${w}" height="34"/>`; }).join('')}
  </g>`;

/** 월계수 가지: 아래쪽 가운데에서 좌우로 올라간다 */
const laurel = (R) => {
  let s = '';
  for (const side of [-1, 1])
    for (let i = 0; i < 6; i++) {
      const a = ((90 + side * (15 + i * 14)) * Math.PI) / 180;
      const x = Math.cos(a) * R;
      const y = Math.sin(a) * R;
      const tangent = 90 + side * (15 + i * 14) + 90 * side;
      for (const [tilt, off] of [[-24, 9], [24, -9]]) {
        const ox = Math.cos(a) * off;
        const oy = Math.sin(a) * off;
        s += `<ellipse cx="${x + ox}" cy="${y + oy}" rx="13" ry="5.2" transform="rotate(${tangent + tilt * side} ${x + ox} ${y + oy})"/>`;
      }
    }
  return s;
};

const star = (x, y, r) => `<polygon fill="${GOLD}" points="${Array.from({ length: 10 }, (_, i) => { const a = (-90 + i * 36) * (Math.PI / 180); const q = i % 2 ? r * 0.42 : r; return `${x + Math.cos(a) * q},${y + Math.sin(a) * q}`; }).join(' ')}"/>`;

const full = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-256 -256 512 512">
  <circle r="252" fill="${NAVY}"/>
  <circle r="241" fill="none" stroke="${GOLD}" stroke-width="4"/>
  <circle r="170" fill="${PAPER}"/>
  <circle r="161" fill="none" stroke="${NAVY}" stroke-width="3"/>
  <defs>
    <path id="up" d="M-187 0 A187 187 0 0 1 187 0"/>
    <path id="dn" d="M-226 0 A226 226 0 0 0 226 0"/>
  </defs>
  <g font-family="NanumSquare, 'NanumSquare ExtraBold', 'Malgun Gothic'" font-weight="800" fill="${PAPER}" text-anchor="middle">
    <text font-size="55" letter-spacing="9"><textPath href="#up" startOffset="50%">모두의학교</textPath></text>
    <text font-size="50" letter-spacing="12"><textPath href="#dn" startOffset="50%">창순기획</textPath></text>
  </g>
  ${star(-205, 22, 17)}${star(205, 22, 17)}
  <g transform="translate(0 -22) scale(1.0)">${school(NAVY, PAPER)}</g>
  <g fill="${NAVY}">${laurel(134)}</g>
  ${star(0, 134, 15)}
</svg>`;

const small = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-128 -128 256 256">
  <circle r="126" fill="${NAVY}"/>
  <circle r="112" fill="none" stroke="${GOLD}" stroke-width="7"/>
  <g transform="translate(0 10) scale(0.8)">${school(PAPER, NAVY, true)}</g>
</svg>`;

/** 트레이용(24px 이하) — 테두리 선을 빼고 시계탑 건물 윤곽만 크게 */
const tiny = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16">
  <circle cx="8" cy="8" r="8" fill="${GOLD}"/><circle cx="8" cy="8" r="7.3" fill="#17549a"/>
  <path fill="${PAPER}" d="M8 1.6 L10.2 4.6 V12 H5.8 V4.6 Z M2.6 7.4 L5.2 6.8 V12 H2.6 Z M13.4 7.4 L10.8 6.8 V12 H13.4 Z M2.4 12.5 H13.6 V13.3 H2.4 Z"/>
  <circle cx="8" cy="5.9" r="1.05" fill="#17549a"/><rect x="7.1" y="9" width="1.8" height="3" fill="#17549a"/>
</svg>`;

/** PNG 여러 장을 ICO 하나로 묶는다 */
function ico(pngs) {
  const head = Buffer.alloc(6 + 16 * pngs.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(pngs.length, 4);
  let off = head.length;
  pngs.forEach(({ size, data }, i) => {
    const p = 6 + 16 * i;
    head.writeUInt8(size >= 256 ? 0 : size, p);
    head.writeUInt8(size >= 256 ? 0 : size, p + 1);
    head.writeUInt16LE(1, p + 4);
    head.writeUInt16LE(32, p + 6);
    head.writeUInt32LE(data.length, p + 8);
    head.writeUInt32LE(off, p + 12);
    off += data.length;
  });
  return Buffer.concat([head, ...pngs.map((p) => p.data)]);
}

const chrome = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const browser = await puppeteer.launch({ executablePath: chrome, headless: true });
const page = await browser.newPage();
const shot = async (svg, size) => {
  await page.setViewport({ width: size, height: size });
  await page.setContent(`<body style="margin:0;background:transparent"><div style="width:${size}px;height:${size}px">${svg}</div></body>`);
  await page.evaluate(() => document.fonts.ready);
  return Buffer.from(await page.screenshot({ omitBackground: true, type: 'png' }));
};
const root = process.cwd();
mkdirSync(join(root, 'src/main/assets'), { recursive: true });
mkdirSync(join(root, 'src/renderer/assets'), { recursive: true });
const sizes = [];
for (const s of [16, 20, 24]) sizes.push({ size: s, data: await shot(tiny, s) });
for (const s of [32, 40, 48]) sizes.push({ size: s, data: await shot(small, s) });
for (const s of [64, 128, 256]) sizes.push({ size: s, data: await shot(full, s) });
writeFileSync(join(root, 'build/icon.ico'), ico(sizes));
writeFileSync(join(root, 'build/icon.png'), await shot(full, 512));
for (const s of [16, 20, 24, 32]) writeFileSync(join(root, `src/main/assets/tray-${s}.png`), sizes.find((x) => x.size === s).data);
writeFileSync(join(root, 'src/renderer/assets/logo.png'), await shot(full, 160));
writeFileSync(join(root, 'src/renderer/assets/favicon.png'), sizes.find((x) => x.size === 32).data);
// 눈으로 확인하는 견본 (인자로 경로를 주면 저장)
if (process.argv[2]) {
  const b = (d) => `data:image/png;base64,${d.toString('base64')}`;
  await page.setViewport({ width: 900, height: 560 });
  await page.setContent(`<body style="margin:0;display:flex;align-items:center;gap:20px;background:linear-gradient(90deg,#fff 70%,#222 70%)"><img src="${b(await shot(full, 512).then(async (d) => (await page.setViewport({ width: 900, height: 560 }), d)))}" width=512>${[16, 24, 32, 48].map((s) => `<img src="${b(sizes.find((x) => x.size === s).data)}">`).join('')}<img src="${b(sizes.find((x) => x.size === 16).data)}" style="width:96px;image-rendering:pixelated"></body>`);
  writeFileSync(process.argv[2], await page.screenshot());
}
await browser.close();
console.log('로고를 만들었습니다: build/icon.ico, build/icon.png, src/main/assets, src/renderer/assets');
