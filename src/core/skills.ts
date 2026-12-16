/**
 * 교무 스킬 — 업무 종류·낱말에 맞춰 작성 에이전트에게 붙여 주는 "일하는 방법" 지침.
 *
 * - 기본 스킬 5종은 앱에 들어 있고 끄고 켤 수 있다.
 * - 교사가 만든 스킬은 작업 폴더 `hive/skills/<id>.md`에 저장한다(머리말 + 본문).
 * - 모든 엔진(Claude Code·Gemini·Ollama·모의)에 같은 방식으로 프롬프트에 붙는다.
 * - 스킬 본문은 AI에게 그대로 전달되므로 개인정보처럼 보이는 내용은 저장을 거부한다(호출하는 쪽에서 검사).
 */
import { z } from 'zod';
import { TaskTypeSchema, type TaskType } from './types';

export interface Skill {
  id: string;
  name: string;
  description: string;
  /** 이 업무 종류면 붙인다 */
  types: TaskType[];
  /** 요청문에 이 낱말이 있으면 붙인다 */
  keywords: string[];
  body: string;
  builtin: boolean;
  enabled: boolean;
}

export const SkillInputSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9-]{2,32}$/, '스킬 id는 영문 소문자·숫자·하이픈 2~32자예요.').optional(),
    name: z.string().trim().min(1, '이름을 입력해 주세요.').max(30, '이름은 30자 이하로 입력해 주세요.'),
    description: z.string().trim().max(120, '설명은 120자 이하로 입력해 주세요.'),
    types: z.array(TaskTypeSchema).max(9),
    keywords: z.array(z.string().trim().min(1).max(20)).max(12, '낱말은 12개까지예요.'),
    body: z.string().trim().min(10, '지침을 10자 이상 적어 주세요.').max(6000, '지침은 6000자 이하로 적어 주세요.'),
  })
  .strict();
export type SkillInput = z.infer<typeof SkillInputSchema>;

/** 한 업무에 붙이는 스킬 수 (프롬프트가 너무 길어지지 않게) */
export const MAX_SKILLS_PER_TASK = 2;

export const BUILTIN_SKILLS: Omit<Skill, 'enabled'>[] = [
  {
    id: 'home-letter',
    name: '가정통신문',
    description: '학부모에게 보내는 안내문의 구성·말투·필수 항목',
    types: [],
    keywords: ['가정통신문', '학부모', '안내문', '알림장', '통신문'],
    builtin: true,
    body: `가정통신문은 다음 순서로 쓴다.
1. 제목: "○○ 안내" 형식, 20자 이내.
2. 인사말: 계절·학교 소식 한두 문장. 과장하지 않는다.
3. 본문: 무엇을·언제·어디서·누가·준비물·비용을 표나 번호 목록으로 정리한다.
4. 협조 요청: 학부모가 해야 할 일과 기한을 굵게 표시한다.
5. 회신이 필요하면 마지막에 "✂ 자르는 선" 아래 회신서(학년·반·번호·학생 이름·보호자 서명 칸)를 넣는다.
6. 끝맺음: "○○학교장" 직인 자리를 표시한다.
- 높임말(하십시오체)을 쓰고, 교육 용어는 학부모가 알기 쉬운 말로 풀어 쓴다.
- 날짜는 "2026. 3. 5.(목)" 형식으로 쓴다.
- 정해지지 않은 날짜·장소·비용은 지어내지 말고 "확인 필요"로 둔다.`,
  },
  {
    id: 'official-draft',
    name: '기안문(공문)',
    description: '행정업무 운영 규정에 맞춘 기안문 형식',
    types: ['공문'],
    keywords: ['기안', '공문', '결재', '시행'],
    builtin: true,
    body: `기안문은 「행정 효율과 협업 촉진에 관한 규정」의 문서 작성 방법을 따른다.
- 머리: 수신(내부결재 또는 수신기관), (경유), 제목.
- 본문 첫 항목은 "1. 관련: ..."으로 근거 문서를 쓴다(모르면 "확인 필요").
- 항목 기호 순서: 1. → 가. → 1) → 가) → (1) → (가). 하위 항목은 2타씩 들여 쓴다.
- 날짜는 "2026. 3. 5."처럼 마침표로 구분하고, 시각은 "14:00"으로 쓴다.
- 금액은 "금123,000원(금일십이만삼천원)"처럼 숫자와 한글을 함께 쓴다.
- 붙임이 있으면 "붙임  1. 계획서 1부.  끝."처럼 쓰고, 본문이 끝나면 두 칸 띄우고 "끝."을 붙인다.
- 개조식으로 쓰고, 한 문장에 한 내용만 담는다.`,
  },
  {
    id: 'record-sentences',
    name: '생활기록부 문장',
    description: '교과세특·행동특성 문장 작성 원칙과 금지 표현',
    types: ['생기부'],
    keywords: ['세특', '생기부', '생활기록부', '행동특성', '종합의견', '누가기록'],
    builtin: true,
    body: `학교생활기록부 문장은 다음을 지킨다.
- 관찰한 사실(활동·과정·변화)을 근거로 쓰고, 근거 없는 칭찬이나 단정을 쓰지 않는다.
- 문장 끝은 "~함", "~임", "~보임"처럼 명사형으로 끝낸다.
- 금지: 사교육·어학 시험 점수·교외 수상·부모의 직업이나 지위·특정 대학 이름·논문 투고·해외 활동을 쓰지 않는다.
- 학생 이름 대신 [학생001] 같은 표지를 그대로 둔다.
- 교과세특은 성취기준과 연결된 활동을 중심으로 쓰고, 한 학생당 글자 수 제한(보통 500자, 한글 1자=3바이트 기준 1500바이트)을 넘지 않게 하며 글자 수를 함께 적는다.
- 같은 문장을 여러 학생에게 반복하지 않는다.`,
  },
  {
    id: 'rubric',
    name: '수행평가 채점 기준표',
    description: '평가 요소·수준·배점·검산을 갖춘 채점 기준표',
    types: ['평가'],
    keywords: ['수행평가', '채점', '루브릭', '평가 기준'],
    builtin: true,
    body: `채점 기준표는 표로 쓴다.
- 열: 평가 요소 | 상 | 중 | 하 | 배점. 수준 설명은 관찰 가능한 행동으로 쓴다.
- 마지막 줄은 합계이며, 표 아래에 "검산: a + b + c = 합계" 줄을 넣어 배점 합이 만점과 같은지 보인다.
- 성취기준 코드를 알면 평가 요소 옆에 적고, 모르면 "확인 필요".
- 표 아래에 채점 시 유의사항(동점 처리, 미제출, 부정행위 처리)을 3줄 이내로 덧붙인다.`,
  },
  {
    id: 'counseling-note',
    name: '상담 기록 정리',
    description: '학생·학부모 상담 내용을 사실 중심으로 정리',
    types: [],
    keywords: ['상담', '면담', '상담 기록', '학부모 상담'],
    builtin: true,
    body: `상담 기록은 다음 항목으로 정리한다.
1. 일시·방법(대면/전화)·참석자(표지 그대로).
2. 상담 계기.
3. 주요 내용: 사실과 진술을 구분해 "학생 진술:", "보호자 진술:", "교사 관찰:"로 나눈다.
4. 합의·조치 사항과 담당·기한.
5. 다음 상담 계획.
- 평가하거나 낙인찍는 표현을 쓰지 않는다. 진단명은 전문가 확인 없이 쓰지 않는다.`,
  },
];

const FRONT_RE = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/;

/** 교사 스킬 파일(머리말 + 본문)을 읽는다. 형식이 틀리면 null */
export function parseSkillFile(id: string, raw: string): Omit<Skill, 'enabled'> | null {
  const m = FRONT_RE.exec(raw.replace(/\r\n/g, '\n'));
  if (!m) return null;
  const meta: Record<string, string> = {};
  for (const line of m[1]!.split('\n')) {
    const i = line.indexOf(':');
    if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  const list = (v: string | undefined) => (v ? v.split(',').map((s) => s.trim()).filter(Boolean) : []);
  const r = SkillInputSchema.safeParse({
    id,
    name: meta.name ?? '',
    description: meta.description ?? '',
    types: list(meta.types),
    keywords: list(meta.keywords),
    body: m[2] ?? '',
  });
  if (!r.success) return null;
  return { ...r.data, id, builtin: false };
}

export function formatSkillFile(s: SkillInput): string {
  const one = (v: string) => v.replace(/[\r\n]+/g, ' ');
  return `---\nname: ${one(s.name)}\ndescription: ${one(s.description)}\ntypes: ${s.types.join(', ')}\nkeywords: ${s.keywords.map(one).join(', ')}\n---\n${s.body.trim()}\n`;
}

/** 업무에 맞는 스킬을 고른다 (종류 일치 우선, 그다음 낱말 일치 수) */
export function matchSkills(skills: Skill[], type: TaskType, request: string, max = MAX_SKILLS_PER_TASK): Skill[] {
  const text = request.toLowerCase();
  return skills
    .filter((s) => s.enabled)
    .map((s) => {
      const typeHit = s.types.includes(type) ? 10 : 0;
      const words = s.keywords.filter((k) => text.includes(k.toLowerCase())).length;
      return { s, score: typeHit + words };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, max)
    .map((x) => x.s);
}

export function skillsPrompt(skills: Skill[]): string {
  return skills.map((s) => `### ${s.name}\n${s.body}`).join('\n\n');
}
