/**
 * Calendar export (.ics). Turns examinations, agenda items and reserved days into events
 * that Google Calendar, Apple Calendar or Outlook can import, with reminders attached, so
 * your phone reminds you even when this app is closed. No server, no account: a file.
 */
import type { Exam, MissionTask } from '../types/mission';

export interface CalendarInput {
  exams: Exam[];
  tasks: MissionTask[];
  blocked?: Record<string, string>;
  now?: Date;
}

/** RFC 5545 text escaping. */
export function escapeText(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

/** Folds a content line to 75 octets, continuation lines starting with a space. */
export function fold(line: string): string {
  const bytes = new TextEncoder().encode(line);
  if (bytes.length <= 75) return line;
  const parts: string[] = [];
  let cur = '';
  let curLen = 0;
  for (const ch of line) {
    const n = new TextEncoder().encode(ch).length;
    const limit = parts.length === 0 ? 75 : 74;
    if (curLen + n > limit) {
      parts.push(cur);
      cur = '';
      curLen = 0;
    }
    cur += ch;
    curLen += n;
  }
  parts.push(cur);
  return parts.join('\r\n ');
}

const compactDate = (iso: string) => iso.replace(/-/g, '');

function nextDay(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** "9:30 AM", "09:30", "14:00", "2pm" → [h, m]; null when there is no usable time. */
export function parseTime(t: string): [number, number] | null {
  const m = /^\s*(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?\s*$/i.exec(t || '');
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  const ap = m[3]?.toLowerCase().replace(/\./g, '');
  if (ap === 'pm' && h < 12) h += 12;
  if (ap === 'am' && h === 12) h = 0;
  if (h > 23 || min > 59) return null;
  return [h, min];
}

const pad = (n: number) => String(n).padStart(2, '0');

function stamp(d: Date): string {
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
}

function alarm(trigger: string, text: string): string[] {
  return ['BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${escapeText(text)}`, `TRIGGER:${trigger}`, 'END:VALARM'];
}

export function buildCalendar(input: CalendarInput): string {
  const dtstamp = stamp(input.now ?? new Date());
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Project Hail Mary//Study calendar//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:Project Hail Mary',
  ];

  for (const e of input.exams) {
    const time = parseTime(e.time);
    const title = `Examination: ${e.name}`;
    lines.push('BEGIN:VEVENT', `UID:exam-${compactDate(e.date)}@project-hail-mary`, `DTSTAMP:${dtstamp}`);
    if (time) {
      // floating local time: it happens at that clock time wherever you are
      const start = `${compactDate(e.date)}T${pad(time[0])}${pad(time[1])}00`;
      const endH = Math.min(23, time[0] + 3);
      lines.push(`DTSTART:${start}`, `DTEND:${compactDate(e.date)}T${pad(endH)}${pad(time[1])}00`);
      lines.push(...alarm('-PT2H', `${e.name} in two hours`));
    } else {
      lines.push(`DTSTART;VALUE=DATE:${compactDate(e.date)}`, `DTEND;VALUE=DATE:${compactDate(nextDay(e.date))}`);
    }
    lines.push(`SUMMARY:${escapeText(title)}`);
    if (e.course) lines.push(`DESCRIPTION:${escapeText(e.course)}`);
    lines.push(...alarm('-P1D', `${e.name} is tomorrow`));
    lines.push('END:VEVENT');
  }

  for (const t of input.tasks) {
    if (t.done) continue;
    lines.push(
      'BEGIN:VEVENT',
      `UID:task-${t.id}@project-hail-mary`,
      `DTSTAMP:${dtstamp}`,
      `DTSTART;VALUE=DATE:${compactDate(t.date)}`,
      `DTEND;VALUE=DATE:${compactDate(nextDay(t.date))}`,
      `SUMMARY:${escapeText(`Study: ${t.title}`)}`,
      `DESCRIPTION:${escapeText(`${t.subject ? `${t.subject} · ` : ''}about ${t.mins} minutes`)}`,
      'TRANSP:TRANSPARENT',
      // all-day: remind at 08:00 that morning
      ...alarm('PT8H', `Today: ${t.title}`),
      'END:VEVENT'
    );
  }

  for (const [date, label] of Object.entries(input.blocked ?? {})) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:reserved-${compactDate(date)}@project-hail-mary`,
      `DTSTAMP:${dtstamp}`,
      `DTSTART;VALUE=DATE:${compactDate(date)}`,
      `DTEND;VALUE=DATE:${compactDate(nextDay(date))}`,
      `SUMMARY:${escapeText(`Reserved: ${label}`)}`,
      'TRANSP:OPAQUE',
      'END:VEVENT'
    );
  }

  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}
