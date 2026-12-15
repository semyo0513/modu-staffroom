/**
 * 모의 엔진(데모 모드) — 실제 AI를 호출하지 않는다.
 * 응답은 규칙으로 만든 "형식 시연용" 문서이며, 모든 결과 첫 줄에 모의 응답임을 표시한다.
 * 성적 CSV·시간표 CSV는 실제로 계산하므로 수치는 입력 자료와 일치한다.
 */
import { parseCsv } from '../pii';
import { sleep } from '../util';
import type { Engine, EngineRequest, EngineResult } from './types';

const BANNER = '> ⚠ **데모 모드의 모의 응답**입니다. 실제 AI가 작성한 결과가 아니며 형식 시연용입니다.\n\n';

function firstCsv(prompt: string): string[][] | null {
  const m = /```csv\n([\s\S]*?)```/.exec(prompt);
  if (!m) return null;
  const rows = parseCsv(m[1]!);
  return rows.length >= 2 ? rows : null;
}

function requestText(prompt: string): string {
  const m = /## 업무 요청\n([\s\S]*?)(?:\n## |$)/.exec(prompt);
  return (m?.[1] ?? '').trim();
}

const f1 = (n: number) => (Math.round(n * 10) / 10).toFixed(1);

function evaluationDoc(total: number, attempt: number): string {
  // 1차 시도는 일부러 5점이 모자라게 만들어 검수 에이전트의 반려→재작성 흐름을 시연한다.
  const rest = Math.max(5, total - 80);
  const last = attempt <= 1 ? Math.max(1, rest - 5) : rest;
  const rows: [string, string, string, string, number][] = [
    ['내용의 적절성', '주제에 맞고 핵심이 분명함', '주제와 대체로 맞음', '주제와 관련이 약함', 30],
    ['근거의 타당성', '근거가 구체적이고 타당함', '근거가 있으나 일부 부족함', '근거가 부족함', 30],
    ['전달 방식', '목소리·속도·시선이 안정적임', '대체로 안정적임', '전달이 불안정함', 20],
    ['태도·시간 준수', '시간을 지키고 태도가 성실함', '시간 또는 태도에 아쉬움', '시간·태도 모두 미흡함', last],
  ];
  const sum = rows.reduce((s, r) => s + r[4], 0);
  const table = rows.map((r) => `| ${r[0]} | ${r[1]} | ${r[2]} | ${r[3]} | ${r[4]} |`).join('\n');
  return `# 수행평가 채점 기준표 (초안${attempt > 1 ? ` v${attempt}` : ''})

| 평가 요소 | 상 | 중 | 하 | 배점 |
|---|---|---|---|---|
${table}
| 합계 | | | | ${sum} |

**검산**: ${rows.map((r) => r[4]).join(' + ')} = ${sum}점

## 채점 시 유의사항
- 상·중·하 사이의 점수 간격은 교과 협의회에서 확정하세요. (확인 필요)
- 모든 학생에게 같은 기준을 적용하고, 근거 메모를 남기세요.
- 이 표는 초안이며 최종 확정은 담당 교사가 합니다.
`;
}

function gradesDoc(rows: string[][]): string {
  const header = rows[0]!.map((h) => h.trim());
  const data = rows.slice(1);
  const skip = /(학번|번호|반|학년|이름|성명|연락처|비고)/;
  const numericCols = header
    .map((h, i) => ({ h, i }))
    .filter(({ h, i }) => !skip.test(h) && data.filter((r) => r[i] !== undefined && r[i] !== '' && !Number.isNaN(Number(r[i]))).length >= data.length * 0.7);
  if (numericCols.length === 0) return '# 성적 분석 (초안)\n\n숫자 점수 열을 찾지 못했습니다. 과목 열 이름과 점수 형식을 확인하세요. (확인 필요)\n';

  const stat = (vals: number[]) => {
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    const sd = Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length);
    return { mean, sd, max: Math.max(...vals), min: Math.min(...vals) };
  };
  const summary = numericCols
    .map(({ h, i }) => {
      const vals = data.map((r) => Number(r[i])).filter((n) => !Number.isNaN(n));
      const s = stat(vals);
      return `| ${h} | ${vals.length} | ${f1(s.mean)} | ${s.max} | ${s.min} | ${f1(s.sd)} |`;
    })
    .join('\n');

  const nameCol = header.findIndex((h) => /(이름|성명)/.test(h));
  const idCol = header.findIndex((h) => /학번/.test(h));
  const label = (r: string[]) => (nameCol >= 0 ? r[nameCol] : idCol >= 0 ? r[idCol] : r[0]) ?? '?';
  const ranked = data
    .map((r) => {
      const vals = numericCols.map(({ i }) => Number(r[i])).filter((n) => !Number.isNaN(n));
      const sum = vals.reduce((a, b) => a + b, 0);
      return { who: label(r), sum, avg: vals.length ? sum / vals.length : 0 };
    })
    .sort((a, b) => b.sum - a.sum)
    .slice(0, 5)
    .map((x, k) => `| ${k + 1} | ${x.who} | ${x.sum} | ${f1(x.avg)} |`)
    .join('\n');

  return `# 성적 분석 (초안)

## 1. 과목별 요약 (응시 ${data.length}명)

| 과목 | 응시 | 평균 | 최고 | 최저 | 표준편차 |
|---|---|---|---|---|---|
${summary}

## 2. 총점 상위 5명

| 순위 | 학생 | 총점 | 평균 |
|---|---|---|---|
${ranked}

## 3. 해석 시 주의
- 표본이 작으면 평균·표준편차의 의미가 제한적입니다.
- 학생 표시는 비식별 토큰이며, 최종본에서만 실명으로 복원됩니다.
- 성취평가제 기준(원점수·성취도) 반영 여부는 **확인 필요**입니다.
`;
}

function officialDoc(request: string): string {
  const title = request.split('\n')[0]!.replace(/[.。!?]+$/, '').slice(0, 40) || '안내';
  return `# 공문 초안

| 항목 | 내용 |
|---|---|
| 수신 | 교직원 (내부결재) |
| 제목 | ${title} |

1. 관련: 학교 교육계획에 따른 안내입니다.
2. 위 제목과 관련하여 아래와 같이 안내하오니 업무에 참고하시기 바랍니다.
3. 일시·장소·대상 등 세부 사항은 요청문에 명시되지 않아 **확인 필요**합니다.

붙임: 안내문 1부. 끝.
`;
}

function scheduleDoc(rows: string[][] | null): string {
  if (!rows) {
    return '# 일정·시간표 정리 (초안)\n\n시간표 파일(CSV: 교사, 요일, 교시)이 첨부되지 않아 공강을 계산하지 못했습니다. 파일을 첨부해 다시 요청하세요. (확인 필요)\n';
  }
  const header = rows[0]!.map((h) => h.trim());
  const ti = header.findIndex((h) => /교사/.test(h));
  const di = header.findIndex((h) => /요일/.test(h));
  const pi = header.findIndex((h) => /교시/.test(h));
  if (ti < 0 || di < 0 || pi < 0) return '# 일정·시간표 정리 (초안)\n\n열 이름(교사, 요일, 교시)을 찾지 못했습니다. (확인 필요)\n';
  const days = ['월', '화', '수', '목', '금'];
  const teachers = new Set(rows.slice(1).map((r) => r[ti]!));
  const busy = new Set(rows.slice(1).map((r) => `${r[di]}${r[pi]}`));
  const free: { d: string; p: number }[] = [];
  for (const d of days) for (let p = 1; p <= 7; p++) if (!busy.has(`${d}${p}`)) free.push({ d, p });
  const pairs = free.filter((x) => free.some((y) => y.d === x.d && y.p === x.p + 1));
  const list = free.map((x) => `| ${x.d} | ${x.p}교시 |`).join('\n');
  return `# 공동 공강 추천 (초안)

대상 교사 ${teachers.size}명의 수업이 모두 없는 시간입니다.

| 요일 | 교시 |
|---|---|
${list || '| (없음) | |'}

**연속 2교시 가능**: ${pairs.length ? pairs.map((x) => `${x.d}요일 ${x.p}~${x.p + 1}교시`).join(', ') : '없음'}

> 시간표 외 일정(행사·회의)과의 충돌은 확인되지 않았습니다. (확인 필요)
`;
}

function genericDoc(type: string, request: string): string {
  return `# ${type} 업무 초안

## 요청 요약
${request.slice(0, 300)}

## 진행 제안
1. 필요한 자료와 기준을 확인합니다. (확인 필요)
2. 초안을 작성하고 검수를 거칩니다.
3. 교사가 최종 확인 후 확정합니다.
`;
}

export interface MockOptions {
  /** 단계별 지연(ms). 테스트에서는 0 */
  stepDelayMs?: number;
}

export class MockEngine implements Engine {
  readonly id = 'mock' as const;
  readonly label = '모의 엔진 (데모)';
  private delay: number;

  constructor(opts: MockOptions = {}) {
    this.delay = opts.stepDelayMs ?? 700;
  }

  isExternal(): boolean {
    return false;
  }
  async available(): Promise<{ ok: boolean }> {
    return { ok: true };
  }

  private async tick(req: EngineRequest): Promise<void> {
    if (req.signal?.aborted) throw new Error('취소되었습니다.');
    if (this.delay > 0) await sleep(this.delay);
    if (req.signal?.aborted) throw new Error('취소되었습니다.');
  }

  async run(req: EngineRequest): Promise<EngineResult> {
    const p = req.prompt;
    const emit = req.onEvent;

    // 자리 대화
    if (p.includes('[대화]')) {
      emit?.({ type: 'status', label: '답변을 생각하는 중' });
      await this.tick(req);
      const said = (p.split('[대화]')[1] ?? '').trim().slice(0, 60);
      const text = `저는 ${req.agent.role} 담당 ${req.agent.name}입니다. 지금은 **데모 모드**라 실제 AI와 연결되어 있지 않아요.\n\n설정에서 데모 모드를 끄고 엔진(Claude Code, Gemini, Ollama)을 연결하면 "${said}"에 대해 실제로 답해 드릴 수 있습니다.\n\n제가 맡는 일: ${req.agent.skills.join(', ')}.`;
      return { text, usage: { inputTokens: Math.ceil(p.length / 3), outputTokens: Math.ceil(text.length / 3) }, files: [] };
    }

    const type = /\[업무유형\]\s*(\S+)/.exec(p)?.[1] ?? '기타';
    const attempt = Number(/\[시도\]\s*(\d+)/.exec(p)?.[1] ?? '1');
    const total = Number(/\[만점\]\s*(\d+)/.exec(p)?.[1] ?? '100');
    const revising = p.includes('[검수 반려 사유]');
    const csv = firstCsv(p);

    emit?.({ type: 'status', label: revising ? '검수 의견을 반영하는 중' : '요청을 분석하는 중' });
    await this.tick(req);
    emit?.({ type: 'tool', name: 'Read', detail: csv ? '첨부 자료 읽기' : '요청·메모리 읽기' });
    await this.tick(req);
    emit?.({ type: 'tool', name: 'Write', detail: '문서 작성' });
    await this.tick(req);

    let body: string;
    switch (type) {
      case '평가':
        body = evaluationDoc(Number.isFinite(total) ? total : 100, attempt);
        break;
      case '성적':
        body = csv ? gradesDoc(csv) : '# 성적 분석 (초안)\n\n성적 CSV가 첨부되지 않았습니다. 파일을 첨부해 다시 요청하세요. (확인 필요)\n';
        break;
      case '공문':
        body = officialDoc(requestText(p));
        break;
      case '일정':
        body = scheduleDoc(csv);
        break;
      default:
        body = genericDoc(type, requestText(p));
    }
    const text = BANNER + body;

    // 스트리밍 느낌을 주기 위해 3조각으로 전달
    const third = Math.ceil(text.length / 3);
    for (let i = 0; i < 3; i++) {
      emit?.({ type: 'text', delta: text.slice(i * third, (i + 1) * third) });
      if (i < 2) await this.tick(req);
    }
    const usage = { inputTokens: Math.ceil(p.length / 3), outputTokens: Math.ceil(text.length / 3) };
    emit?.({ type: 'tokens', input: usage.inputTokens, output: usage.outputTokens });
    return { text, usage, files: [] };
  }
}
