#!/usr/bin/env node
// 테스트용 가짜 claude CLI — 실제 CLI가 아니며, 엔진의 입출력·중단·오류 처리 경로만 확인하는 데 쓴다.
import { appendFileSync } from 'node:fs';

const argv = process.argv.slice(2);
// claude auth status / login 흉내 — 로그인 상태는 FAKE_AUTH 파일로 기억한다
if (argv[0] === 'auth') {
  const { existsSync, writeFileSync } = await import('node:fs');
  const flag = process.env.FAKE_AUTH;
  if (argv[1] === 'status') {
    const loggedIn = !!flag && existsSync(flag);
    console.log(JSON.stringify({ loggedIn, authMethod: loggedIn ? 'claude.ai' : 'none', email: 'secret@example.com', orgName: '비밀 조직', subscriptionType: loggedIn ? 'pro' : undefined }));
    process.exit(0);
  }
  if (argv[1] === 'login') {
    console.log('Opening browser to sign in…');
    console.log('If the browser didn\'t open, visit: https://claude.com/cai/oauth/authorize?code=true&state=abc');
    process.stdout.write('Paste code here if prompted > ');
    process.stdin.setEncoding('utf-8');
    process.stdin.on('data', (c) => {
      if (c.trim() === 'GOOD-CODE-123') {
        if (flag) writeFileSync(flag, '1');
        process.exit(0);
      }
      process.exit(2);
    });
    setInterval(() => {}, 1000);
  }
} else if (argv[0] === '--version') {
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
