/**
 * 학생 개인정보 비식별 서비스.
 *  - 이름·학번·전화·메일·주민번호를 [학생001] 같은 토큰으로 바꿔 에이전트에 전달하고,
 *    결과는 로컬에서만 원래 값으로 복원한다.
 *  - 매핑표(PiiVault)는 암호화해서 저장하며 에이전트의 컨텍스트로 가지 않는다.
 *
 * 한계(중요): 규칙 기반이므로 "명부·라벨·호칭에서 확인된 이름"과 "정형 패턴"만 잡는다.
 * 자유 서술 속 고유한 활동명 등은 완전히 걸러내지 못하므로 검수 단계와 교사 확인이 필수다.
 * 이름을 찾는 규칙은 names.ts에 있다.
 */
import { findNames, looksLikeName, nameColumn, normalizeHeader, type PersonKind } from './names';

export type PiiKind = '학생' | '보호자' | '학번' | '전화' | '메일' | '주민' | '주소';

const zeroCounts = (): Record<PiiKind, number> => ({ 학생: 0, 보호자: 0, 학번: 0, 전화: 0, 메일: 0, 주민: 0, 주소: 0 });

export interface PiiFinding {
  kind: PiiKind;
  /** 값 전체가 아니라 첫 글자만 남긴 표시 */
  sample: string;
  index: number;
}

/** 암호화 구현 (Electron: safeStorage). available=false이면 매핑표를 디스크에 저장하지 않는다. */
export interface Cipher {
  readonly available: boolean;
  encrypt(plain: string): Promise<string>;
  decrypt(encrypted: string): Promise<string>;
}

/** 테스트·웹 데모 전용. 실제 보호가 없으므로 available=false로 두어 저장되지 않게 한다. */
export class NoCipher implements Cipher {
  readonly available = false;
  async encrypt(plain: string): Promise<string> {
    return plain;
  }
  async decrypt(enc: string): Promise<string> {
    return enc;
  }
}

/**
 * 주민등록번호(뒷자리 1~4)와 외국인등록번호(5~8).
 * 5~8은 ISBN 같은 13자리 숫자와 헷갈리기 쉬워, 붙임표가 있거나 앞 여섯 자리가 날짜일 때만 본다.
 */
const RRN_SRC = String.raw`\b\d{6}[-\s]?[1-4]\d{6}\b|\b\d{6}-[5-8]\d{6}\b|\b\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\s?[5-8]\d{6}\b`;
const PHONE_SRC = String.raw`\b01[016789][-.\s]?\d{3,4}[-.\s]?\d{4}\b`;
const EMAIL_SRC = String.raw`\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b`;

/** 정형 패턴 정규식. 전역(g) 정규식은 상태를 가지므로 쓸 때마다 새로 만든다 */
export const rrnRe = (): RegExp => new RegExp(RRN_SRC, 'g');
export const phoneRe = (): RegExp => new RegExp(PHONE_SRC, 'g');
export const emailRe = (): RegExp => new RegExp(EMAIL_SRC, 'g');

const TOKEN_RE = /\[(학생|보호자|학번|전화|메일|주민|주소)(\d{3,})\]/g;

const digits = (s: string) => s.replace(/\D/g, '');

export interface RosterEntry {
  name: string;
  studentId?: string;
}

export class PiiVault {
  private forward = new Map<string, string>(); // `${kind}:${value}` → 토큰
  private reverse = new Map<string, string>(); // 토큰 → 처음 적힌 모양 그대로의 값
  private counters = zeroCounts();
  private names = new Map<string, PersonKind>();
  private ids = new Set<string>();

  /* ── 명부 ── */

  /** 학생으로 한 번 등록된 이름은 보호자로 바꾸지 않는다 (토큰이 흔들리지 않게) */
  addName(name: string, kind: PersonKind = '학생'): void {
    const n = name.trim();
    if (n.length >= 2 && !this.names.has(n)) this.names.set(n, kind);
  }
  addStudentId(id: string): void {
    const v = id.trim();
    if (v.length >= 4) this.ids.add(v);
  }
  registerRoster(entries: RosterEntry[]): void {
    for (const e of entries) {
      this.addName(e.name);
      if (e.studentId) this.addStudentId(e.studentId);
    }
  }

  get rosterSize(): number {
    return this.names.size;
  }

  /* ── 토큰 ── */

  /**
   * 값에 해당하는 토큰을 만든다. value는 같은 값인지 비교하는 데 쓰고(예: 숫자만),
   * shown은 복원할 때 돌려줄 모양이다(예: 010-1234-5678).
   */
  tokenFor(kind: PiiKind, value: string, shown: string = value): string {
    const key = `${kind}:${value}`;
    const existing = this.forward.get(key);
    if (existing) return existing;
    const n = ++this.counters[kind];
    const token = `[${kind}${String(n).padStart(3, '0')}]`;
    this.forward.set(key, token);
    this.reverse.set(token, shown);
    return token;
  }

  /** 라벨·호칭에서 이름을 찾아 명부에 등록한다 */
  private discoverNames(text: string): void {
    for (const f of findNames(text)) this.addName(f.name, f.kind);
  }

  /** 텍스트에서 개인정보를 토큰으로 치환한다 */
  deidentify(text: string): { text: string; counts: Record<PiiKind, number> } {
    const counts = zeroCounts();
    let out = text;
    this.discoverNames(out);

    const swap = (re: RegExp, kind: PiiKind) => {
      out = out.replace(re, (m) => {
        counts[kind]++;
        return this.tokenFor(kind, kind === '메일' ? m.toLowerCase() : digits(m), m);
      });
    };
    swap(rrnRe(), '주민');
    swap(phoneRe(), '전화');
    swap(emailRe(), '메일');

    for (const id of [...this.ids].sort((a, b) => b.length - a.length)) {
      if (!out.includes(id)) continue;
      const token = this.tokenFor('학번', id);
      const parts = out.split(id);
      counts.학번 += parts.length - 1;
      out = parts.join(token);
    }
    for (const [name, kind] of [...this.names].sort((a, b) => b[0].length - a[0].length)) {
      if (!out.includes(name)) continue;
      const token = this.tokenFor(kind, name);
      const parts = out.split(name);
      counts[kind] += parts.length - 1;
      out = parts.join(token);
    }
    return { text: out, counts };
  }

  /** 토큰을 원래 값으로 되돌린다 (로컬 표시·최종본 생성 전용) */
  reidentify(text: string): string {
    return text.replace(TOKEN_RE, (m) => this.reverse.get(m) ?? m);
  }

  /** 비식별 후에도 남아 있는 개인정보를 찾는다. 값 전체는 반환하지 않는다. */
  scan(text: string, opts: { roster?: boolean } = { roster: true }): PiiFinding[] {
    const found: PiiFinding[] = [];
    const push = (kind: PiiKind, value: string, index: number) =>
      found.push({ kind, sample: value.slice(0, 1) + '…', index });
    for (const [re, kind] of [
      [rrnRe(), '주민'],
      [phoneRe(), '전화'],
      [emailRe(), '메일'],
    ] as const) {
      for (const m of text.matchAll(re)) push(kind, m[0], m.index);
    }
    if (opts.roster !== false) {
      for (const [name, kind] of this.names) {
        const i = text.indexOf(name);
        if (i >= 0) push(kind, name, i);
      }
      for (const id of this.ids) {
        const i = text.indexOf(id);
        if (i >= 0) push('학번', id, i);
      }
    }
    return found;
  }

  /* ── 직렬화 (암호화는 Cipher가 담당) ── */

  toJSON(): string {
    return JSON.stringify({
      v: 1,
      map: [...this.forward.entries()],
      names: [...this.names.keys()],
      guardians: [...this.names].filter(([, kind]) => kind === '보호자').map(([n]) => n),
      // 비교용 값과 적힌 모양이 다른 것만 따로 둔다 (0.6.0에서 저장한 대응표에는 없다)
      shown: [...this.forward.entries()]
        .map(([key, token]) => [token, this.reverse.get(token)!, key.slice(key.indexOf(':') + 1)] as const)
        .filter(([, shown, value]) => shown !== value)
        .map(([token, shown]) => [token, shown]),
      ids: [...this.ids],
      counters: this.counters,
    });
  }

  static fromJSON(json: string): PiiVault {
    const v = new PiiVault();
    const o = JSON.parse(json) as {
      map?: [string, string][];
      names?: string[];
      guardians?: string[];
      shown?: [string, string][];
      ids?: string[];
      counters?: Partial<Record<PiiKind, number>>;
    };
    for (const [key, token] of o.map ?? []) {
      v.forward.set(key, token);
      const idx = key.indexOf(':');
      v.reverse.set(token, key.slice(idx + 1));
    }
    for (const [token, shown] of o.shown ?? []) if (v.reverse.has(token)) v.reverse.set(token, shown);
    const guardians = new Set(o.guardians ?? []);
    for (const n of o.names ?? []) v.names.set(n, guardians.has(n) ? '보호자' : '학생');
    for (const i of o.ids ?? []) v.ids.add(i);
    for (const k of Object.keys(v.counters) as PiiKind[]) v.counters[k] = o.counters?.[k] ?? v.counters[k];
    return v;
  }
}

/* ───────── CSV ───────── */

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const s = text.replace(/^﻿/, '');
  const pushRow = () => {
    row.push(cell);
    cell = '';
    if (row.length > 1 || row[0] !== '') rows.push(row);
    row = [];
  };
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      pushRow();
    } else cell += c;
  }
  pushRow();
  return rows;
}

export function toCsv(rows: string[][]): string {
  const esc = (c: string) => (/[",\n\r]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c);
  return rows.map((r) => r.map(esc).join(',')).join('\n') + '\n';
}

/** 띄어쓰기·괄호를 없앤 머리글(normalizeHeader)과 비교한다 */
const COL = {
  id: /(학번|studentid)/,
  phone: /(연락처|연락망|전화|휴대|핸드폰|phone)/,
  mail: /(메일|e?mail)/,
  rrn: /(주민|외국인등록)/,
  birth: /(생년월일|생일|birth)/,
  address: /(주소|거주지)/,
  /** 사람이 사는 곳이 아닌 주소 */
  notHome: /(메일|mail|홈페이지|누리집|웹|url|ip|링크|사이트|학교|기관|장소)/,
};

type Column = { kind: PiiKind; checkValue?: boolean; birth?: boolean };

/** 머리글로 개인정보 열인지 정한다. 개인정보 열이 아니면 null */
function columnOf(header: string): Column | null {
  const name = nameColumn(header);
  if (name) return name;
  const h = normalizeHeader(header);
  if (COL.id.test(h)) return { kind: '학번' };
  if (COL.phone.test(h)) return { kind: '전화' };
  if (COL.mail.test(h)) return { kind: '메일' };
  if (COL.birth.test(h)) return { kind: '주민', birth: true };
  if (COL.rrn.test(h)) return { kind: '주민' };
  if (COL.address.test(h) && !COL.notHome.test(h)) return { kind: '주소' };
  return null;
}

/** 머리글에 개인정보 열이 있는 CSV인가 (학생 정보 업무 판정용) */
export function csvHasPersonalColumns(csv: string): boolean {
  const end = csv.search(/[\r\n]/);
  const header = parseCsv(end < 0 ? csv : csv.slice(0, end))[0] ?? [];
  return header.some((h) => columnOf(h) !== null);
}

/** 글에 개인정보로 보이는 내용이 있는가 (학생 정보 업무 판정용). 이름은 확실한 것만 본다. */
export function hasPersonalInfo(text: string): boolean {
  return rrnRe().test(text) || phoneRe().test(text) || findNames(text).some((f) => f.sure);
}

export interface CsvDeidResult {
  csv: string;
  rows: number;
  masked: Record<PiiKind, number>;
}

/** 명렬·성적 CSV의 개인정보 열을 토큰으로 바꾸고, 이름은 명부에 등록해 자유 서술 칸까지 치환한다. */
export function deidentifyCsv(vault: PiiVault, text: string): CsvDeidResult {
  const rows = parseCsv(text);
  const masked = zeroCounts();
  if (rows.length === 0) return { csv: text, rows: 0, masked };
  const header = rows[0]!.map((h) => h.trim());
  const cols = header.map(columnOf);
  const isName = (c: Column | null | undefined, v: string): c is Column & { kind: PersonKind } =>
    !!c && (c.kind === '학생' || c.kind === '보호자') && (!c.checkValue || looksLikeName(v) !== null);

  // 1) 명부 등록 (이름·학번) — 비고 같은 자유 서술 칸에 나온 이름까지 가리려면 먼저 모아야 한다
  for (const r of rows.slice(1)) {
    r.forEach((cell, i) => {
      const v = cell.trim();
      const c = cols[i];
      if (!v) return;
      if (isName(c, v)) vault.addName(v, c.kind);
      else if (c?.kind === '학번') vault.addStudentId(v);
    });
  }
  // 2) 치환
  const mask = (kind: PiiKind, value: string, shown: string): string => {
    masked[kind]++;
    return vault.tokenFor(kind, value, shown);
  };
  const body = rows.slice(1).map((r) =>
    r.map((cell, i) => {
      const v = cell.trim();
      if (!v) return cell;
      const c = cols[i];
      if (isName(c, v)) return mask(c.kind, v, v);
      if (c?.kind === '학번') return mask('학번', v, v);
      if (c?.kind === '전화') return mask('전화', digits(v) || v, v);
      if (c?.kind === '메일') return mask('메일', v.toLowerCase(), v);
      // 생년월일은 2012-03-05 · 2012.03.05 · 2012. 3. 5. · 12년 3월 5일처럼 모양이 다양해 숫자가 있으면 모두 가린다
      if (c?.kind === '주민' && (c.birth ? /\d/.test(v) : digits(v).length >= 6)) return mask('주민', c.birth ? v : digits(v), v);
      if (c?.kind === '주소') return mask('주소', v, v);
      if (/^-?\d+(\.\d+)?$/.test(v)) return cell; // 숫자(점수 등)는 그대로
      const d = vault.deidentify(cell); // 비고 등 자유 서술 칸
      (Object.keys(masked) as PiiKind[]).forEach((k) => (masked[k] += d.counts[k]));
      return d.text;
    }),
  );
  return { csv: toCsv([header, ...body]), rows: body.length, masked };
}
