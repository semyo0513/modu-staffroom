/**
 * 업무 분류·계획 — 규칙 기반.
 * 보안 원칙: 외부 쓰기(발송·상신·나이스 입력·캘린더 등록) 단계는 "교사가 직접 쓴 요청문"에서만 만든다.
 * LLM 출력이나 첨부 문서 속 문구가 승인 단계를 만들거나 없앨 수 없다(프롬프트 인젝션 방어).
 */
import type {
  AgentProfile,
  AttachmentKind,
  ExternalAction,
  ExternalKind,
  RoleKey,
  Sensitivity,
  StepKey,
  TaskType,
} from './types';
import { csvHasPersonalColumns, hasPersonalInfo } from './pii';

export interface AttachmentHint {
  name: string;
  kind: AttachmentKind;
  /** 첨부 내용. 뒤쪽에 나오는 이름도 찾아야 하므로 자르지 않고 넘긴다 */
  head: string;
}

export interface Classification {
  type: TaskType;
  sensitivity: Sensitivity;
  external: ExternalAction | null;
  expectedTotal: number | null;
  reasons: string[];
}

const PRIORITY: TaskType[] = ['생기부', '성적', '평가', '공문', '일정', '문서변환', '수업설계', '개발', '기타'];

const KEYWORDS: Partial<Record<TaskType, string[]>> = {
  생기부: ['세특', '세부능력', '행동발달', '행발', '창체', '생활기록부', '생기부', '과세특', '특기사항'],
  성적: ['성적', '점수 분석', '통계', '평균', '석차', '반별', '득점', '성취도'],
  평가: ['수행평가', '채점', '평가 기준', '평가기준', '루브릭', '출제', '문항', '이원목적', '출제표', '시험 문제'],
  공문: ['공문', '기안', '계획서', '공모', '신청서', '가정통신문', '안내문', '보고서', '협조 요청'],
  일정: ['일정', '시간표', '캘린더', '공강', '보강', '협의회', '회의 시간'],
  문서변환: ['hwp', 'hwpx', '한글 파일', '변환', 'pdf로', 'docx'],
  수업설계: ['수업', '지도안', '활동지', '교안', '차시'],
  개발: ['웹앱', '코드', '프로그램', '앱스스크립트', 'gas', '깃허브'],
};

const OWNER_BY_TYPE: Record<TaskType, RoleKey> = {
  공문: 'admin',
  문서변환: 'admin',
  평가: 'teach',
  수업설계: 'teach',
  성적: 'grade',
  생기부: 'grade',
  일정: 'schedule',
  개발: 'lead',
  기타: 'lead',
};

const STEP_TITLE: Record<TaskType, string> = {
  공문: '공문 초안 작성',
  평가: '채점 기준·평가 자료 작성',
  수업설계: '수업 자료 작성',
  성적: '성적 분석',
  생기부: '생활기록부 문구 초안',
  일정: '일정·시간표 정리',
  문서변환: '문서 변환 준비',
  개발: '개발 계획 정리',
  기타: '업무 처리',
};

/** 인증정보로 보이는 문자열 (비밀번호·API 키·토큰·개인키) */
const SECRET_PATTERNS: RegExp[] = [
  /(비밀번호|패스워드|password|passwd|pwd|api[_\s-]?key|secret|token|토큰|인증서\s*비번)\s*[:=：]\s*\S{4,}/i,
  /\bsk-[A-Za-z0-9_-]{16,}/,
  /\bAIza[0-9A-Za-z_-]{20,}/,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
];

export function containsSecret(text: string): boolean {
  return SECRET_PATTERNS.some((re) => re.test(text));
}

const PII_WORDS = ['명렬', '상담 기록', '상담기록', '학부모 상담', '학생 이름', '학번'];
/** 개인정보 열 규칙(csvHasPersonalColumns)보다 넓게 본다 — 가릴 열을 못 찾아도 학생 정보 업무로는 다룬다 */
const PII_HEADER = /(이름|성명|학번|연락처|주민)/;
/** 이름을 적는 칸이 있는 글 (성씨 목록에 없는 이름도 놓치지 않도록 이름 규칙과 별도로 본다) */
const NAME_LABEL = /(?:이름|성명)\s*[:：]\s*[가-힣]{2,4}/;
const looksPersonal = (text: string): boolean => NAME_LABEL.test(text) || hasPersonalInfo(text);

const EXTERNAL_RULES: { kind: ExternalKind; label: string; re: RegExp }[] = [
  { kind: 'neis_input', label: '나이스 입력', re: /나이스.{0,12}(입력|등록|저장|반영)|(입력|등록|저장|반영).{0,8}나이스/ },
  { kind: 'submit_approval', label: '결재 상신', re: /상신|결재\s*(요청|올)|기안\s*(올|상신)/ },
  { kind: 'calendar_event', label: '캘린더 등록', re: /캘린더.{0,10}(등록|추가|넣)|일정.{0,6}(등록|추가).{0,6}(해|하)/ },
  { kind: 'send_note', label: '쪽지 발송', re: /쪽지.{0,8}(발송|보내|전송)/ },
  { kind: 'send_official_doc', label: '공문 발송', re: /(발송|보내|전송|배포)\s*(해|하|줘|$)|(교직원|학부모|학생).{0,10}(발송|보내|전송)/ },
];

export function classify(text: string, attachments: AttachmentHint[] = []): Classification {
  const reasons: string[] = [];
  const lower = text.toLowerCase();

  // 1) 유형
  let best: TaskType = '기타';
  let bestScore = 0;
  for (const type of PRIORITY) {
    const words = KEYWORDS[type];
    if (!words) continue;
    const score = words.filter((w) => lower.includes(w.toLowerCase())).length;
    if (score > bestScore) {
      best = type;
      bestScore = score;
    }
  }
  if (bestScore > 0) reasons.push(`유형 '${best}' (키워드 ${bestScore}개)`);

  // 2) 민감도
  let sensitivity: Sensitivity = best === '공문' || best === '일정' || best === '문서변환' ? 1 : 0;
  if (containsSecret(text)) {
    sensitivity = 3;
    reasons.push('인증정보로 보이는 문자열 감지');
  } else {
    const attPii = attachments.some((a) => (a.kind === 'csv' && (PII_HEADER.test(a.head.split('\n')[0] ?? '') || csvHasPersonalColumns(a.head))) || looksPersonal(a.head));
    const textPii = looksPersonal(text) || PII_WORDS.some((w) => text.includes(w));
    if (best === '성적' || best === '생기부' || attPii || textPii) {
      sensitivity = 2;
      reasons.push('학생 개인정보 가능성 → 비식별 처리');
    }
  }

  // 3) 외부 쓰기 (교사가 쓴 요청문에서만 판정)
  let external: ExternalAction | null = null;
  for (const rule of EXTERNAL_RULES) {
    if (rule.re.test(text)) {
      external = { kind: rule.kind, label: rule.label };
      reasons.push(`외부 작업 '${rule.label}' → 승인 단계 추가`);
      break;
    }
  }

  // 4) 만점
  let expectedTotal: number | null = null;
  if (best === '평가') {
    const m = text.match(/(?:만점|총점|합계)\s*[:：]?\s*(\d{2,3})|(\d{2,3})\s*점\s*만점/);
    const n = m ? Number(m[1] ?? m[2]) : NaN;
    expectedTotal = Number.isFinite(n) && n >= 10 && n <= 1000 ? n : 100;
  }

  return { type: best, sensitivity, external, expectedTotal, reasons };
}

export interface PlanStep {
  key: StepKey;
  title: string;
  agentId: string;
}

/** 업무 종류의 기본 담당 */
export function ownerFor(type: TaskType, agents: AgentProfile[]): AgentProfile | undefined {
  return agents.find((a) => a.roleKey === OWNER_BY_TYPE[type]) ?? agents.find((a) => a.roleKey === 'lead') ?? agents[0];
}

/** 분류 결과로 단계 계획을 만든다: 작성 → 검수 → (외부 작업이 있으면) 승인 */
export function buildPlan(cls: Classification, agents: AgentProfile[], ownerId?: string): PlanStep[] {
  const lead = agents.find((a) => a.roleKey === 'lead') ?? agents[0]!;
  const byRole = (rk: RoleKey) => agents.find((a) => a.roleKey === rk) ?? lead;
  const owner = (ownerId ? agents.find((a) => a.id === ownerId) : undefined) ?? byRole(OWNER_BY_TYPE[cls.type]);
  const reviewer = byRole('review');
  const steps: PlanStep[] = [
    { key: 'execute', title: STEP_TITLE[cls.type], agentId: owner.id },
    { key: 'review', title: '결과 검수 (사실·수치·개인정보)', agentId: reviewer.id },
  ];
  if (cls.external) steps.push({ key: 'approval', title: `${cls.external.label} 승인 요청`, agentId: owner.id });
  return steps;
}
