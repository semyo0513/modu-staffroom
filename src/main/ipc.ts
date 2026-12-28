/**
 * IPC 경계 — 화면(렌더러)에서 들어오는 모든 호출을 여기서 검사한다. (Electron 모듈에 의존하지 않아 단위 테스트 가능)
 *
 * - 허용된 메서드 이름(API_METHODS)만 통과
 * - 인자 개수·모양을 zod로 검증 (알 수 없는 키·너무 긴 문자열 거부)
 * - 결과는 { ok, value | error } 봉투로 돌려보낸다. 사용자에게 보여도 되는 오류(UserError)만 문장을 그대로 전달하고,
 *   그 외 내부 오류는 일반 문구로 바꾼다(경로·스택 노출 방지).
 */
import { z } from 'zod';
import { API_METHODS, SECRET_NAMES, type ApiMethod } from '../core/api';
import { YMD } from '../core/neis';
import { SkillInputSchema } from '../core/skills';
import { TriggerInputSchema } from '../core/triggers';
import { LoginConfigSchema } from '../core/site-login';
import { DepartmentListSchema } from '../core/departments';
import { AttendInputSchema, LeaveInputSchema } from '../core/neis-work';
import { TabPasteConfigSchema } from '../core/tab-paste';
import { AgentPatchSchema, ArrangeActionSchema, NewAgentInputSchema, SchoolCardSchema, SettingsPatchSchema, SubmitTaskInputSchema } from '../core/types';

const Id = z.string().min(1).max(80);
const OutputPath = z.string().min(1).max(400);
const Secret = z.enum(SECRET_NAMES);
const DateRange = z.object({ from: z.string().regex(YMD), to: z.string().regex(YMD) }).strict();

export const ARG_SCHEMAS: Record<ApiMethod, z.ZodTuple<[z.ZodTypeAny, ...z.ZodTypeAny[]] | []>> = {
  getSnapshot: z.tuple([]),
  submitTask: z.tuple([SubmitTaskInputSchema]),
  decideApproval: z.tuple([Id, z.enum(['approved', 'rejected']), z.string().max(500).optional()]),
  retryTask: z.tuple([Id]),
  cancelTask: z.tuple([Id]),
  steerTask: z.tuple([Id, z.string().max(1000)]),
  holdTask: z.tuple([Id, z.boolean()]),
  arrangeTask: z.tuple([Id, ArrangeActionSchema]),
  getTaskTrace: z.tuple([Id]),
  listSkills: z.tuple([]),
  setSkillEnabled: z.tuple([Id, z.boolean()]),
  saveSkill: z.tuple([SkillInputSchema]),
  deleteSkill: z.tuple([Id]),
  listTriggers: z.tuple([]),
  saveTrigger: z.tuple([TriggerInputSchema]),
  deleteTrigger: z.tuple([z.string().regex(/^[a-z0-9-]{2,32}$/)]),
  runTrigger: z.tuple([z.string().regex(/^[a-z0-9-]{2,32}$/)]),
  searchMemory: z.tuple([z.string().max(100)]),
  exportOutput: z.tuple([z.string().min(1).max(300), z.enum(['docx', 'hwp'])]),
  showExport: z.tuple([z.string().min(1).max(600)]),
  getHwpStatus: z.tuple([]),
  runChecks: z.tuple([]),
  checkUpdate: z.tuple([]),
  openGuide: z.tuple([z.enum(['claude-install', 'release'])]),
  testTelegram: z.tuple([]),
  setupHwpModule: z.tuple([]),
  chat: z.tuple([Id, z.string().max(4000)]),
  updateAgent: z.tuple([Id, AgentPatchSchema]),
  createAgent: z.tuple([NewAgentInputSchema]),
  deleteAgent: z.tuple([Id]),
  resetAgent: z.tuple([Id]),
  saveDepartments: z.tuple([DepartmentListSchema]),
  setSchoolCard: z.tuple([SchoolCardSchema]),
  neisSearchSchools: z.tuple([z.object({ officeCode: z.string().regex(/^[A-Z]\d{2}$/).optional(), name: z.string().trim().min(1).max(30) }).strict()]),
  neisMeals: z.tuple([DateRange]),
  neisTimetable: z.tuple([DateRange]),
  neisSchedule: z.tuple([DateRange]),
  getLoginStatus: z.tuple([]),
  saveLoginConfig: z.tuple([LoginConfigSchema]),
  launchSite: z.tuple([z.enum(['portal', 'edufine', 'neis', 'gyodetong'])]),
  updateSettings: z.tuple([SettingsPatchSchema]),
  getBriefing: z.tuple([]),
  readOutput: z.tuple([OutputPath, z.boolean()]),
  scenarios: z.tuple([]),
  refreshEngines: z.tuple([]),
  pickWorkspace: z.tuple([]),
  setSecret: z.tuple([Secret, z.string().max(400)]),
  hasSecret: z.tuple([Secret]),
  neisWorkStatus: z.tuple([]),
  neisLeaveFill: z.tuple([LeaveInputSchema]),
  neisLeaveRequest: z.tuple([z.string().uuid()]),
  neisLeaveSubmit: z.tuple([z.string().uuid(), z.string().min(1).max(100)]),
  neisLeaveCancel: z.tuple([]),
  neisAttendCheck: z.tuple([AttendInputSchema]),
  neisAttendSave: z.tuple([z.string().uuid()]),
  tabPasteOn: z.tuple([TabPasteConfigSchema]),
  tabPasteOff: z.tuple([]),
  tabPasteStatus: z.tuple([]),
  getClaudeAccount: z.tuple([]),
  startClaudeLogin: z.tuple([]),
  sendClaudeLoginCode: z.tuple([z.string().trim().regex(/^[A-Za-z0-9#._~-]{8,400}$/, '로그인 코드 형식이 올바르지 않아요. 브라우저에 나온 코드를 그대로 붙여 넣어 주세요.')]),
  cancelClaudeLogin: z.tuple([]),
  openClaudeLoginPage: z.tuple([]),
};

export type Envelope = { ok: true; value: unknown } | { ok: false; error: string };
export type Handlers = { [K in ApiMethod]: (...args: never[]) => Promise<unknown> | unknown };

const isMethod = (m: unknown): m is ApiMethod => typeof m === 'string' && (API_METHODS as readonly string[]).includes(m);

/** 마지막 선택 인자를 생략한 호출도 허용하도록 undefined로 채운다. 인자가 더 많으면 거부한다. */
function normalizeArgs(schema: z.ZodTypeAny, args: unknown[]): unknown[] | null {
  const arity = (schema as z.ZodTuple)._def.items.length;
  if (args.length > arity) return null;
  const out = args.slice();
  while (out.length < arity) out.push(undefined);
  return out;
}

export async function dispatch(handlers: Partial<Handlers>, method: unknown, args: unknown, onInternalError?: (e: unknown) => void): Promise<Envelope> {
  try {
    if (!isMethod(method)) return { ok: false, error: '허용되지 않는 요청입니다.' };
    if (!Array.isArray(args)) return { ok: false, error: '요청 형식이 올바르지 않습니다.' };
    const schema = ARG_SCHEMAS[method];
    const normalized = normalizeArgs(schema, args);
    if (!normalized) return { ok: false, error: '요청 형식이 올바르지 않습니다.' };
    const parsed = schema.safeParse(normalized);
    if (!parsed.success) {
      // 사용자가 입력한 값의 검증 메시지(예: 업무 내용 길이)는 그대로 보여준다
      const first = parsed.error.issues[0];
      const msg = first && first.message && !/^(Required|Expected|Invalid|Unrecognized|String must|Array must)/.test(first.message) ? first.message : '요청 형식이 올바르지 않습니다.';
      return { ok: false, error: msg };
    }
    const fn = handlers[method] as ((...a: unknown[]) => unknown) | undefined;
    if (!fn) return { ok: false, error: '이 환경에서는 지원하지 않는 기능입니다.' };
    return { ok: true, value: await fn(...(parsed.data as unknown[])) };
  } catch (e) {
    if (e instanceof Error && e.name === 'UserError') return { ok: false, error: e.message };
    onInternalError?.(e);
    return { ok: false, error: '내부 오류가 발생했습니다. 기록을 확인해 주세요.' };
  }
}
