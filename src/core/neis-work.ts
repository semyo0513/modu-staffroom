/**
 * 나이스 입력 도우미 — 복무 신청·상신, 학생 일일출결의 입력값 규칙과 화면에 돌려주는 모양.
 * 화면(renderer)과 메인이 함께 쓰는 순수 코드다. 실제 나이스 조작은 main/neis-work.ts 가 한다.
 *
 * 원칙
 *  - AI(에이전트)는 이 기능을 부르지 못한다. 선생님이 화면에 적고 단추를 눌렀을 때만 움직인다.
 *  - 학생은 번호로만 다룬다. 이름은 받지도, 돌려주지도 않는다.
 *  - 확인(미리보기)한 내용과 저장하는 내용이 같도록, 저장할 때는 내용 대신 확인표(token)만 받는다.
 */
import { z } from 'zod';

/* ───────── 복무 ───────── */

/** 근무상황 이름 → 나이스 코드 (앞 3자리가 대분류) */
export const LEAVE_KINDS = {
  조퇴: 'W0104',
  외출: 'W0105',
  지각: 'W0103',
  연가: 'W0101',
  반일연가: 'W0102',
  병가: 'W0201',
  반일병가: 'W0203',
  병조퇴: 'W0205',
  병외출: 'W0206',
  병지각: 'W0204',
  공가: 'W0301',
  경조사휴가: 'W0403',
  학습휴가: 'W0418',
  '41조연수': 'W0801',
} as const;
export type LeaveKind = keyof typeof LEAVE_KINDS;
export const LEAVE_KIND_NAMES = Object.keys(LEAVE_KINDS) as [LeaveKind, ...LeaveKind[]];

/** 시작·끝 시각을 반드시 적어야 하는 종류 */
export const needsTime = (k: LeaveKind): boolean => /조퇴|외출|지각/.test(k);

const DAY = /^\d{4}-\d{2}-\d{2}$/;
export function isRealDay(s: string): boolean {
  if (!DAY.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}
const Day = z.string().refine(isRealDay, '날짜를 다시 확인해 주세요.');
const Time = z.union([z.literal(''), z.string().regex(/^([01]\d|2[0-3]):[0-5][05]$/, '시각은 14:30처럼 5분 단위로 적어 주세요.')]);

export const LeaveInputSchema = z
  .object({ kind: z.enum(LEAVE_KIND_NAMES), from: Day, to: Day, fromTime: Time, toTime: Time, reason: z.string().trim().max(100, '사유는 100자까지 적을 수 있어요.') })
  .strict()
  .superRefine((v, ctx) => {
    const fail = (message: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, message });
    if (v.to < v.from) fail('끝나는 날이 시작하는 날보다 빨라요.');
    if (needsTime(v.kind) && (!v.fromTime || !v.toTime)) fail(`${v.kind}은(는) 시작 시각과 끝 시각이 필요해요.`);
    if (!!v.fromTime !== !!v.toTime) fail('시작 시각과 끝 시각은 함께 적어 주세요.');
    if (v.from === v.to && v.fromTime && v.toTime && v.toTime <= v.fromTime) fail('끝 시각이 시작 시각보다 빠르거나 같아요.');
  });
export type LeaveInput = z.infer<typeof LeaveInputSchema>;

/** 결재선 하나: 이름과 결재자(순서·구분·직위·이름) */
export interface ApprovalLine {
  name: string;
  people: { role: string; position: string; name: string }[];
}

export type LeaveStage = 'none' | 'filled' | 'requested' | 'submitted';
export interface LeaveState {
  stage: LeaveStage;
  token: string | null;
  input: LeaveInput | null;
  /** 나이스 신청 창에서 다시 읽은 값 */
  view: { label: string; value: string }[];
  lines: ApprovalLine[];
  message: string;
}
export const NO_LEAVE: LeaveState = { stage: 'none', token: null, input: null, view: [], lines: [], message: '' };

/* ───────── 학생 출결 ───────── */

const REASONS = ['질병', '미인정', '기타', '출석인정'] as const;
const FORMS = ['결석', '지각', '조퇴', '결과'] as const;
/** '질병결석' → '01' … '출석인정결과' → '34' */
export const ATTEND_CODES: Record<string, string> = Object.fromEntries(FORMS.flatMap((f, i) => REASONS.map((r, j) => [`${r}${f}`, `${i}${j + 1}`])));
export const ATTEND_KINDS = Object.keys(ATTEND_CODES);

export const splitPeriods = (s: string): string[] => s.replace(/교시/g, '').split(/[,\s·]+/).filter(Boolean);

/**
 * 구분과 교시 → 나이스 출결표에서 누를 칸 번호 (조회=4, n교시=4+n, 종례=15). 쓸 수 없으면 이유(글)를 돌려준다.
 * 지각은 누른 칸과 그 앞, 조퇴는 누른 칸부터 끝까지를 나이스가 채운다.
 */
export function attendCells(kind: string, periods: string[], total = 10): number[] | string {
  const code = ATTEND_CODES[kind];
  if (!code) return '출결 구분을 골라 주세요.';
  if (code[0] === '0') return periods.length ? '결석은 교시를 비워 주세요(하루 전체).' : [4];
  const out: number[] = [];
  for (const p of periods) {
    if (p === '조회') out.push(4);
    else if (p === '종례') out.push(15);
    else if (/^\d{1,2}$/.test(p) && Number(p) >= 1 && Number(p) <= total) out.push(4 + Number(p));
    else return `교시 '${p.slice(0, 6)}'은(는) 쓸 수 없어요 (1~${total}, 조회, 종례).`;
  }
  if (!out.length) return code[0] === '1' ? '지각은 마지막으로 빠진 교시 하나를 적어 주세요.' : code[0] === '2' ? '조퇴는 처음 빠진 교시 하나를 적어 주세요.' : '결과는 빠진 교시를 적어 주세요 (예: 3,4).';
  if (new Set(out).size !== out.length) return '같은 교시가 두 번 있어요.';
  if (code[0] !== '3' && out.length !== 1) return '지각·조퇴는 교시를 하나만 적어 주세요.';
  return out;
}

export const AttendEntrySchema = z
  .object({ no: z.number().int().min(1).max(60), kind: z.string().max(10), periods: z.array(z.string().max(6)).max(12), reason: z.string().trim().max(100, '사유는 100자까지 적을 수 있어요.') })
  .strict()
  .superRefine((v, ctx) => {
    const c = attendCells(v.kind, v.periods);
    if (typeof c === 'string') ctx.addIssue({ code: z.ZodIssueCode.custom, message: `${v.no}번: ${c}` });
    if (v.kind === '기타결석' && !v.reason) ctx.addIssue({ code: z.ZodIssueCode.custom, message: `${v.no}번: 기타결석은 사유가 필요해요.` });
  });
export type AttendEntry = z.infer<typeof AttendEntrySchema>;

export const AttendInputSchema = z
  .object({ day: Day, grade: z.number().int().min(1).max(6).nullable(), classNo: z.number().int().min(1).max(30).nullable(), entries: z.array(AttendEntrySchema).min(1, '출결을 넣을 학생을 한 명 이상 적어 주세요.').max(40, '한 번에 40명까지 넣을 수 있어요.') })
  .strict()
  .superRefine((v, ctx) => {
    const nos = v.entries.map((e) => e.no);
    const dup = nos.find((n, i) => nos.indexOf(n) !== i);
    if (dup !== undefined) ctx.addIssue({ code: z.ZodIssueCode.custom, message: `${dup}번이 두 번 있어요.` });
  });
export type AttendInput = z.infer<typeof AttendInputSchema>;

export const attendLabel = (e: AttendEntry): string => `${e.no}번 ${e.kind}${e.periods.length ? ` (${e.periods.map((p) => (/^\d+$/.test(p) ? `${p}교시` : p)).join('·')})` : ''}${e.reason ? ` — ${e.reason}` : ''}`;

/**
 * 엑셀에서 복사한 표 → 출결 줄. 열 순서: 번호 · 구분 · 교시 · 사유 (제목 줄은 있어도 된다).
 * 읽지 못한 줄은 버리지 않고 이유와 함께 돌려준다.
 */
export function parseAttendRows(rows: string[][]): { entries: AttendEntry[]; errors: string[] } {
  const entries: AttendEntry[] = [];
  const errors: string[] = [];
  rows.forEach((r, i) => {
    const [no = '', kind = '', periods = '', reason = ''] = r.map((c) => c.trim());
    if (!r.some((c) => c.trim())) return;
    if (i === 0 && /번호/.test(no)) return;
    const parsed = AttendEntrySchema.safeParse({ no: Number(no.replace(/번$/, '')), kind: kind.replace(/\s/g, ''), periods: splitPeriods(periods), reason });
    if (parsed.success) entries.push(parsed.data);
    else {
      const m = parsed.error.issues[0]?.message ?? '';
      errors.push(`${i + 1}번째 줄: ${/[가-힣]/.test(m) ? m : '번호는 1~60 사이 숫자여야 해요.'}`);
    }
  });
  return { entries, errors };
}

export interface AttendCheck {
  token: string;
  /** 나이스 화면에서 읽은 학급 (예: 2학년 3반) */
  classLabel: string;
  day: string;
  items: string[];
}

export interface NeisWorkStatus {
  available: boolean;
  /** 나이스에 로그인된 크롬 창을 찾았는가 */
  connected: boolean;
  message: string;
  leave: LeaveState;
}
