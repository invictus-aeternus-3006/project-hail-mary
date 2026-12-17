/**
 * The companion's built-in command parser. Fully offline, rule-based, no AI:
 * plain sentences in, one structured command out. Pure functions only, so
 * every rule is covered by tests; main.ts carries the commands out.
 */
import type { ScreenId } from './tars';

export type Command =
  | { kind: 'nav'; page: ScreenId | null }
  | { kind: 'block'; dates: string[]; label: string }
  | { kind: 'unblock'; dates: string[] }
  | { kind: 'plan'; items: PlanItem[] }
  | { kind: 'addTask'; title: string; date: string; mins: number }
  | { kind: 'exam'; name: string; date: string; time: string }
  | { kind: 'open'; query: string }
  | { kind: 'play'; query: string }
  | { kind: 'noise'; color: 'brown' | 'white' | 'pink' | 'rain' }
  | { kind: 'media'; action: 'pause' | 'next' | 'previous' | 'resume' }
  | { kind: 'timerStart'; subject: string; mins: number }
  | { kind: 'timerPause' }
  | { kind: 'timerStop' }
  | { kind: 'done'; query: string }
  | { kind: 'due'; from: string; to: string; label: string }
  | { kind: 'undo' }
  | { kind: 'help' }
  | { kind: 'calendar' }
  | { kind: 'dock' }
  | { kind: 'carryOver' }
  | { kind: 'rename'; name: string }
  | { kind: 'tour' }
  | { kind: 'chat'; text: string };

export interface PlanItem {
  date: string;
  title: string;
}

/* ------------------------------------------------------------------ dates */

const MONTHS: Record<string, number> = {
  jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2, apr: 3, april: 3, may: 4, jun: 5, june: 5,
  jul: 6, july: 6, aug: 7, august: 7, sep: 8, sept: 8, september: 8, oct: 9, october: 9,
  nov: 10, november: 10, dec: 11, december: 11,
};
const MONTH_RE = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const ORD = '(?:st|nd|rd|th)?';
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const WD_RE = '(sun(?:day)?|mon(?:day)?|tue(?:s|sday)?|wed(?:nesday)?|thu(?:rs|rsday)?|fri(?:day)?|sat(?:urday)?)';
const RANGE_SEP = '\\s*(?:-|–|—|to|till|until|thru|through)\\s*';

export function iso(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}
function addDays(d: Date, n: number): Date {
  const x = startOfDay(d);
  x.setDate(x.getDate() + n);
  return x;
}

/** A day and month without a year: this year, unless that was more than a month ago. */
function resolveDayMonth(day: number, month: number, now: Date, year?: number): string | null {
  if (day < 1 || day > 31 || month < 0 || month > 11) return null;
  let y = year ?? now.getFullYear();
  let d = new Date(y, month, day);
  if (d.getMonth() !== month) return null;
  if (year === undefined && d.getTime() < addDays(now, -31).getTime()) {
    y += 1;
    d = new Date(y, month, day);
  }
  return iso(d);
}

function weekdayIndex(word: string): number {
  return WEEKDAYS.findIndex((w) => w.startsWith(word.slice(0, 3)));
}

interface DateHit {
  iso: string;
  start: number;
  end: number;
}

/** Every single date mentioned in the text, in order. */
export function findDates(text: string, now: Date): DateHit[] {
  const t = text.toLowerCase();
  const hits: DateHit[] = [];
  const taken = (s: number, e: number) => hits.some((h) => s < h.end && e > h.start);
  const push = (isoDate: string | null, s: number, e: number) => {
    if (isoDate && !taken(s, e)) hits.push({ iso: isoDate, start: s, end: e });
  };
  const scan = (re: RegExp, fn: (m: RegExpExecArray) => string | null) => {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(t))) push(fn(m), m.index, m.index + m[0].length);
  };

  scan(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (m) => resolveDayMonth(+m[3], +m[2] - 1, now, +m[1]));
  scan(new RegExp(`\\b(\\d{1,2})${ORD}\\s*(?:of\\s+)?${MONTH_RE}\\b(?:\\s+(\\d{4}))?`, 'g'), (m) =>
    resolveDayMonth(+m[1], MONTHS[m[2]], now, m[3] ? +m[3] : undefined)
  );
  scan(new RegExp(`\\b${MONTH_RE}\\s+(\\d{1,2})${ORD}\\b(?:,?\\s+(\\d{4}))?`, 'g'), (m) =>
    resolveDayMonth(+m[2], MONTHS[m[1]], now, m[3] ? +m[3] : undefined)
  );
  scan(/\b(\d{1,2})[/.](\d{1,2})(?:[/.](\d{2,4}))?\b/g, (m) => {
    const y = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : undefined;
    return resolveDayMonth(+m[1], +m[2] - 1, now, y); // day first, as written in India
  });
  scan(/\bday after tomorrow\b/g, () => iso(addDays(now, 2)));
  scan(/\b(?:tomorrow|tmrw|tmr|tomorow)\b/g, () => iso(addDays(now, 1)));
  scan(/\b(?:today|tonight)\b/g, () => iso(startOfDay(now)));
  scan(/\bin (\d{1,2}) days?\b/g, (m) => iso(addDays(now, +m[1])));
  scan(new RegExp(`\\b(next|this|coming)?\\s*${WD_RE}\\b`, 'g'), (m) => {
    const target = weekdayIndex(m[2]);
    if (target < 0) return null;
    let diff = (target - now.getDay() + 7) % 7;
    if (m[1] === 'next' && diff === 0) diff = 7;
    return iso(addDays(now, diff));
  });
  // a bare ordinal like "the 23rd": this month, or next month if it has passed
  scan(/\b(?:the\s+)?(\d{1,2})(st|nd|rd|th)\b/g, (m) => {
    const day = +m[1];
    let d = new Date(now.getFullYear(), now.getMonth(), day);
    if (d.getTime() < startOfDay(now).getTime()) d = new Date(now.getFullYear(), now.getMonth() + 1, day);
    return d.getDate() === day ? iso(d) : null;
  });

  return hits.sort((a, b) => a.start - b.start);
}

function expand(from: string, to: string): string[] {
  const out: string[] = [];
  const [a, b] = from <= to ? [from, to] : [to, from];
  const d = new Date(`${a}T00:00:00`);
  for (let i = 0; i < 92; i++) {
    const s = iso(d);
    if (s > b) break;
    out.push(s);
    d.setDate(d.getDate() + 1);
  }
  return out;
}

export interface DateSpan {
  dates: string[];
  /** character ranges in the text that described the dates */
  spans: Array<[number, number]>;
}

/** All the days a sentence refers to: ranges, lists, single dates, "this weekend"… */
export function parseDays(text: string, now: Date): DateSpan | null {
  const t = text.toLowerCase();

  // "20-24 dec", "20th to 24th december"
  let m = new RegExp(`\\b(\\d{1,2})${ORD}${RANGE_SEP}(\\d{1,2})${ORD}\\s*(?:of\\s+)?${MONTH_RE}\\b`).exec(t);
  if (m) {
    const a = resolveDayMonth(+m[1], MONTHS[m[3]], now);
    const b = resolveDayMonth(+m[2], MONTHS[m[3]], now);
    if (a && b) return { dates: expand(a, b), spans: [[m.index, m.index + m[0].length]] };
  }
  // "dec 20-24"
  m = new RegExp(`\\b${MONTH_RE}\\s+(\\d{1,2})${ORD}${RANGE_SEP}(\\d{1,2})${ORD}\\b`).exec(t);
  if (m) {
    const a = resolveDayMonth(+m[2], MONTHS[m[1]], now);
    const b = resolveDayMonth(+m[3], MONTHS[m[1]], now);
    if (a && b) return { dates: expand(a, b), spans: [[m.index, m.index + m[0].length]] };
  }
  // "20, 22 and 24 dec"
  m = new RegExp(`\\b((?:\\d{1,2}${ORD}\\s*(?:,|and|&)\\s*)+\\d{1,2}${ORD})\\s*(?:of\\s+)?${MONTH_RE}\\b`).exec(t);
  if (m) {
    const days = m[1].match(/\d{1,2}/g) ?? [];
    const dates = days.map((d) => resolveDayMonth(+d, MONTHS[m![2]], now)).filter((x): x is string => !!x);
    if (dates.length) return { dates: [...new Set(dates)].sort(), spans: [[m.index, m.index + m[0].length]] };
  }
  // named spans
  const named: Array<[RegExp, () => [string, string]]> = [
    [/\bthis weekend\b|\bweekend\b/, () => {
      const sat = addDays(now, (6 - now.getDay() + 7) % 7);
      return [iso(sat), iso(addDays(sat, 1))];
    }],
    [/\bnext week\b/, () => {
      const mon = addDays(now, ((1 - now.getDay() + 7) % 7) || 7);
      return [iso(mon), iso(addDays(mon, 6))];
    }],
    [/\bthis week\b/, () => [iso(now), iso(addDays(now, (7 - now.getDay()) % 7))]],
  ];
  for (const [re, fn] of named) {
    const n = re.exec(t);
    if (n) {
      const [a, b] = fn();
      return { dates: expand(a, b), spans: [[n.index, n.index + n[0].length]] };
    }
  }

  const hits = findDates(text, now);
  if (!hits.length) return null;
  // two dates joined by "to / till / -" make a range
  if (hits.length >= 2) {
    const between = t.slice(hits[0].end, hits[1].start);
    if (/^\s*(?:-|–|—|to|till|until|thru|through)\s*$/.test(between)) {
      const fromWord = /\bfrom\s*$/.exec(t.slice(0, hits[0].start));
      return {
        dates: expand(hits[0].iso, hits[1].iso),
        spans: [[fromWord ? fromWord.index : hits[0].start, hits[1].end]],
      };
    }
  }
  return { dates: [...new Set(hits.map((h) => h.iso))].sort(), spans: hits.map((h) => [h.start, h.end]) };
}

/** The text with the date phrases cut out and tidied. */
function withoutSpans(text: string, spans: Array<[number, number]>): string {
  let out = text;
  for (const [s, e] of [...spans].sort((a, b) => b[0] - a[0])) out = `${out.slice(0, s)} ${out.slice(e)}`;
  return tidy(out);
}
function tidy(s: string): string {
  return s
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/^[\s,.;:–—-]+|[\s,.;:–—-]+$/g, '')
    .replace(/\b(?:on|by|for|from|to|till|until|at|the|this|next|of|in)\s*$/i, '')
    .replace(/^(?:on|by|for|from|to|the)\s+/i, '')
    .trim();
}

/* ------------------------------------------------------------------ misc parts */

/** "45 min", "2 hours", "1.5h", "90m" → minutes. */
export function parseMinutes(text: string): { mins: number; span: [number, number] } | null {
  const m = /\b(\d+(?:\.\d+)?)\s*(hours?|hrs?|h|minutes?|mins?|m)\b/i.exec(text);
  if (!m) return null;
  const n = parseFloat(m[1]);
  const mins = /^h/i.test(m[2]) ? Math.round(n * 60) : Math.round(n);
  if (!mins || mins > 16 * 60) return null;
  return { mins, span: [m.index, m.index + m[0].length] };
}

function parseTime(text: string): { time: string; span: [number, number] } | null {
  let m = /\b(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i.exec(text);
  if (m) {
    const time = `${+m[1]}:${m[2] ?? '00'} ${m[3].toUpperCase()}`;
    return { time, span: [m.index, m.index + m[0].length] };
  }
  m = /\bat\s+(\d{1,2}):(\d{2})\b/i.exec(text);
  if (m) {
    const h = +m[1];
    const time = `${h % 12 || 12}:${m[2]} ${h < 12 ? 'AM' : 'PM'}`;
    return { time, span: [m.index, m.index + m[0].length] };
  }
  return null;
}

const PAGE_WORDS: Array<[RegExp, ScreenId]> = [
  [/^(?:today|mission control|control|dashboard|timer|study timer)$/, 'control'],
  [/^(?:plan|calendar|schedule|route|my plan|my calendar)$/, 'calendar'],
  [/^(?:files|archive|mission archive|vault|folder|my files|documents)$/, 'archive'],
  [/^(?:progress|log|mission log|history|stats|tasks|objectives)$/, 'log'],
  [/^(?:music|spotify|audio|songs|player)$/, 'music'],
  [/^(?:systems|system|settings|backup|profile|sync|preferences)$/, 'systems'],
];
export function pageFor(word: string): ScreenId | null {
  const w = word.toLowerCase().replace(/^(?:the|my)\s+/, '').replace(/\s+(?:page|screen|tab)$/, '').trim();
  for (const [re, page] of PAGE_WORDS) if (re.test(w)) return page;
  return null;
}

/* ------------------------------------------------------------------ the parser */

export function parseCommand(input: string, now: Date = new Date()): Command | null {
  const raw = input.trim();
  if (!raw) return null;
  const t = raw.toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, ' ').replace(/[.!]+$/, '');

  // a pasted study plan: several lines that each carry a date
  const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length >= 2) {
    const items: PlanItem[] = [];
    for (const line of lines) {
      const span = parseDays(line, now);
      if (!span) continue;
      const title = withoutSpans(line, span.spans).replace(/^[-*•\d.)\s]+/, '').replace(/^[:–—-]\s*/, '');
      if (!title || /^(?:study plan|plan|block these dates|my plan)\b/i.test(title)) continue;
      for (const date of span.dates) items.push({ date, title });
    }
    if (items.length >= 2) return { kind: 'plan', items };
  }

  if (/^(?:undo|revert|take that back|cancel that|undo that)\b/.test(t)) return { kind: 'undo' };
  if (/^(?:help|commands|what can you do|what do you understand|how do i use you)\b/.test(t)) return { kind: 'help' };
  {
    const rn = /^(?:(?:i(?:'ll| will) )?call you|your name is|i(?:'ll| will) name you|rename you(?: to)?|you(?:'re| are) (?:called|named)|change your name to)\s+(.{1,20})$/i.exec(raw.trim());
    if (rn) return { kind: 'rename', name: rn[1].replace(/[.!?]+$/, '').trim() };
  }
  if (/^(?:show me around|(?:give me |take me on |start )?(?:a |the )?tour|how does this (?:app )?work|walk me through(?: it| everything)?)$/.test(t)) return { kind: 'tour' };
  if (/^(?:carry (?:it |them |everything |the rest )?over|carry (?:it |them )?forward|move (?:the )?(?:unfinished|rest|leftovers?|what'?s left)(?: ones?| items?| tasks?)?(?: to tomorrow| over)?|roll (?:it |them )?over)$/.test(t)) return { kind: 'carryOver' };
  if (/^(?:dock|sync|connect|pair|send (?:it |this |my plan |everything )?to)(?: (?:with |to )?(?:my )?(?:phone|mobile|laptop|other device))?$|^(?:dock|sync) (?:my )?(?:phone|plan)$/.test(t)) return { kind: 'dock' };
  if (/^(?:export|send|add|put|sync)(?: (?:everything|all|it|this|them|my (?:exams?|plan|agenda|schedule)|the (?:exams?|plan|agenda|schedule)))? (?:to|in|into|on)? ?(?:my |the )?(?:phone'?s? )?(?:calendar|reminders)$|^(?:export|download) (?:the |my )?(?:calendar|ics|reminders)(?: file)?$|^(?:calendar export|remind me on my phone)$/.test(t)) return { kind: 'calendar' };
  if (/^(?:back|close|go back|home|go home|close (?:this|it)|nevermind|never mind)$/.test(t)) return { kind: 'nav', page: null };

  // noise
  const noise = /\b(brown|white|pink)\s+noise\b|\b(rain)(?:\s+sounds?)?\b/.exec(t);
  if (noise && /\b(?:play|put on|start|turn on|some)\b/.test(t)) {
    return { kind: 'noise', color: (noise[1] || noise[2]) as 'brown' | 'white' | 'pink' | 'rain' };
  }

  // timer
  if (/\b(?:pause|hold)\b.*\btimer\b|^pause (?:studying|study)$/.test(t)) return { kind: 'timerPause' };
  if (/\b(?:stop|end|save|finish)\b.*\b(?:timer|session|studying)\b|^i'?m done studying\b/.test(t)) return { kind: 'timerStop' };
  const laterDate = findDates(t, now).some((h) => h.iso !== iso(now));
  if (!laterDate && /\b(?:start|begin|run)\b.*\b(?:timer|session|studying|focus)\b|^(?:study|focus on|let'?s study)\b/.test(t)) {
    const dur = parseMinutes(t);
    let rest = dur ? withoutSpans(t, [dur.span]) : t;
    rest = rest
      .replace(/\b(?:start|begin|run|a|the|my|study|studying|timer|session|focus(?: on)?|let'?s|please|now|clock)\b/g, ' ')
      .replace(/\b(?:for|on)\b/g, ' ');
    return { kind: 'timerStart', subject: titleCase(tidy(rest)), mins: dur?.mins ?? 0 };
  }

  // block / unblock days
  if (/\b(?:unblock|free up|clear|unreserve|release)\b/.test(t)) {
    const span = parseDays(t, now);
    if (span) return { kind: 'unblock', dates: span.dates };
  }
  const busy = /\b(?:i'?m|i am|i'll be)\s+(?:busy|away|off|unavailable|travelling|traveling|out)\b/.test(t);
  if (/\b(?:block|reserve|hold|keep|lock)\b/.test(t) || busy) {
    const span = parseDays(t, now);
    if (span) {
      const forPart = /\bfor\s+(.+)$/.exec(withoutSpans(t, span.spans));
      const label = busy ? 'Unavailable' : forPart ? titleCase(tidy(forPart[1])) : 'Study';
      return { kind: 'block', dates: span.dates, label: label || 'Study' };
    }
  }

  // exams
  if (/\bexams?\b/.test(t) && !/^(?:when|what|which|how|show|list)\b/.test(t)) {
    const span = parseDays(raw, now);
    if (span) {
      const time = parseTime(raw);
      const spans = [...span.spans, ...(time ? [time.span] : [])];
      const name = withoutSpans(raw, spans)
        .replace(/\b(?:add|my|an?|the|is|are|on|have|has|got|i|schedule|set|save|exam|exams|paper|it's|its|at)\b/gi, ' ');
      return { kind: 'exam', name: titleCase(tidy(name)) || 'Exam', date: span.dates[0], time: time?.time ?? '' };
    }
  }

  // music
  let m = /^(?:pause|stop)(?: the)?(?: music| song| playback| spotify)?$/.exec(t);
  if (m) return { kind: 'media', action: 'pause' };
  if (/^(?:next|skip)(?: song| track| this)?$/.test(t)) return { kind: 'media', action: 'next' };
  if (/^(?:previous|prev|back one|last)(?: song| track)?$/.test(t)) return { kind: 'media', action: 'previous' };
  if (/^(?:resume|play|unpause|continue)(?: the)?(?: music| song| playback)?$/.test(t)) return { kind: 'media', action: 'resume' };
  m = /^(?:play|put on|queue up|can you play|could you play)\s+(.+)$/.exec(t);
  if (m) {
    const q = tidy(m[1].replace(/\b(?:on spotify|for me|please|some|the song|song)\b/g, ' '));
    if (q) return { kind: 'play', query: q };
  }

  // what's due
  if (/\b(?:what'?s|what is|whats|anything)\b.*\b(?:due|on|planned|scheduled|left|pending)\b|\bwhat do i have\b|\bagenda\b/.test(t)) {
    const span = parseDays(t, now);
    const dates = span?.dates ?? [iso(now)];
    const label = span ? (span.dates.length > 1 ? `${span.dates.length} days` : '') : 'today';
    return { kind: 'due', from: dates[0], to: dates[dates.length - 1], label };
  }

  // open: a page, or a file by name
  m = /^(?:open|show|show me|go to|take me to|read|find|pull up|bring up)\s+(.+)$/.exec(t);
  if (m) {
    const page = pageFor(m[1]);
    if (page) return { kind: 'nav', page };
    const q = tidy(m[1].replace(/\b(?:the|my|file|pdf|notes? on|please)\b/g, ' '));
    if (q) return { kind: 'open', query: q };
  }
  const bare = pageFor(t);
  if (bare) return { kind: 'nav', page: bare };

  // mark done
  m = /^(?:mark|tick off|check off|complete|finished|i finished|i've finished|done with|i'm done with|i completed)\s+(.+?)(?:\s+(?:as\s+)?(?:done|complete|completed|finished))?$/.exec(t);
  if (m) return { kind: 'done', query: tidy(m[1]) };

  // add a task
  m = /^(?:add|remind me to|todo|to-do|to do|new task|task|schedule|plan to|i need to|i have to)\s*:?\s+(.+)$/.exec(t);
  if (m) {
    const body = raw.slice(raw.length - m[1].length);
    const span = parseDays(body, now);
    const dur = parseMinutes(body);
    const spans: Array<[number, number]> = [...(span?.spans ?? []), ...(dur ? [dur.span] : [])];
    const title = withoutSpans(body, spans).replace(/\b(?:to my list|to the list|as a task|task)\b/gi, ' ');
    const clean = tidy(title);
    if (clean) {
      return { kind: 'addTask', title: clean.charAt(0).toUpperCase() + clean.slice(1), date: span?.dates[0] ?? iso(now), mins: dur?.mins ?? 45 };
    }
  }

  return { kind: 'chat', text: raw };
}

function titleCase(s: string): string {
  return s.replace(/\b([a-z])/g, (c) => c.toUpperCase());
}

/* ------------------------------------------------------------------ fuzzy matching */

function tokens(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/\.[a-z0-9]{2,5}$/, '')
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1 || /\d/.test(w));
}

/** How well a name matches a spoken query (0 = not at all). */
export function matchScore(query: string, name: string): number {
  const q = tokens(query);
  if (!q.length) return 0;
  const n = tokens(name);
  const flat = n.join(' ');
  let score = 0;
  for (const w of q) {
    if (n.includes(w)) score += 3;
    else if (n.some((x) => x.startsWith(w) || w.startsWith(x) && x.length > 2)) score += 2;
    else if (flat.includes(w)) score += 1;
    else score -= 1;
  }
  if (flat.includes(q.join(' '))) score += 2;
  return score > 0 ? score / (q.length * 3 + 2) : 0;
}

/** Best matches first; only items that actually match. */
export function rankMatches<T>(query: string, items: readonly T[], text: (x: T) => string, min = 0.34): T[] {
  return items
    .map((x) => ({ x, s: matchScore(query, text(x)) }))
    .filter((r) => r.s >= min)
    .sort((a, b) => b.s - a.s)
    .map((r) => r.x);
}

/** What he can do, in his own words. */
export const HELP_LINES = [
  'Reserve days: “reserve 20–24 dec for maths”, “I’m busy on friday”, “free up 22 dec”.',
  'Paste a study plan with one date per line and I’ll put every line on the calendar.',
  'Tasks: “add revise Laplace tomorrow 90 min”, “mark Laplace done”, “what’s due this week”.',
  'Exams: “my DSP exam is on 22 dec at 9:30 am”.',
  'Files: “open signals notes”. Music: “play interstellar main theme”, “play rain”, “pause”, “next”.',
  'Reminders: “add everything to my calendar” gives you a file for Google, Apple or Outlook Calendar.',
  'Evenings: “carry over” moves what is unfinished to tomorrow; in the morning it brings what is overdue into today.',
  'Him: “call you Orion” renames me; “show me around” replays the tour.',
  'Phone: “dock my phone” shows a code your phone’s camera can scan to carry your plan across.',
  'Timer: “start timer for maths 45 min”, “pause timer”, “save timer”.',
  'Screens: “plan”, “files”, “progress”… and “undo” reverses my last change.',
];
