/**
 * 학사일정 → 캘린더 파일(.ics, iCalendar). 구글·네이버·아웃룩 캘린더에서 "가져오기"로 넣을 수 있다.
 * 하루 종일 일정(DATE)으로 만들고, 같은 일정은 UID가 같아 다시 가져와도 겹치지 않는다.
 */

export interface IcsEvent {
  /** YYYYMMDD */
  ymd: string;
  title: string;
  description?: string;
}

const escText = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

/** 75바이트 넘는 줄은 접는다 (RFC 5545) — 한글이 깨지지 않게 글자 단위로 자른다 */
function fold(line: string): string {
  const enc = new TextEncoder();
  const out: string[] = [];
  let cur = '';
  let bytes = 0;
  for (const ch of line) {
    const b = enc.encode(ch).length;
    if (bytes + b > (out.length ? 74 : 75)) {
      out.push(cur);
      cur = '';
      bytes = 0;
    }
    cur += ch;
    bytes += b;
  }
  out.push(cur);
  return out.join('\r\n ');
}

function nextDay(ymd: string): string {
  const d = new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8) + 1));
  return `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
}

/** 간단한 해시 (UID용) */
function hash(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}

export function eventsToIcs(events: IcsEvent[], calName: string, now = Date.now()): string {
  const stamp = new Date(now).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//modu-staffroom//KO', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', `X-WR-CALNAME:${escText(calName)}`];
  for (const e of events) {
    if (!/^\d{8}$/.test(e.ymd) || !e.title.trim()) continue;
    lines.push(
      'BEGIN:VEVENT',
      `UID:${e.ymd}-${hash(calName + e.title)}@modu-staffroom`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${e.ymd}`,
      `DTEND;VALUE=DATE:${nextDay(e.ymd)}`,
      `SUMMARY:${escText(e.title.trim().slice(0, 200))}`,
      ...(e.description ? [`DESCRIPTION:${escText(e.description.slice(0, 1000))}`] : []),
      'TRANSP:TRANSPARENT',
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}
