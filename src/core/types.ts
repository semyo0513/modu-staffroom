/**
 * 모두의 교무실 — 공용 데이터 스키마 (zod)
 * 파일에서 읽은 값, IPC로 들어온 값은 모두 이 스키마로 검증한 뒤 사용한다.
 */
import { z } from 'zod';

/* ───────── 권한·민감도·엔진 ───────── */

/** L0 읽기 / L1 작업 폴더 쓰기 / L2 외부 읽기 / L3 외부 쓰기(항상 승인) */
export const PermissionLevelSchema = z.enum(['L0', 'L1', 'L2', 'L3']);
export type PermissionLevel = z.infer<typeof PermissionLevelSchema>;

/** 0 공개 / 1 내부 / 2 학생 개인정보 / 3 인증정보 */
export const SensitivitySchema = z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]);
export type Sensitivity = z.infer<typeof SensitivitySchema>;

export const EngineIdSchema = z.enum(['mock', 'claude-cli', 'gemini', 'ollama']);
export type EngineId = z.infer<typeof EngineIdSchema>;

/* ───────── 에이전트 ───────── */

export const RoleKeySchema = z.enum(['lead', 'admin', 'teach', 'grade', 'schedule', 'review']);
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

export const AgentProfileSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{2,24}$/),
  name: z.string().trim().min(1).max(12),
  role: z.string().trim().min(1).max(20),
  roleKey: RoleKeySchema,
  /** null = 설정의 기본 엔진을 따른다 */
  engine: EngineIdSchema.nullable(),
  model: z.string().max(80).optional(),
  avatar: AvatarSchema,
  permissions: z.array(PermissionLevelSchema).min(1),
  skills: z.array(z.string().max(40)).max(20),
  budget: BudgetSchema,
  systemPrompt: z.string().max(4000),
});
export type AgentProfile = z.infer<typeof AgentProfileSchema>;

/** 화면에서 바꿀 수 있는 항목만 허용한다 (권한·예산은 UI에서 변경 불가) */
export const AgentPatchSchema = z
  .object({
    name: z.string().trim().min(1).max(12),
    avatar: AvatarSchema,
    engine: EngineIdSchema.nullable(),
    model: z.string().max(80),
  })
  .partial()
  .strict();
export type AgentPatch = z.infer<typeof AgentPatchSchema>;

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

export const StepKeySchema = z.enum(['execute', 'review', 'approval']);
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
});
export type SubmitTaskInput = z.input<typeof SubmitTaskInputSchema>;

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
  geminiModel: 'gemini-2.5-flash',
  ollamaModel: 'qwen2.5:7b',
  ollamaUrl: 'http://127.0.0.1:11434',
  reviewRounds: 2,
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

export interface Snapshot {
  mode: 'demo' | 'live';
  platform: 'web' | 'electron';
  version: string;
  agents: AgentProfile[];
  runtime: Record<string, AgentRuntime>;
  tasks: Task[];
  approvals: Approval[];
  messages: Message[];
  log: ActivityEntry[];
  settings: Settings;
  engines: Record<EngineId, EngineStatus>;
}

export type StaffroomEvent =
  | { type: 'agent'; agentId: string; runtime: AgentRuntime }
  | { type: 'agents'; agents: AgentProfile[] }
  | { type: 'task'; task: Task }
  | { type: 'approval'; approval: Approval }
  | { type: 'message'; message: Message }
  | { type: 'log'; entry: ActivityEntry }
  | { type: 'speech'; agentId: string; text: string; ttlMs: number }
  | { type: 'settings'; settings: Settings };
