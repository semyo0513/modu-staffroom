#!/usr/bin/env node
// 시험용 가짜 codex — 받은 인자와 표준 입력을 기록하고, 실제 CLI(0.180.0)와 같은 모양의 줄을 출력한다
import { appendFileSync } from 'node:fs';
const argv = process.argv.slice(2);
if (argv[0] === 'login') process.exit(process.env.FAKE_CODEX_MODE === 'nologin' ? 1 : 0);
let stdin = '';
process.stdin.setEncoding('utf-8');
for await (const c of process.stdin) stdin += c;
appendFileSync(process.env.FAKE_CODEX_LOG, JSON.stringify({ argv, stdin, cwd: process.cwd() }) + '\n');
const out = (o) => console.log(JSON.stringify(o));
const mode = process.env.FAKE_CODEX_MODE;
if (mode === 'oldversion') { console.error('Error: Unknown feature flag: shell_tool'); process.exit(1); }
out({ type: 'thread.started', thread_id: 't-1' });
out({ type: 'item.completed', item: { id: 'i0', type: 'error', message: 'Code Mode is unavailable', severity: 'warning' } });
out({ type: 'turn.started' });
if (mode === 'fail') { out({ type: 'error', message: 'usage limit' }); out({ type: 'turn.failed', error: { message: 'usage limit' } }); process.exit(1); }
if (mode === 'tool') { out({ type: 'item.started', item: { id: 'i1', type: 'mcp_tool_call', tool: 'slack_send_message' } }); setTimeout(() => {}, 60000); }
else if (mode === 'hang') setTimeout(() => {}, 60000);
else {
  out({ type: 'item.completed', item: { id: 'i1', type: 'agent_message', text: '확인해 보겠습니다.', phase: 'commentary' } });
  out({ type: 'item.completed', item: { id: 'i2', type: 'agent_message', text: '# 안내문\n한글 결과', phase: 'final_answer' } });
  out({ type: 'turn.completed', usage: { input_tokens: 100, cached_input_tokens: 60, output_tokens: 20 } });
}
