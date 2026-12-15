#!/usr/bin/env node
// 테스트용 가짜 claude CLI — 실제 CLI가 아니며, 엔진의 입출력·중단·오류 처리 경로만 확인하는 데 쓴다.
import { appendFileSync } from 'node:fs';

const argv = process.argv.slice(2);
if (argv[0] === '--version') {
  console.log('0.0.0-fake');
  process.exit(0);
}

let stdin = '';
process.stdin.setEncoding('utf-8');
process.stdin.on('data', (c) => (stdin += c));
process.stdin.on('end', () => {
  if (process.env.FAKE_LOG) appendFileSync(process.env.FAKE_LOG, JSON.stringify({ argv, stdin, pid: process.pid }) + '\n');
  const out = (o) => process.stdout.write(JSON.stringify(o) + '\n');

  if (stdin.includes('[FAKE:hang]')) {
    out({ type: 'system', subtype: 'init', session_id: 'sess-hang-0001' });
    setInterval(() => {}, 1000);
    return;
  }
  if (stdin.includes('[FAKE:fail]')) {
    process.stderr.write('boom: not logged in\n');
    process.exit(3);
  }
  if (stdin.includes('[FAKE:big]')) {
    const chunk = 'x'.repeat(1024 * 1024);
    for (let i = 0; i < 12; i++) process.stdout.write(chunk);
    setInterval(() => {}, 1000);
    return;
  }
  if (stdin.includes('[FAKE:error]')) {
    out({ type: 'system', subtype: 'init', session_id: 'sess-err-00001' });
    out({ type: 'result', subtype: 'error_during_execution', is_error: true, result: '로그인이 필요합니다.' });
    process.exit(1);
  }
  out({ type: 'system', subtype: 'init', session_id: 'sess-fake-0001' });
  out({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path: 'a.csv' } }], usage: { input_tokens: 10, output_tokens: 1 } } });
  out({ type: 'assistant', message: { content: [{ type: 'text', text: '## 결과\n표를 만들었어요.' }], usage: { input_tokens: 0, output_tokens: 20 } } });
  out({ type: 'result', subtype: 'success', is_error: false, result: '## 결과\n표를 만들었어요.', session_id: 'sess-fake-0001', usage: { input_tokens: 10, output_tokens: 21 } });
});
