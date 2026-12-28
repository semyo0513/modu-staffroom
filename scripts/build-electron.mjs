// Electron 메인/프리로드 번들 스크립트 (esbuild)
// - 렌더러는 vite가 dist/renderer 로 빌드한다.
// - electron 모듈만 외부로 두고 나머지(zod 등)는 번들에 포함해 설치 용량을 줄인다.
import { build } from 'esbuild';

const common = {
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  sourcemap: false,
  external: ['electron'],
  loader: { '.png': 'dataurl' }, // 트레이 아이콘은 파일을 따로 읽지 않고 코드에 넣는다
  tsconfig: 'tsconfig.json',
  logLevel: 'info',
};

await build({ ...common, entryPoints: ['src/main/index.ts'], outfile: 'dist/main/index.cjs' });
await build({ ...common, entryPoints: ['src/preload/index.ts'], outfile: 'dist/preload/index.cjs' });
console.log('Electron 번들 완료: dist/main/index.cjs, dist/preload/index.cjs');
