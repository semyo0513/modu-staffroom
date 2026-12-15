/**
 * 학생 개인정보 비식별 서비스.
 *  - 이름·학번·전화·메일·주민번호를 [학생001] 같은 토큰으로 바꿔 에이전트에 전달하고,
 *    결과는 로컬에서만 원래 값으로 복원한다.
 *  - 매핑표(PiiVault)는 암호화해서 저장하며 에이전트의 컨텍스트로 가지 않는다.
 *
 * 한계(중요): 규칙 기반이므로 "명부·라벨·호칭에서 확인된 이름"과 "정형 패턴"만 잡는다.
 * 자유 서술 속 고유한 활동명 등은 완전히 걸러내지 못하므로 검수 단계와 교사 확인이 필수다.
 */

export type PiiKind = '학생' | '학번' | '전화' | '메일' | '주민';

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

const RRN = /\b\d{6}[-\s]?[1-4]\d{6}\b/g;
const PHONE = /\b01[016789][-.\s]?\d{3,4}[-.\s]?\d{4}\b/g;
const EMAIL = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const TOKEN_RE = /\[(학생|학번|전화|메일|주민)(\d{3,})\]/g;

/** 한국인 성씨(상위권) — 호칭·라벨 기반 이름 추정 시 오탐을 줄이는 데 쓴다 */
const SURNAMES = '김이박최정강조윤장임한오서신권황안송류전홍고문양손배백허유남심노하곽성차주우구민나진지엄채원천방공현';
/** 호칭 앞에 자주 오는 일반 단어(이름이 아님) */
const STOP_WORDS = new Set([
  '우리', '모든', '해당', '담당', '다른', '어떤', '전체', '같은', '신입', '재학', '졸업', '일부', '각각', '본교', '이번', '다음', '지난', '새로', '한국', '문제',
  '고등', '중등', '초등', '대학', '전학', '유학', '일반', '장애', '하위', '상위', '우수', '신규', '외국', '국내', '남학', '여학', '학급',
]);
/** 이름 뒤에 붙는 조사 한 글자 — 라벨 뒤에서 조사까지 이름으로 읽히는 것을 보정한다 */
const PARTICLES = '은는이가을를의도와과에';

const LABELED = /(?:이름|성명|학생명|학생\s*이름)\s*[:：]?\s*([가-힣]{2,4})(?![가-힣])/g;
/** '이다라 학생은', '김가나 학부모님께' 처럼 조사가 붙어도 잡는다. (학생회·학생부·학생증 등 복합어는 제외) */
const HONORIFIC = /([가-힣]{2,4})\s?(?:학생|학부모님?)(?!회|부|증|처|복|지도)/g;

function looksLikeName(s: string): boolean {
  return s.length >= 2 && s.length <= 4 && SURNAMES.includes(s[0]!) && !STOP_WORDS.has(s);
}

const digits = (s: string) => s.replace(/\D/g, '');

export interface RosterEntry {
  name: string;
  studentId?: string;
}

export class PiiVault {
  private forward = new Map<string, string>(); // `${kind}:${value}` → 토큰
  private reverse = new Map<string, string>(); // 토큰 → 값
  private counters: Record<PiiKind, number> = { 학생: 0, 학번: 0, 전화: 0, 메일: 0, 주민: 0 };
  private names = new Set<string>();
  private ids = new Set<string>();

  /* ── 명부 ── */

  addName(name: string): void {
    const n = name.trim();
    if (n.length >= 2) this.names.add(n);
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

  tokenFor(kind: PiiKind, value: string): string {
    const key = `${kind}:${value}`;
    const existing = this.forward.get(key);
    if (existing) return existing;
    const n = ++this.counters[kind];
    const token = `[${kind}${String(n).padStart(3, '0')}]`;
    this.forward.set(key, token);
    this.reverse.set(token, value);
    return token;
  }

  /** 라벨·호칭에서 이름을 찾아 명부에 등록한다 */
  private discoverNames(text: string): void {
    for (const re of [LABELED, HONORIFIC]) {
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(text))) {
        let cand = m[1]!;
        // '박마바는' 처럼 3글자 이름 + 조사가 한 덩어리로 잡히면 조사를 떼어 낸다 (복원 시 조사가 그대로 남으므로 손실 없음)
        if (cand.length === 4 && PARTICLES.includes(cand[3]!) && looksLikeName(cand.slice(0, 3))) cand = cand.slice(0, 3);
        if (looksLikeName(cand)) this.addName(cand);
      }
    }
  }

  /** 텍스트에서 개인정보를 토큰으로 치환한다 */
  deidentify(text: string): { text: string; counts: Record<PiiKind, number> } {
    const counts: Record<PiiKind, number> = { 학생: 0, 학번: 0, 전화: 0, 메일: 0, 주민: 0 };
    let out = text;
    this.discoverNames(out);

    const swap = (re: RegExp, kind: PiiKind) => {
      out = out.replace(re, (m) => {
        counts[kind]++;
        return this.tokenFor(kind, kind === '메일' ? m.toLowerCase() : digits(m));
      });
    };
    swap(RRN, '주민');
    swap(PHONE, '전화');
    swap(EMAIL, '메일');

    for (const id of [...this.ids].sort((a, b) => b.length - a.length)) {
      if (!out.includes(id)) continue;
      const token = this.tokenFor('학번', id);
      const parts = out.split(id);
      counts.학번 += parts.length - 1;
      out = parts.join(token);
    }
    for (const name of [...this.names].sort((a, b) => b.length - a.length)) {
      if (!out.includes(name)) continue;
      const token = this.tokenFor('학생', name);
      const parts = out.split(name);
      counts.학생 += parts.length - 1;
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
      [RRN, '주민'],
      [PHONE, '전화'],
      [EMAIL, '메일'],
    ] as const) {
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(text))) push(kind, m[0], m.index);
    }
    if (opts.roster !== false) {
      for (const name of this.names) {
        const i = text.indexOf(name);
        if (i >= 0) push('학생', name, i);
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
      names: [...this.names],
      ids: [...this.ids],
      counters: this.counters,
    });
  }

  static fromJSON(json: string): PiiVault {
    const v = new PiiVault();
    const o = JSON.parse(json) as {
      map?: [string, string][];
      names?: string[];
      ids?: string[];
      counters?: Partial<Record<PiiKind, number>>;
    };
    for (const [key, token] of o.map ?? []) {
      v.forward.set(key, token);
      const idx = key.indexOf(':');
      v.reverse.set(token, key.slice(idx + 1));
    }
    for (const n of o.names ?? []) v.names.add(n);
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

const COL = {
  name: /^(이름|성명|학생명|학생이름|name)$/i,
  id: /(학번|student.?id)/i,
  phone: /(연락처|전화|휴대|phone)/i,
  mail: /(메일|e-?mail)/i,
  rrn: /(주민|생년월일)/,
};

export interface CsvDeidResult {
  csv: string;
  rows: number;
  masked: Record<PiiKind, number>;
}

/** 명렬·성적 CSV의 개인정보 열을 토큰으로 바꾸고, 이름은 명부에 등록해 자유 서술 칸까지 치환한다. */
export function deidentifyCsv(vault: PiiVault, text: string): CsvDeidResult {
  const rows = parseCsv(text);
  const masked: Record<PiiKind, number> = { 학생: 0, 학번: 0, 전화: 0, 메일: 0, 주민: 0 };
  if (rows.length === 0) return { csv: text, rows: 0, masked };
  const header = rows[0]!.map((h) => h.trim());
  const idx = (re: RegExp) => header.map((h, i) => (re.test(h) ? i : -1)).filter((i) => i >= 0);
  const nameCols = idx(COL.name);
  const idCols = idx(COL.id);
  const phoneCols = idx(COL.phone);
  const mailCols = idx(COL.mail);
  const rrnCols = idx(COL.rrn);

  // 1) 명부 등록 (이름·학번)
  for (const r of rows.slice(1)) {
    for (const c of nameCols) {
      const name = (r[c] ?? '').trim();
      if (name) vault.addName(name);
    }
    for (const c of idCols) {
      const id = (r[c] ?? '').trim();
      if (id) vault.addStudentId(id);
    }
  }
  // 2) 치환
  const body = rows.slice(1).map((r) =>
    r.map((cell, i) => {
      const v = cell.trim();
      if (!v) return cell;
      if (nameCols.includes(i)) {
        masked.학생++;
        return vault.tokenFor('학생', v);
      }
      if (idCols.includes(i)) {
        masked.학번++;
        return vault.tokenFor('학번', v);
      }
      if (phoneCols.includes(i)) {
        masked.전화++;
        return vault.tokenFor('전화', digits(v));
      }
      if (mailCols.includes(i)) {
        masked.메일++;
        return vault.tokenFor('메일', v.toLowerCase());
      }
      if (rrnCols.includes(i) && /\d{6}/.test(v)) {
        masked.주민++;
        return vault.tokenFor('주민', digits(v));
      }
      if (/^-?\d+(\.\d+)?$/.test(v)) return cell; // 숫자(점수 등)는 그대로
      const r = vault.deidentify(cell); // 비고 등 자유 서술 칸
      (Object.keys(masked) as PiiKind[]).forEach((k) => (masked[k] += r.counts[k]));
      return r.text;
    }),
  );
  return { csv: toCsv([header, ...body]), rows: body.length, masked };
}
