/**
 * The companion's spoken lines. Every answer is derived from real local state.
 * Commands (block, add, open, play…) are parsed in commands.ts; this covers
 * briefings and questions. (File name kept for existing imports and tests.)
 */
import type { MissionState } from '../types/mission';
import { formatDisplayDate, toIsoDate } from '../utils/dates';

export type ScreenId = 'control' | 'calendar' | 'archive' | 'log' | 'music' | 'systems';

const MORALE_LINES = [
  "Morale check: I calculated the odds of you finishing today's plan. I'm withholding them until you start.",
  "Good news: coffee is not a study technique. Bad news: I can't stop you.",
  "I was going to tell you a joke about procrastination. I'll tell you later.",
  'My humour circuits are warm. Your revision notes are cold. One of us should fix that.',
  'Reminder: the exam does not grade on vibes. I checked.',
];

/** Detects navigation intent ("take me to calendar") and returns the target screen. */
export function detectNavigation(query: string): ScreenId | null {
  const q = query.toLowerCase();
  if (!/(go|take|open|show|navigate|switch|jump)/.test(q)) return null;
  if (q.includes('calendar')) return 'calendar';
  if (q.includes('archive') || q.includes('pdf') || q.includes('files')) return 'archive';
  if (q.includes('log') || q.includes('history')) return 'log';
  if (q.includes('music') || q.includes('audio')) return 'music';
  if (q.includes('system') || q.includes('settings') || q.includes('sync') || q.includes('backup')) return 'systems';
  if (q.includes('control') || q.includes('home') || q.includes('dashboard')) return 'control';
  return null;
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

function duration(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (!h) return `${m} minutes`;
  return m ? `${h} h ${m} min` : `${plural(h, 'hour')}`;
}

function daysBetween(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86400000);
}

export type DayPart = 'night' | 'morning' | 'afternoon' | 'evening';

export function dayPart(now: Date): DayPart {
  const h = now.getHours();
  if (h < 5) return 'night';
  if (h < 12) return 'morning';
  if (h < 18) return 'afternoon';
  return h >= 23 ? 'night' : 'evening';
}

/** The small hours still belong to the day you are finishing. */
function studyDay(now: Date): Date {
  return now.getHours() < 5 ? new Date(now.getTime() - 6 * 3600000) : now;
}

/**
 * Where carry over moves unfinished work: in the evening (and the small hours) to the
 * next study day; earlier in the day, what is overdue comes into today.
 */
export function carryOverDate(now: Date): string {
  const p = dayPart(now);
  const day = new Date(studyDay(now));
  if (p === 'evening' || p === 'night') day.setDate(day.getDate() + 1);
  return toIsoDate(day);
}

/**
 * His welcome, shaped by the time of day: a plan in the morning, a check-in in the
 * afternoon, a review and a look at tomorrow in the evening. Everything comes from
 * what is actually stored; nothing is invented.
 */
export function buildReturningBriefing(
  state: MissionState,
  now: Date = new Date(),
  sessions: Array<{ date: string; mins: number }> = []
): string {
  const name = state.profile?.name ?? 'there';
  const day = studyDay(now);
  const today = toIsoDate(day);
  const tomorrowDate = new Date(day);
  tomorrowDate.setDate(day.getDate() + 1);
  const tomorrow = toIsoDate(tomorrowDate);
  const part = dayPart(now);
  const todayTasks = state.tasks.filter((t) => t.date === today);
  const todayLeft = todayTasks.filter((t) => !t.done);
  const overdue = state.tasks.filter((t) => !t.done && t.date < today);
  const tomorrowTasks = state.tasks.filter((t) => t.date === tomorrow && !t.done);
  const focused = sessions.filter((s) => s.date === today).reduce((a, s) => a + (s.mins || 0), 0);
  const next = state.exams.filter((e) => e.date >= today).sort((a, b) => a.date.localeCompare(b.date))[0];
  const humour = state.tarsHumour ?? 65;

  const hello =
    part === 'morning' ? `Good morning, ${name}.` : part === 'afternoon' ? `Good afternoon, ${name}.` : part === 'evening' ? `Good evening, ${name}.` : `Still awake, ${name}?`;
  const parts: string[] = [hello];

  if (state.tasks.length === 0 && state.exams.length === 0) {
    parts.push('Your sky is empty: no examinations or agenda are planned yet. Tell me an exam date, like “my maths exam is on 22 dec”, or paste your study plan and I will reserve the days.');
    if (humour >= 50) parts.push('I promise not to judge an empty plan. For the first five minutes.');
    return parts.join(' ');
  }

  if (next) {
    const d = daysBetween(today, next.date);
    if (d === 0) parts.push(`${next.name} is today${next.time ? `, at ${next.time}` : ''}. You know more than you think.`);
    else if (d === 1) parts.push(`${next.name} is tomorrow${next.time ? ` at ${next.time}` : ''}.`);
    else parts.push(`${next.name} is in ${d} days, on ${formatDisplayDate(next.date)}.`);
  }

  if (part === 'morning') {
    if (todayLeft.length) {
      const mins = todayLeft.reduce((a, t) => a + (t.mins || 0), 0);
      parts.push(`Today holds ${plural(todayLeft.length, 'item')}, about ${duration(mins)}. Begin with ${todayLeft[0].title}.`);
    } else if (todayTasks.length) {
      parts.push('Everything for today is already done. Impressive, and slightly suspicious.');
    } else {
      parts.push('Nothing is planned for today: a good day to review what you know.');
    }
    if (overdue.length) parts.push(`${plural(overdue.length, 'item')} from earlier ${overdue.length === 1 ? 'is' : 'are'} still waiting. Say carry over and I will move ${overdue.length === 1 ? 'it' : 'them'} to today.`);
  } else if (part === 'afternoon') {
    if (todayTasks.length) {
      parts.push(`So far today: ${todayTasks.length - todayLeft.length} of ${todayTasks.length} done${focused ? `, and ${duration(focused)} of focus` : ''}.`);
      if (todayLeft.length) parts.push(`Next: ${todayLeft[0].title}.`);
    } else {
      parts.push(focused ? `${duration(focused)} of focus so far today.` : 'Nothing is planned for today.');
    }
    if (overdue.length) parts.push(`${plural(overdue.length, 'item')} from earlier ${overdue.length === 1 ? 'is' : 'are'} overdue; say carry over to bring ${overdue.length === 1 ? 'it' : 'them'} into today.`);
  } else {
    // the evening review
    if (todayTasks.length || focused) {
      const doneToday = todayTasks.length - todayLeft.length;
      const bits = [todayTasks.length && `you finished ${doneToday} of ${todayTasks.length}`, focused && `focused for ${duration(focused)}`].filter(Boolean);
      parts.push(`Today ${bits.join(' and ')}.`);
    }
    const unfinished = todayLeft.length + overdue.length;
    if (unfinished) parts.push(`${plural(unfinished, 'item')} left unfinished. Say carry over and I will move ${unfinished === 1 ? 'it' : 'them'} to tomorrow.`);
    if (tomorrowTasks.length) parts.push(`Tomorrow: ${plural(tomorrowTasks.length, 'item')}, beginning with ${tomorrowTasks[0].title}.`);
    parts.push(part === 'night' ? 'Sleep is part of revision. Rest well.' : 'Rest well tonight.');
  }

  return parts.join(' ');
}

/**
 * Generates screen-aware status lines from real application state.
 */
export function buildScreenStatus(
  screen: ScreenId,
  state: MissionState,
  now: Date = new Date()
): string {
  const today = toIsoDate(now);
  const todayPending = state.tasks.filter((t) => t.date === today && !t.done).length;
  const upcomingExams = state.exams.filter((e) => e.date >= today).length;
  const totalTasks = state.tasks.length;
  const doneTasks = state.tasks.filter((t) => t.done).length;

  switch (screen) {
    case 'control':
      if (totalTasks === 0 && upcomingExams === 0) {
        return 'Nothing on today yet. Tell me what to add, or start the timer.';
      }
      return `${todayPending} pending today, ${upcomingExams} upcoming exam${upcomingExams === 1 ? '' : 's'}.`;
    case 'calendar':
      return upcomingExams > 0
        ? `${plural(upcomingExams, 'examination')} ahead. Tell me which days to reserve.`
        : 'Pick a day to add an exam, or tell me which dates to block.';
    case 'archive':
      return 'Your study files. Say “open” and a file name and I will find it for you.';
    case 'log':
      return totalTasks > 0
        ? `${doneTasks} of ${totalTasks} complete.`
        : 'Nothing is planned yet, so there is nothing to measure.';
    case 'music':
      return 'Tell me what to play. Local tracks play offline; Spotify plays on your account.';
    case 'systems':
      return 'Profile, backups, and my humour and honesty dials.';
  }
}

/**
 * His answers to questions, from real local state and the humour and honesty dials.
 */
export function answerTarsQuery(
  query: string,
  state: MissionState,
  now: Date = new Date()
): string {
  const q = query.trim().toLowerCase();
  const today = toIsoDate(now);
  const todayPending = state.tasks.filter((t) => t.date === today && !t.done);
  const overdue = state.tasks.filter((t) => !t.done && t.date < today);
  const upcomingExams = state.exams
    .filter((e) => e.date >= today)
    .sort((a, b) => a.date.localeCompare(b.date));
  const done = state.tasks.filter((t) => t.done).length;
  const total = state.tasks.length;
  const pct = total ? Math.round((done / total) * 100) : 0;
  const humour = state.tarsHumour ?? 65;
  const honesty = state.tarsHonesty ?? 90;

  if (q.includes('joke') || q.includes('morale') || q.includes('funny')) {
    if (humour < 25) {
      return `Humour is set to ${humour}%. Morale support is limited to: steady blocks work. Start one.`;
    }
    return MORALE_LINES[Math.floor(now.getTime() / 1000) % MORALE_LINES.length];
  }

  if (q.includes('humour') || q.includes('humor')) {
    return `Humour is at ${humour}%, honesty at ${honesty}%. Both dials are in Settings if you want less sarcasm.`;
  }

  if (q.includes('today') || q.includes('focus') || q.includes('brief')) {
    if (todayPending.length > 0) {
      const list = todayPending
        .slice(0, 3)
        .map((t) => `${t.title} (${t.subject}, ${t.mins}m)`)
        .join('; ');
      return `For today: ${list}.${overdue.length > 0 ? ` ${plural(overdue.length, 'earlier item')} also wait${overdue.length === 1 ? 's' : ''} for you.` : ''}`;
    }
    if (overdue.length > 0) {
      return `Nothing new is planned for today, but ${plural(overdue.length, 'earlier item')} ${overdue.length === 1 ? 'is' : 'are'} still waiting. ${overdue[0].title} would be a fine place to begin.`;
    }
    return total > 0
      ? 'Today’s agenda is clear. Choose something from Progress, or tell me what to add.'
      : 'Your agenda is empty. Tell me something, like “add revise Laplace tomorrow”.';
  }

  if (/\b(?:ready|readiness|progress|status|preparation|prep|how am i doing|how'?s it going|on track)\b/.test(q)) {
    if (total === 0 && upcomingExams.length === 0) {
      return 'There is nothing to measure yet: no examinations or agenda are planned.';
    }
    const nextExam = upcomingExams[0];
    const examPart = nextExam
      ? `Next: ${nextExam.name} on ${formatDisplayDate(nextExam.date)}.`
      : 'No examinations ahead.';
    const honestyNote =
      honesty >= 80 && pct < 40 && total > 0
        ? ' In honesty: completion is still below 40%, so steady daily sessions matter now.'
        : '';
    return `You are ${pct}% through your agenda (${done} of ${total} complete). ${examPart}${honestyNote}`;
  }

  if (q.includes('recover') || q.includes('overdue') || q.includes('behind') || q.includes('miss')) {
    if (overdue.length === 0) {
      return 'Nothing is overdue. You are exactly where you should be.';
    }
    return `${plural(overdue.length, 'item')} ${overdue.length === 1 ? 'is' : 'are'} overdue, beginning with ${overdue[0].title}. Finish one short session first, or say carry over to move ${overdue.length === 1 ? 'it' : 'them'}.`;
  }

  if (q.includes('exam') || q.includes('calendar') || q.includes('schedule')) {
    if (upcomingExams.length === 0) {
      return 'No examinations are planned yet. Tell me one, like “my DSP exam is on 22 dec”.';
    }
    return upcomingExams
      .slice(0, 4)
      .map((e) => `${e.name} — ${formatDisplayDate(e.date)}${e.time ? ` (${e.time})` : ''}`)
      .join(' | ');
  }

  return `I didn't catch a command in that. ${buildReturningBriefing(state, now)} Say help to hear what I understand.`;
}
