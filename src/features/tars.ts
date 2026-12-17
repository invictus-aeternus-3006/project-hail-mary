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

/**
 * Generates ATLAS's returning-user welcome & contextual mission briefing
 * strictly from actual stored application state (never invents tasks or exams).
 */
export function buildReturningBriefing(state: MissionState, now: Date = new Date()): string {
  const callsign = state.profile?.name ?? 'Specialist';
  const today = toIsoDate(now);
  const todayTasks = state.tasks.filter((t) => t.date === today);
  const todayPending = todayTasks.filter((t) => !t.done);
  const overdue = state.tasks.filter((t) => !t.done && t.date < today);
  const upcomingExams = state.exams
    .filter((e) => e.date >= today)
    .sort((a, b) => a.date.localeCompare(b.date));
  const doneCount = state.tasks.filter((t) => t.done).length;
  const totalCount = state.tasks.length;
  const humour = state.tarsHumour ?? 65;

  const parts: string[] = [`Welcome back, ${callsign}.`];

  if (totalCount === 0 && state.exams.length === 0) {
    parts.push(
      'Your sky is empty: no exams or study objectives are logged yet. Tell me an exam date, like “my maths exam is on 22 dec”, or paste your study plan and I will block the days.'
    );
    if (humour >= 50) {
      parts.push('I promise not to judge an empty plan. For the first five minutes.');
    }
    return parts.join(' ');
  }

  if (upcomingExams.length > 0) {
    const next = upcomingExams[0];
    parts.push(`Next milestone: ${next.name} on ${formatDisplayDate(next.date)}.`);
  } else {
    parts.push('No upcoming exam dates are currently scheduled.');
  }

  if (todayPending.length > 0) {
    parts.push(
      `Today's plan has ${todayPending.length} pending objective${todayPending.length === 1 ? '' : 's'} (${todayTasks.length - todayPending.length} cleared).`
    );
  } else if (todayTasks.length > 0) {
    parts.push(todayTasks.length === 1 ? "Today's objective is cleared." : `All ${todayTasks.length} objectives for today are cleared.`);
  } else {
    parts.push('No objectives are scheduled specifically for today.');
  }

  if (overdue.length > 0) {
    parts.push(`${overdue.length} earlier objective${overdue.length === 1 ? '' : 's'} remain${overdue.length === 1 ? 's' : ''} overdue.`);
  }

  if (totalCount > 0) {
    const pct = Math.round((doneCount / totalCount) * 100);
    parts.push(`Overall completion stands at ${pct}% (${doneCount}/${totalCount}).`);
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
        ? `${upcomingExams} upcoming exam milestone${upcomingExams === 1 ? '' : 's'} on your plan. Tell me which days to block.`
        : 'Pick a day to add an exam, or tell me which dates to block.';
    case 'archive':
      return 'Your study files. Say “open” and a file name and I will find it for you.';
    case 'log':
      return totalTasks > 0
        ? `${doneTasks} of ${totalTasks} objectives cleared.`
        : 'No objectives recorded yet, so there is nothing to measure.';
    case 'music':
      return 'Tell me what to play. Local tracks play offline; Spotify plays on your account.';
    case 'systems':
      return 'Profile, backups, and my humour and honesty dials.';
  }
}

/**
 * Generates ATLAS's response to user queries using real local state and configurable humour/honesty.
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
      return `Priority focus for today: ${list}. ${
        overdue.length > 0 ? `Note: ${overdue.length} overdue item(s) also need attention.` : ''
      }`.trim();
    }
    if (overdue.length > 0) {
      return `Nothing new is scheduled for today, but ${overdue.length} earlier objective(s) are still pending. Clearing "${overdue[0].title}" is the logical next step.`;
    }
    return total > 0
      ? 'Today’s objectives are clear. Pick something from Progress, or tell me what to add.'
      : 'No objectives are logged yet. Tell me one, like “add revise Laplace tomorrow”.';
  }

  if (/\b(?:ready|readiness|progress|status|preparation|prep|how am i doing|how'?s it going|on track)\b/.test(q)) {
    if (total === 0 && upcomingExams.length === 0) {
      return 'Readiness cannot be calculated yet — no exams or objectives are stored locally.';
    }
    const nextExam = upcomingExams[0];
    const examPart = nextExam
      ? `Next exam: ${nextExam.name} on ${formatDisplayDate(nextExam.date)}.`
      : 'No upcoming exams scheduled.';
    const honestyNote =
      honesty >= 80 && pct < 40 && total > 0
        ? ' Honesty check: completion is still below 40%, so steady daily blocks are needed.'
        : '';
    return `Mission readiness is at ${pct}% (${done}/${total} objectives cleared). ${examPart}${honestyNote}`;
  }

  if (q.includes('recover') || q.includes('overdue') || q.includes('behind') || q.includes('miss')) {
    if (overdue.length === 0) {
      return 'Zero overdue objectives on record. Trajectory is clean.';
    }
    return `Recovery plan: ${overdue.length} overdue objective(s), starting with "${overdue[0].title}". Clear one short block first, or reschedule the rest in Progress.`;
  }

  if (q.includes('exam') || q.includes('calendar') || q.includes('schedule')) {
    if (upcomingExams.length === 0) {
      return 'No upcoming exams are saved yet. Tell me one, like “my DSP exam is on 22 dec”.';
    }
    return upcomingExams
      .slice(0, 4)
      .map((e) => `${e.name} — ${formatDisplayDate(e.date)}${e.time ? ` (${e.time})` : ''}`)
      .join(' | ');
  }

  return `I didn't catch a command in that. ${buildReturningBriefing(state, now)} Say help to hear what I understand.`;
}
