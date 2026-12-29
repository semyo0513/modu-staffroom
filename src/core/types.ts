/**
 * 모두의 교무실 — 공용 데이터 스키마 (zod)
 * 파일에서 읽은 값, IPC로 들어온 값은 모두 이 스키마로 검증한 뒤 사용한다.
 */
import { DEFAULT_GEMINI_MODEL } from './gemini-model';
import { z } from 'zod';
import type { Department } from './departments';

/* ───────── 권한·민감도·엔진 ───────── */

/** L0 읽기 / L1 작업 폴더 쓰기 / L2 외부 읽기 / L3 외부 쓰기(항상 승인) */
export const PermissionLevelSchema = z.enum(['L0', 'L1', 'L2', 'L3']);
export type PermissionLevel = z.infer<typeof PermissionLevelSchema>;

/** 0 공개 / 1 내부 / 2 학생 개인정보 / 3 인증정보 */
export const SensitivitySchema = z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]);
export type Sensitivity = z.infer<typeof SensitivitySchema>;

export const EngineIdSchema = z.enum(['mock', 'claude-cli', 'codex', 'gemini', 'ollama']);
export type EngineId = z.infer<typeof EngineIdSchema>;

/* ───────── 에이전트 ───────── */

export const RoleKeySchema = z.enum(['lead', 'admin', 'teach', 'grade', 'schedule', 'review', 'custom']);
export type RoleKey = z.infer<typeof RoleKeySchema>;

const ColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/);

export const AvatarSchema = z.object({
  skin: ColorSchema,
  hair: ColorSchema,
  hairStyle: z.enum(['short', 'bun', 'long', 'curly', 'cap']),
  top: ColorSchema,
  glasses: z.boolean(),
});
export type Avatar = z.infer<typeof AvatarSchema>;

export const BudgetSchema = z.object({
  maxTokens: z.number().int().min(1000).max(5_000_000),
  maxMinutes: z.number().min(1).max(240),
});

/** 이름은 @멘션으로 부를 수 있도록 공백 없이 한글·영문·숫자만 허용한다 */
export const AgentNameSchema = z
  .string()
  .trim()
  .min(1, '이름을 입력해 주세요.')
  .max(12, '이름은 12자 이하로 입력해 주세요.')
  .regex(/^[가-힣A-Za-z0-9_-]+$/, '이름은 공백 없이 한글·영문·숫자로 써 주세요.');
export const AgentRoleSchema = z.string().trim().min(1, '한 줄 역할을 입력해 주세요.').max(20, '역할은 20자 이하로 입력해 주세요.');
export const AgentPromptSchema = z.string().trim().min(10, '역할 지침을 10자 이상 적어 주세요.').max(2000, '역할 지침은 2000자 이하로 적어 주세요.');
export const AgentSkillsSchema = z.array(z.string().trim().min(1).max(20)).max(8, '담당 영역은 8개까지 넣을 수 있어요.');

const DeptIdSchema = z.string().regex(/^[a-z0-9-]{2,24}$/);

export const AgentProfileSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{2,24}$/),
  name: AgentNameSchema,
  role: AgentRoleSchema,
  roleKey: RoleKeySchema,
  /** null = 설정의 기본 엔진을 따른다 */
  engine: EngineIdSchema.nullable(),
  model: z.string().max(80).optional(),
  avatar: AvatarSchema,
  permissions: z.array(PermissionLevelSchema).min(1),
  skills: AgentSkillsSchema,
  budget: BudgetSchema,
  /** 교사가 고칠 수 있는 역할 지침. 안전 규칙은 실행할 때 항상 뒤에 덧붙는다. */
  systemPrompt: AgentPromptSchema,
  /** 소속 부서 (없으면 기본 소속 — departmentOf) */
  deptId: DeptIdSchema.optional(),
  /** 삭제된 에이전트 (지난 업무 기록을 위해 남겨 둔다) */
  archived: z.boolean().optional(),
});
export type AgentProfile = z.infer<typeof AgentProfileSchema>;

/** 화면에서 바꿀 수 있는 항목만 허용한다 (권한·예산은 UI에서 변경 불가) */
export const AgentPatchSchema = z
  .object({
    name: AgentNameSchema,
    role: AgentRoleSchema,
    skills: AgentSkillsSchema,
    systemPrompt: AgentPromptSchema,
    avatar: AvatarSchema,
    engine: EngineIdSchema.nullable(),
    model: z.string().max(80),
    deptId: DeptIdSchema,
  })
  .partial()
  .strict();
export type AgentPatch = z.infer<typeof AgentPatchSchema>;

/** 새 에이전트 만들기 입력 (권한·예산은 항상 기본값 — 화면에서 정할 수 없다) */
export const NewAgentInputSchema = z
  .object({
    name: AgentNameSchema,
    role: AgentRoleSchema,
    skills: AgentSkillsSchema.default([]),
    systemPrompt: AgentPromptSchema,
    avatar: AvatarSchema,
    engine: EngineIdSchema.nullable().default(null),
    deptId: DeptIdSchema.optional(),
  })
  .strict();
export type NewAgentInput = z.input<typeof NewAgentInputSchema>;

export const MAX_ACTIVE_AGENTS = 12;

export const AgentStatusSchema = z.enum(['idle', 'working', 'blocked', 'awaiting_approval', 'done']);
export type AgentStatus = z.infer<typeof AgentStatusSchema>;

export interface AgentRuntime {
  status: AgentStatus;
  taskId?: string;
  stepId?: string;
  speech?: string;
  since: number;
}

/* ───────── 업무(Task) ───────── */

export const TaskTypeSchema = z.enum(['공문', '수업설계', '평가', '성적', '생기부', '일정', '문서변환', '개발', '기타']);
export type TaskType = z.infer<typeof TaskTypeSchema>;

export const StepStatusSchema = z.enum(['todo', 'doing', 'blocked', 'review', 'awaiting_approval', 'done', 'failed']);
export type StepStatus = z.infer<typeof StepStatusSchema>;

export const StepKeySchema = z.enum(['delegate', 'execute', 'review', 'approval']);
export type StepKey = z.infer<typeof StepKeySchema>;

export const ExternalKindSchema = z.enum(['send_official_doc', 'submit_approval', 'neis_input', 'calendar_event', 'send_note']);
export type ExternalKind = z.infer<typeof ExternalKindSchema>;

export const ExternalActionSchema = z.object({ kind: ExternalKindSchema, label: z.string().max(60) });
export type ExternalAction = z.infer<typeof ExternalActionSchema>;

export const TaskStepSchema = z.object({
  id: z.string(),
  key: StepKeySchema,
  title: z.string().max(80),
  agentId: z.string(),
  status: StepStatusSchema,
  attempts: z.number().int().min(0),
  note: z.string().max(4000).optional(),
  outputPaths: z.array(z.string()),
  approvalId: z.string().optional(),
  startedAt: z.number().optional(),
  endedAt: z.number().optional(),
  /** 다음 작성 때 반영할 교사의 추가 지시 (비식별 상태) */
  instruction: z.string().max(4000).optional(),
  /** 교사 지시로 다시 작성한 횟수 (검수 반려 횟수와 따로 센다) */
  steers: z.number().int().min(0).optional(),
  /** 이어서 대화할 엔진 세션 (Claude Code) */
  sessionId: z.string().max(80).optional(),
});
export type TaskStep = z.infer<typeof TaskStepSchema>;

export const AttachmentKindSchema = z.enum(['csv', 'text', 'md']);
export type AttachmentKind = z.infer<typeof AttachmentKindSchema>;

export const TaskAttachmentSchema = z.object({
  name: z.string(),
  kind: AttachmentKindSchema,
  chars: z.number(),
  /** 비식별 처리가 적용된 첨부인지 */
  pii: z.boolean(),
});

export const TaskOutputSchema = z.object({
  path: z.string(),
  label: z.string(),
  stepId: z.string(),
  /** 실명이 복원되어 있는 파일이면 true (로컬에만 보관) */
  containsPii: z.boolean(),
  final: z.boolean(),
});
export type TaskOutput = z.infer<typeof TaskOutputSchema>;

export const TaskSchema = z.object({
  id: z.string(),
  title: z.string(),
  /** 에이전트에 전달되는 요청문 (민감도 2이면 비식별 토큰 상태로 저장) */
  request: z.string(),
  type: TaskTypeSchema,
  sensitivity: SensitivitySchema,
  status: StepStatusSchema,
  steps: z.array(TaskStepSchema),
  attachments: z.array(TaskAttachmentSchema),
  outputs: z.array(TaskOutputSchema),
  externalAction: ExternalActionSchema.nullable(),
  expectedTotal: z.number().nullable(),
  createdAt: z.number(),
  updatedAt: z.number(),
  summary: z.string().optional(),
  /** 이 업무에서 앱이 집계한 토큰 (모의 엔진이면 추정값) */
  usage: z.object({ input: z.number(), output: z.number(), estimated: z.boolean() }).optional(),
  /** 지금 단계가 끝나면 멈춘다 */
  hold: z.boolean().optional(),
  /** 교사가 멈춰 둔 상태 (이어서 진행하면 풀린다) */
  paused: z.boolean().optional(),
  /** 작성 중에 받은 교사 지시 — 이번 작성이 끝나면 반영한다 (비식별 상태) */
  pendingNotes: z.array(z.string().max(1000)).max(10).optional(),
  /** 팀 분담: 이 업무를 나눠 맡은 동료 업무들 / 이 업무를 맡긴 상위 업무 */
  childIds: z.array(z.string()).max(4).optional(),
  parentId: z.string().optional(),
  /** 대기줄에서 먼저 처리한다 */
  urgent: z.boolean().optional(),
  /** 대기줄 순서를 바꿨을 때의 순서값 (없으면 접수 시각) */
  queueAt: z.number().optional(),
});
export type Task = z.infer<typeof TaskSchema>;

/** 업무 제출 입력 — IPC·UI에서 들어오는 값이므로 크기를 제한한다 */
export const SubmitTaskInputSchema = z.object({
  text: z.string().trim().min(2, '업무 내용을 입력해 주세요.').max(4000, '업무 내용은 4000자 이하로 입력해 주세요.'),
  attachments: z
    .array(
      z.object({
        name: z.string().min(1).max(120),
        kind: AttachmentKindSchema,
        content: z.string().max(400_000, '첨부 파일은 40만 자 이하만 지원합니다.'),
      }),
    )
    .max(5, '첨부 파일은 5개까지 지원합니다.')
    .default([]),
  /** 담당 에이전트를 직접 지정한다 (없으면 업무 종류에 따라 자동) */
  agentId: z.string().regex(/^[a-z0-9-]{2,24}$/).optional(),
  /** 팀장이 업무를 나눠 동료에게 맡기고, 결과를 모아 한 편으로 합친다 */
  team: z.boolean().optional(),
});
export type SubmitTaskInput = z.input<typeof SubmitTaskInputSchema>;

/** 대기줄 정리: 급한 일 표시 · 순서 바꾸기 · 다른 직원에게 넘기기 */
export const ArrangeActionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('urgent'), on: z.boolean() }).strict(),
  z.object({ kind: z.literal('move'), dir: z.enum(['up', 'down']) }).strict(),
  z.object({ kind: z.literal('assign'), agentId: z.string().regex(/^[a-z0-9-]{2,24}$/) }).strict(),
]);
export type ArrangeAction = z.infer<typeof ArrangeActionSchema>;

/* ───────── 승인·메시지·기록 ───────── */

export const ApprovalSchema = z.object({
  id: z.string(),
  taskId: z.string(),
  stepId: z.string(),
  agentId: z.string(),
  level: z.literal('L3'),
  action: z.string(),
  target: z.string(),
  /** 외부로 나가는 내용 미리보기 (민감도 2이면 토큰 상태로 저장, 화면 표시 때만 복원) */
  preview: z.string(),
  status: z.enum(['pending', 'approved', 'rejected']),
  createdAt: z.number(),
  decidedAt: z.number().optional(),
  note: z.string().max(500).optional(),
});
export type Approval = z.infer<typeof ApprovalSchema>;

export const MessageTypeSchema = z.enum(['request', 'result', 'question', 'handoff']);
export type MessageType = z.infer<typeof MessageTypeSchema>;

export const MessageSchema = z.object({
  id: z.string(),
  thread: z.string(),
  from: z.string(),
  to: z.string(),
  type: MessageTypeSchema,
  body: z.string().max(20000),
  ts: z.number(),
  read: z.boolean(),
});
export type Message = z.infer<typeof MessageSchema>;

export const ActivityEntrySchema = z.object({
  id: z.string(),
  ts: z.number(),
  actor: z.string(),
  event: z.string(),
  detail: z.string(),
  taskId: z.string().optional(),
  /** 학생 개인정보(등급 2)를 다룬 작업인지 */
  piiAccess: z.boolean(),
  level: z.enum(['info', 'warn', 'error']),
});
export type ActivityEntry = z.infer<typeof ActivityEntrySchema>;

/* ───────── 설정 ───────── */

export const SettingsSchema = z.object({
  /** true이면 모든 에이전트가 모의 엔진으로 동작한다 (실제 AI·외부 전송 없음) */
  demoMode: z.boolean(),
  defaultEngine: EngineIdSchema,
  /** true이면 학생 개인정보(등급 2) 업무는 로컬 엔진만 사용한다 */
  offlineMode: z.boolean(),
  workspaceDir: z.string().max(300),
  claudeBin: z.string().max(300),
  geminiModel: z.string().max(80),
  ollamaModel: z.string().max(80),
  ollamaUrl: z.string().url().max(200),
  /** 검수 반려 시 다시 작성하는 최대 횟수 */
  reviewRounds: z.number().int().min(0).max(3),
  /** 앱 전체에서 동시에 돌리는 업무 수 */
  maxConcurrent: z.number().int().min(1).max(6),
  /** 하루 토큰 한도 (0이면 한도 없음). 앱이 집계한 값 기준이며 실제 요금제 사용량과 다를 수 있다. */
  dailyTokenBudget: z.number().int().min(0).max(100_000_000),
  /** 규칙 점검을 통과한 초안을 검수 에이전트가 AI로 한 번 더 읽는다 (실제 엔진일 때만) */
  aiReview: z.boolean(),
  /** 창을 닫아도 알림 영역(트레이)에 남아 예약 작업을 돌린다 (데스크톱) */
  keepInTray: z.boolean(),
  /** 알림을 텔레그램으로도 보낸다 (봇 토큰은 암호화 저장소, 업무 제목은 비식별 상태로만 보낸다) */
  telegramNotify: z.boolean(),
  /** 텔레그램 대화방 번호 */
  telegramChatId: z.string().regex(/^(-?\d{1,20})?$/, '대화방 번호는 숫자만 입력해 주세요.'),
});
export type Settings = z.infer<typeof SettingsSchema>;

export const SettingsPatchSchema = SettingsSchema.partial().strict();
export type SettingsPatch = z.infer<typeof SettingsPatchSchema>;

export const DEFAULT_SETTINGS: Settings = {
  demoMode: true,
  defaultEngine: 'claude-cli',
  offlineMode: false,
  workspaceDir: '',
  claudeBin: 'claude',
  geminiModel: DEFAULT_GEMINI_MODEL,
  ollamaModel: 'qwen2.5:7b',
  ollamaUrl: 'http://127.0.0.1:11434',
  reviewRounds: 2,
  maxConcurrent: 3,
  dailyTokenBudget: 300_000,
  aiReview: true,
  keepInTray: true,
  telegramNotify: false,
  telegramChatId: '',
};

/* ───────── 스냅샷·이벤트 ───────── */

export interface EngineStatus {
  ok: boolean;
  label: string;
  /** 데이터가 이 컴퓨터 밖으로 나가는 엔진이면 true */
  external: boolean;
  reason?: string;
}

export interface Briefing {
  counts: Record<StepStatus, number>;
  pendingApprovals: number;
  blocked: { taskId: string; title: string; note: string }[];
  lines: string[];
}

export interface UsageSummary {
  /** 오늘 날짜 (YYYY-MM-DD, 이 컴퓨터 시간대) */
  date: string;
  input: number;
  output: number;
  total: number;
  budget: number;
  /** 0 이상. 한도가 없으면 0 */
  ratio: number;
  level: 'none' | 'ok' | 'warn' | 'over';
  /** 모의 엔진 값이 섞여 있으면 true (실제 사용량이 아니라 글자 수로 어림한 값) */
  estimated: boolean;
  byAgent: { agentId: string; total: number }[];
  /** 최근 7일(오래된 날부터) */
  week: { date: string; total: number }[];
}

/** NEIS(교육정보 개방포털)에서 찾은 우리 학교 — 학교 검색에서 고르면 자동으로 채워진다 */
export const SchoolRefSchema = z
  .object({
    officeCode: z.string().regex(/^[A-Z]\d{2}$/, '교육청 코드가 올바르지 않습니다.'),
    officeName: z.string().trim().max(30),
    schoolCode: z.string().regex(/^\d{7}$/, '학교 코드는 숫자 7자리입니다.'),
    schoolName: z.string().trim().min(1).max(40),
    schoolKind: z.string().trim().max(20),
  })
  .strict();
export type SchoolRef = z.infer<typeof SchoolRefSchema>;

export const SchoolCardSchema = z
  .object({
    schoolName: z.string().trim().max(40),
    myRole: z.string().trim().max(80),
    tone: z.enum(['formal', 'friendly', 'concise']),
    notes: z.string().trim().max(500),
    /** NEIS 학교 코드(검색해서 고르면 자동 입력). 급식·시간표·학사일정 조회에 쓴다 */
    neis: SchoolRefSchema.nullable(),
    /** 학급 시간표 조회용 (담임·교과 모두 "보고 싶은 학급") */
    grade: z.number().int().min(1).max(6),
    classNo: z.number().int().min(1).max(40),
  })
  .strict();
export type SchoolCard = z.infer<typeof SchoolCardSchema>;
export const EMPTY_SCHOOL_CARD: SchoolCard = { schoolName: '', myRole: '', tone: 'formal', notes: '', neis: null, grade: 1, classNo: 1 };

/** 업무 사이트 자동 로그인 진행 상황 (Electron에서만 발생) */
export type LoginTarget = 'portal' | 'edufine' | 'neis' | 'gyodetong';
export interface LoginProgress {
  target: LoginTarget;
  state: 'running' | 'manual' | 'done' | 'failed';
  /** 화면에 그대로 보여 줘도 되는 문장 (암호·인증서 내용은 절대 넣지 않는다) */
  message: string;
  at: number;
}

/** Claude 구독의 실제 사용률. utilization은 0~1 */
export interface SubscriptionLimits {
  /** 'allowed' · 'allowed_warning' · 'rejected' 등 (CLI가 보낸 그대로) */
  status: string;
  fiveHour: { utilization: number; resetsAt: number } | null;
  sevenDay: { utilization: number; resetsAt: number } | null;
  /** 이 값을 받은 시각 (ms) */
  at: number;
}

/** 업무 진행 기록 한 줄 (작업 화면에 실시간으로 보이는 내용) */
export type TraceKind = 'status' | 'tool' | 'text' | 'note' | 'usage' | 'error';
export interface TraceEntry {
  at: number;
  agentId: string;
  kind: TraceKind;
  /** kind가 text이면 이벤트로는 새로 써진 부분(증분), 저장·조회 때는 합친 글 */
  text: string;
}

export interface Snapshot {
  mode: 'demo' | 'live';
  platform: 'web' | 'electron';
  version: string;
  agents: AgentProfile[];
  departments: Department[];
  /** 삭제한 에이전트의 이름 (id → 이름). 지난 업무 기록 표시용 */
  retired: Record<string, string>;
  runtime: Record<string, AgentRuntime>;
  tasks: Task[];
  approvals: Approval[];
  messages: Message[];
  log: ActivityEntry[];
  settings: Settings;
  engines: Record<EngineId, EngineStatus>;
  usage: UsageSummary;
  schoolCard: SchoolCard;
  /** Claude 구독 사용률 (실제 값, 마지막 실행 기준). 아직 모르면 null */
  limits: SubscriptionLimits | null;
  /** 마지막 예약 브리핑 */
  briefing: BriefingNote | null;
}

/** 예약 브리핑 한 편 */
export interface BriefingNote {
  at: number;
  /** 마크다운 */
  text: string;
}

export type StaffroomEvent =
  | { type: 'agent'; agentId: string; runtime: AgentRuntime }
  | { type: 'agents'; agents: AgentProfile[]; retired: Record<string, string> }
  | { type: 'departments'; departments: Department[] }
  | { type: 'task'; task: Task }
  | { type: 'approval'; approval: Approval }
  | { type: 'message'; message: Message }
  | { type: 'log'; entry: ActivityEntry }
  | { type: 'speech'; agentId: string; text: string; ttlMs: number }
  | { type: 'settings'; settings: Settings }
  | { type: 'usage'; usage: UsageSummary }
  | { type: 'login'; progress: LoginProgress }
  /** 모두의 복붙 진행 상태 (자료 내용은 담지 않는다) */
  | { type: 'tabPaste'; status: import('./tab-paste').TabPasteStatus }
  | { type: 'trace'; taskId: string; entry: TraceEntry }
  | { type: 'limits'; limits: SubscriptionLimits }
  /** 알림 (데스크톱 알림·텔레그램·화면 토스트). plain은 비식별 상태 그대로의 글 — 외부(텔레그램)에는 이것만 보낸다 */
  | { type: 'notify'; title: string; body: string; plain: string; level: 'info' | 'warn'; taskId?: string }
  | { type: 'briefing'; briefing: BriefingNote };
