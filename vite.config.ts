import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const pkg = JSON.parse(readFileSync(r('./package.json'), 'utf-8')) as { version: string };

/**
 * 빌드 결과물(Electron·GitHub Pages 공통)에만 엄격한 CSP를 주입한다.
 * 개발 서버에서는 React Fast Refresh의 인라인 스크립트가 필요하므로 적용하지 않는다.
 */
function strictCsp(): Plugin {
  const csp = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
  return {
    name: 'strict-csp',
    apply: 'build',
    transformIndexHtml(html) {
      return html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${csp}" />`);
    },
  };
}

/** 글꼴이 안 든 한글 PDF도 읽을 수 있도록 pdf.js 의 글자표·기본 글꼴을 함께 넣는다 (PDF를 그림으로 바꿀 때만 읽는다) */
function pdfjsData(): Plugin {
  return {
    name: 'pdfjs-data',
    apply: 'build',
    // fs.cpSync 는 한글이 든 경로에서 Node가 죽으므로 파일마다 번들에 넣는다
    generateBundle() {
      for (const d of ['cmaps', 'standard_fonts'])
        for (const f of readdirSync(r(`./node_modules/pdfjs-dist/${d}`))) this.emitFile({ type: 'asset', fileName: `pdfjs/${d}/${f}`, source: readFileSync(r(`./node_modules/pdfjs-dist/${d}/${f}`)) });
    },
  };
}

export default defineConfig({
  root: r('./src/renderer'),
  base: './', // file:// (Electron)과 GitHub Pages 하위 경로 모두에서 동작
  plugins: [react(), strictCsp(), pdfjsData()],
  worker: { format: 'es' },
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  resolve: { alias: { '@core': r('./src/core') } },
  build: {
    outDir: r('./dist/renderer'),
    emptyOutDir: true,
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 1200,
  },
  server: { port: 5173, strictPort: true },
});
