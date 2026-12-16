/** 2·3단계: 스킬 팩, AI 검수, 초안 비교, Word 내보내기, 예약 작업, 알림, 지난 업무 찾기, 팀 분담 */
import { describe, expect, it } from 'vitest';
import { diffLines } from '../src/core/diff';
import { crc32, markdownToDocx, markdownToDocxXml } from '../src/core/docx';
import type { EngineRequest, EngineResult } from '../src/core/engines/types';
import { parseAiReview } from '../src/core/review';
import { BUILTIN_SKILLS, formatSkillFile, matchSkills, parseSkillFile } from '../src/core/skills';
import { DEFAULT_TRIGGERS, isDue, nextRun, type Trigger } from '../src/core/triggers';
import { makeEngine, makeOrch } from './helpers';

const LONG = '# 결과\n\n충분히 긴 본문입니다. 충분히 긴 본문입니다. 충분히 긴 본문입니다.';

/* ───────── 스킬 ───────── */

describe('교무 스킬', () => {
  const all = BUILTIN_SKILLS.map((s) => ({ ...s, enabled: true }));

  it('낱말이 맞는 스킬을 고르고, 꺼 둔 스킬은 고르지 않는다', () => {
    expect(matchSkills(all, '기타', '체험학습 가정통신문 써줘').map((s) => s.id)).toContain('home-letter');
    const off = all.map((s) => (s.id === 'home-letter' ? { ...s, enabled: false } : s));
    expect(matchSkills(off, '기타', '체험학습 가정통신문 써줘').map((s) => s.id)).not.toContain('home-letter');
    expect(matchSkills(all, '기타', '아무 관련 없는 부탁')).toHaveLength(0);
  });

  it('스킬 파일을 쓰고 다시 읽을 수 있다', () => {
    const raw = formatSkillFile({ name: '학급 문고', description: '학급 문고 안내', types: ['기타'], keywords: ['문고', '독서'], body: '책 대출 규칙을 짧게 안내한다. 반납일을 꼭 적는다.' });
    const s = parseSkillFile('my-lib', raw);
    expect(s?.name).toBe('학급 문고');
    expect(s?.keywords).toEqual(['문고', '독서']);
    expect(parseSkillFile('my-x', '머리말 없음')).toBeNull();
  });

  it('직접 만든 스킬을 저장·삭제하고, 인증정보·연락처는 거부한다', async () => {
    const o = makeOrch();
    await o.orch.init();
    const base = { name: '학급 문고', description: '안내', types: [], keywords: ['문고'], body: '책 대출 규칙을 짧게 안내한다.' };
    const list = await o.orch.saveSkill(base);
    const mine = list.find((s) => s.name === '학급 문고')!;
    expect(mine.id.startsWith('my-')).toBe(true);
    expect(await o.storage.read(`hive/skills/${mine.id}.md`)).toContain('책 대출 규칙');
    await expect(o.orch.saveSkill({ ...base, body: '담당 연락처 010-1234-5678 로 문의 안내' })).rejects.toThrow(/전화번호/);
    await expect(o.orch.saveSkill({ ...base, body: '비밀번호: abcd1234!! 를 입력한다' })).rejects.toThrow(/인증정보/);
    await expect(o.orch.deleteSkill('home-letter')).rejects.toThrow(/기본 스킬/);
    const after = await o.orch.deleteSkill(mine.id);
    expect(after.some((s) => s.id === mine.id)).toBe(false);
  });

  it('맞는 스킬 지침을 작성 프롬프트에 붙인다', async () => {
    const o = makeOrch();
    await o.orch.init();
    await o.orch.submitTask({ text: '현장체험학습 가정통신문을 써줘' });
    await o.orch.whenIdle();
    expect(o.spy.prompts.some((p) => p.includes('## 업무 지침 (스킬)') && p.includes('### 가정통신문'))).toBe(true);
  });
});

/* ───────── AI 검수 ───────── */

describe('AI 검수', () => {
  it('JSON 답을 읽고, revise면 error를 하나 이상 만든다', () => {
    expect(parseAiReview('검수 결과: {"verdict":"revise","issues":[{"text":"날짜가 틀림","severity":"warn"}]}')).toEqual([{ code: 'ai-review', message: '날짜가 틀림', severity: 'error' }]);
    expect(parseAiReview('{"verdict":"pass","issues":[{"text":"표현 다듬기","severity":"error"}]}')![0]!.severity).toBe('warn');
    expect(parseAiReview('JSON 없음')).toBeNull();
  });

  it('실제 엔진에서 AI 검수가 반려하면 다시 쓰고, 통과하면 끝낸다', async () => {
    let reviews = 0;
    const prompts: string[] = [];
    const engine = makeEngine({
      id: 'claude-cli',
      run: async (req: EngineRequest): Promise<EngineResult> => {
        prompts.push(req.prompt);
        if (req.prompt.startsWith('[검수]')) {
          reviews++;
          const text = reviews === 1 ? '{"verdict":"revise","issues":[{"text":"행사 날짜가 요청과 다릅니다","severity":"error"}]}' : '{"verdict":"pass","issues":[]}';
          return { text, usage: { inputTokens: 5, outputTokens: 5 }, files: [] };
        }
        return { text: LONG, usage: { inputTokens: 10, outputTokens: 10 }, files: [] };
      },
    });
    const o = makeOrch({ engine, platform: 'electron', initialSettings: { demoMode: false } });
    await o.orch.init();
    const t = await o.orch.submitTask({ text: '업무를 처리해줘 간단한 질문입니다' });
    await o.orch.whenIdle();
    const done = o.orch.getTask(t.id)!;
    expect(done.status).toBe('done');
    expect(reviews).toBe(2);
    expect(done.steps.find((s) => s.key === 'execute')!.attempts).toBe(2);
    expect(prompts.some((p) => p.includes('행사 날짜가 요청과 다릅니다'))).toBe(true);
  });

  it('AI 검수를 끄면 엔진에 검수를 묻지 않는다', async () => {
    const prompts: string[] = [];
    const engine = makeEngine({
      id: 'claude-cli',
      run: async (req) => {
        prompts.push(req.prompt);
        return { text: LONG, usage: { inputTokens: 1, outputTokens: 1 }, files: [] };
      },
    });
    const o = makeOrch({ engine, platform: 'electron', initialSettings: { demoMode: false, aiReview: false } });
    await o.orch.init();
    await o.orch.submitTask({ text: '업무를 처리해줘 간단한 질문입니다' });
    await o.orch.whenIdle();
    expect(prompts.some((p) => p.startsWith('[검수]'))).toBe(false);
  });
});

/* ───────── 초안 비교·Word ───────── */

describe('초안 비교', () => {
  it('같은 줄·지운 줄·더한 줄을 나눈다', () => {
    const { lines } = diffLines('가\n나\n다', '가\n다\n라');
    expect(lines).toEqual([
      { op: 'same', text: '가' },
      { op: 'del', text: '나' },
      { op: 'same', text: '다' },
      { op: 'add', text: '라' },
    ]);
  });
});

describe('Word(docx) 내보내기', () => {
  it('CRC32가 표준값과 같다', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });

  it('제목·굵게·목록·표를 WordprocessingML로 바꾸고 특수문자를 이스케이프한다', () => {
    const xml = markdownToDocxXml('# 안내\n\n**중요** 내용 <a&b>\n\n- 하나\n1. 둘\n\n| 가 | 나 |\n|---|---|\n| 1 | 2 |');
    expect(xml).toContain('<w:b/>');
    expect(xml).toContain('&lt;a&amp;b&gt;');
    expect(xml).toContain('• 하나');
    expect(xml).toContain('1. 둘');
    expect(xml).toContain('<w:tbl>');
    expect(xml).not.toContain('**');
  });

  it('ZIP 머리와 필수 파트를 담는다', () => {
    const bytes = markdownToDocx('# 제목\n\n본문', '제목');
    expect([...bytes.slice(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04]);
    const text = new TextDecoder().decode(bytes);
    for (const part of ['[Content_Types].xml', '_rels/.rels', 'word/document.xml', 'word/styles.xml']) expect(text).toContain(part);
    // 끝 레코드
    const end = bytes.length - 22;
    expect([...bytes.slice(end, end + 4)]).toEqual([0x50, 0x4b, 0x05, 0x06]);
  });
});

/* ───────── 예약 작업 ───────── */

const at = (y: number, mo: number, d: number, h: number, mi: number) => new Date(y, mo - 1, d, h, mi).getTime();

describe('예약 시각 계산', () => {
  const brief: Trigger = { ...DEFAULT_TRIGGERS[0]!, days: [1, 2, 3, 4, 5] };
  // 2026-12-14는 월요일
  it('예약 시각이 지나면(3시간 이내) 한 번만 돌린다', () => {
    expect(isDue(brief, at(2026, 12, 14, 8, 29))).toBe(false);
    expect(isDue(brief, at(2026, 12, 14, 8, 30))).toBe(true);
    expect(isDue(brief, at(2026, 12, 14, 11, 31))).toBe(false);
    expect(isDue({ ...brief, lastRun: at(2026, 12, 14, 8, 31) }, at(2026, 12, 14, 9, 0))).toBe(false);
    expect(isDue({ ...brief, lastRun: at(2026, 12, 11, 8, 31) }, at(2026, 12, 14, 9, 0))).toBe(true);
    expect(isDue(brief, at(2026, 12, 13, 8, 30))).toBe(false); // 일요일
    expect(isDue({ ...brief, enabled: false }, at(2026, 12, 14, 8, 30))).toBe(false);
  });

  it('다음 실행 시각을 알려 준다', () => {
    expect(nextRun(brief, at(2026, 12, 18, 12, 0))).toBe(at(2026, 12, 21, 8, 30)); // 금 낮 → 다음 월
    expect(nextRun({ ...brief, lastRun: at(2026, 12, 18, 8, 31) }, at(2026, 12, 18, 9, 0))).toBe(at(2026, 12, 21, 8, 30));
    expect(nextRun(brief, at(2026, 12, 18, 7, 0))).toBe(at(2026, 12, 18, 8, 30));
    expect(nextRun({ ...brief, enabled: false }, at(2026, 12, 18, 9, 0))).toBeNull();
  });
});

describe('예약 작업', () => {
  it('브리핑 예약이 돌면 학교 정보와 업무 보드를 정리해 저장하고 알린다', async () => {
    let now = at(2026, 12, 14, 8, 30);
    const o = makeOrch({ clock: { now: () => now }, briefingSource: async () => ['중식: 비빔밥, 미역국'] });
    await o.orch.init();
    await o.orch.tick();
    const snap = await o.orch.getSnapshot();
    expect(snap.briefing?.text).toContain('12월 14일 (월) 브리핑');
    expect(snap.briefing?.text).toContain('중식: 비빔밥');
    expect(o.events.some((e) => e.type === 'notify' && e.title === '아침 브리핑')).toBe(true);
    await o.orch.flush();
    expect(await o.storage.read('logs/briefings/20261214.md')).toContain('브리핑');
    // 같은 날 다시 돌지 않는다
    const n = o.events.filter((e) => e.type === 'briefing').length;
    now += 60_000;
    await o.orch.tick();
    expect(o.events.filter((e) => e.type === 'briefing').length).toBe(n);
  });

  it('예약 업무를 저장하면 예약 시각에 업무를 접수하고, 기본 예약은 지울 수 없다', async () => {
    let now = at(2026, 12, 15, 7, 0);
    const o = makeOrch({ clock: { now: () => now } });
    await o.orch.init();
    const list = await o.orch.saveTrigger({ name: '화요일 정리', kind: 'task', time: '07:30', days: [2], text: '이번 주 할 일을 목록으로 정리해 줘', enabled: true });
    const mine = list.find((t) => t.name === '화요일 정리')!;
    expect(mine.next).toBe(at(2026, 12, 15, 7, 30));
    await expect(o.orch.deleteTrigger('morning-brief')).rejects.toThrow(/기본 예약/);
    await expect(o.orch.saveTrigger({ name: '잘못', kind: 'task', time: '25:00', days: [1], text: '내용', enabled: true })).rejects.toThrow(/시각/);
    await expect(o.orch.saveTrigger({ name: '비번', kind: 'task', time: '07:00', days: [1], text: '비밀번호: abcd1234!! 넣어줘', enabled: true })).rejects.toThrow(/인증정보/);
    now = at(2026, 12, 15, 7, 31);
    await o.orch.tick();
    await o.orch.whenIdle();
    const tasks = (await o.orch.getSnapshot()).tasks;
    expect(tasks.some((t) => t.request.includes('이번 주 할 일'))).toBe(true);
    // 다시 읽어도 남아 있다
    await o.orch.flush();
    const o2 = makeOrch({ storage: o.storage, clock: { now: () => now } });
    await o2.orch.init();
    expect(o2.orch.listTriggers().find((t) => t.id === mine.id)?.lastRun).toBe(now);
  });
});

describe('알림', () => {
  it('업무가 끝나면 한 번 알린다 (이벤트)', async () => {
    const o = makeOrch();
    await o.orch.init();
    await o.orch.submitTask({ text: '업무를 처리해줘 간단한 질문입니다' });
    await o.orch.whenIdle();
    expect(o.events.filter((e) => e.type === 'notify' && e.title === '업무를 마쳤어요')).toHaveLength(1);
  });

  it('외부(텔레그램)로 보내는 글(plain)에는 업무 제목·학생 이름을 넣지 않는다', async () => {
    const o = makeOrch();
    await o.orch.init();
    await o.orch.submitTask({ text: '김민준(10305) 학생 상담 기록을 정리해 줘' });
    await o.orch.whenIdle();
    const n = o.events.filter((e) => e.type === 'notify');
    expect(n.length).toBeGreaterThan(0);
    for (const e of n) if (e.type === 'notify') {
      expect(e.plain).not.toContain('김민준');
      expect(e.plain).not.toContain('상담');
    }
  });
});

/* ───────── 지난 업무 찾기 ───────── */

describe('지난 업무 찾기', () => {
  it('제목과 결과물 본문에서 찾는다', async () => {
    const o = makeOrch();
    await o.orch.init();
    const t = await o.orch.submitTask({ text: '현장체험학습 가정통신문을 써줘' });
    await o.orch.whenIdle();
    const hits = await o.orch.searchMemory('체험학습');
    expect(hits.some((h) => h.taskId === t.id)).toBe(true);
    expect(await o.orch.searchMemory('존재하지않는낱말xyz')).toHaveLength(0);
    expect(await o.orch.searchMemory('가')).toHaveLength(0);
  });
});

/* ───────── 팀 분담 ───────── */

describe('팀 분담', () => {
  it('팀장이 요청을 나눠 동료 업무로 맡기고, 모두 끝나면 합쳐서 끝낸다', async () => {
    const o = makeOrch();
    await o.orch.init();
    const t = await o.orch.submitTask({ text: '1. 체육대회 일정표를 만들어 줘\n2. 체육대회 가정통신문을 써 줘\n3. 학급별 준비물 목록을 정리해 줘', team: true });
    await o.orch.whenIdle();
    for (let i = 0; i < 20 && o.orch.getTask(t.id)!.status !== 'done'; i++) {
      await new Promise((r) => setTimeout(r, 5));
      await o.orch.whenIdle();
    }
    const parent = o.orch.getTask(t.id)!;
    expect(parent.steps[0]!.key).toBe('delegate');
    expect(parent.childIds?.length).toBe(3);
    for (const id of parent.childIds!) {
      const c = o.orch.getTask(id)!;
      expect(c.parentId).toBe(t.id);
      expect(c.status).toBe('done');
      expect(c.steps.some((s) => s.key === 'approval')).toBe(false);
    }
    expect(parent.status).toBe('done');
    expect(o.spy.prompts.some((p) => p.includes('## 팀 분담 결과'))).toBe(true);
  });

  it('나눌 것이 없으면 한 사람이 맡는다', async () => {
    const o = makeOrch();
    await o.orch.init();
    const t = await o.orch.submitTask({ text: '알림장 한 줄 써줘', team: true });
    await o.orch.whenIdle();
    const p = o.orch.getTask(t.id)!;
    expect(p.childIds ?? []).toHaveLength(0);
    expect(p.status).toBe('done');
  });

  it('상위 업무를 취소하면 끝나지 않은 동료 업무도 취소된다', async () => {
    const o = makeOrch();
    await o.orch.init();
    const t = await o.orch.submitTask({ text: '1. 체육대회 일정표를 만들어 줘\n2. 체육대회 가정통신문을 써 줘', team: true });
    // 나누기까지 진행되도록 잠깐 기다린다
    for (let i = 0; i < 50 && !o.orch.getTask(t.id)!.childIds?.length; i++) await new Promise((r) => setTimeout(r, 1));
    await o.orch.cancelTask(t.id);
    await o.orch.whenIdle();
    for (const id of o.orch.getTask(t.id)!.childIds ?? []) expect(['failed', 'done']).toContain(o.orch.getTask(id)!.status);
  });
});

/* ───────── 0·4단계: 판 비교·캘린더 파일 ───────── */

import { compareVersions } from '../src/core/checks';
import { eventsToIcs } from '../src/core/ics';

describe('업데이트 판 비교', () => {
  it('v 접두사·자릿수 차이를 처리한다', () => {
    expect(compareVersions('v0.3.0', '0.2.9')).toBeGreaterThan(0);
    expect(compareVersions('0.2.0', 'v0.2.0')).toBe(0);
    expect(compareVersions('0.2', '0.2.1')).toBeLessThan(0);
    expect(compareVersions('1.0.0-beta', '0.9.9')).toBeGreaterThan(0);
  });
});

describe('학사일정 캘린더 파일(.ics)', () => {
  it('하루 종일 일정으로 만들고 특수문자를 이스케이프한다', () => {
    const ics = eventsToIcs([{ ymd: '20261231', title: '겨울방학식, 종업식; 행사', description: '휴업일' }, { ymd: 'bad', title: 'x' }], '테스트고 학사일정', Date.UTC(2026, 11, 16));
    expect(ics.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
    expect(ics).toContain('DTSTART;VALUE=DATE:20261231');
    expect(ics).toContain('DTEND;VALUE=DATE:20270101');
    expect(ics).toContain(String.raw`SUMMARY:겨울방학식\, 종업식\; 행사`);
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(1);
    for (const line of ics.split('\r\n')) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
  });
});

import { firstSentence } from '../src/core/orchestrator';

describe('업무 제목', () => {
  it('목록 머리를 떼고 첫 문장을 쓴다', () => {
    expect(firstSentence('1. 체육대회 일정표를 만들어 줘\n2. 통신문')).toBe('체육대회 일정표를 만들어 줘');
    expect(firstSentence('- 알림장 써줘. 짧게')).toBe('알림장 써줘');
    expect(firstSentence('평균 3.5점 이상 학생 명단 정리')).toBe('평균 3.5점 이상 학생 명단 정리');
    expect(firstSentence('\n\n')).toBe('새 업무');
  });
});
