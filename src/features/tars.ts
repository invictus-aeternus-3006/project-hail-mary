import type { MissionState } from '../types/mission';
import { formatDisplayDate, toIsoDate } from '../utils/dates';

export type TarsPosture = 'idle' | 'walking' | 'briefing' | 'speaking' | 'transform';

export type ScreenId =
  | 'control'
  | 'calendar'
  | 'archive'
  | 'log'
  | 'music'
  | 'systems';

export interface TarsController {
  setPosture: (posture: TarsPosture, durationMs?: number) => void;
  destroy: () => void;
}

/**
 * Generates the articulated 4-segment industrial TARS SVG markup.
 * Strictly minimalist, 4 rectangular monoliths with mechanical joints,
 * dark brushed metallic plates, and a subtle backlit telemetry slit.
 * No face, no eyes, no humanoid limbs.
 */
export function renderTarsSvg(instanceId = 'dock'): string {
  return `
<svg class="tars-svg" viewBox="0 0 120 156" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <defs>
    <linearGradient id="tarsMetalA-${instanceId}" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#3c4047"/>
      <stop offset="42%" stop-color="#22252b"/>
      <stop offset="100%" stop-color="#131519"/>
    </linearGradient>
    <linearGradient id="tarsMetalB-${instanceId}" x1="1" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#484d56"/>
      <stop offset="50%" stop-color="#282c33"/>
      <stop offset="100%" stop-color="#17191e"/>
    </linearGradient>
    <linearGradient id="tarsBevel-${instanceId}" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="rgba(255,220,170,0.22)"/>
      <stop offset="100%" stop-color="rgba(255,255,255,0.03)"/>
    </linearGradient>
  </defs>

  <!-- Ground contact shadow -->
  <ellipse class="tars-shadow" cx="60" cy="146" rx="34" ry="5" fill="rgba(0,0,0,0.55)"/>

  <!-- Segment 0 (Left outer monolith) -->
  <g class="tars-seg" data-seg="0">
    <rect x="18" y="16" width="18" height="122" rx="1.5" fill="url(#tarsMetalA-${instanceId})" stroke="#555b66" stroke-width="0.9"/>
    <rect x="19" y="17" width="16" height="120" rx="1" fill="none" stroke="url(#tarsBevel-${instanceId})" stroke-width="0.7"/>
    <line x1="20" y1="48" x2="34" y2="48" stroke="#0d0e11" stroke-width="1.2"/>
    <line x1="20" y1="98" x2="34" y2="98" stroke="#0d0e11" stroke-width="1.2"/>
    <circle cx="27" cy="24" r="1.2" fill="#6b7280"/>
    <circle cx="27" cy="130" r="1.2" fill="#6b7280"/>
    <!-- Mechanical joint pin -->
    <rect x="35" y="64" width="4" height="14" rx="0.8" fill="#15171c" stroke="#4b515b" stroke-width="0.6"/>
  </g>

  <!-- Segment 1 (Left inner torso monolith with telemetry slit) -->
  <g class="tars-seg" data-seg="1">
    <rect x="39" y="12" width="20" height="126" rx="1.5" fill="url(#tarsMetalB-${instanceId})" stroke="#636975" stroke-width="0.95"/>
    <rect x="40" y="13" width="18" height="124" rx="1" fill="none" stroke="url(#tarsBevel-${instanceId})" stroke-width="0.7"/>
    <!-- Recessed instrument bay -->
    <rect x="42" y="26" width="14" height="16" rx="1" fill="#0d0f12" stroke="#393e47" stroke-width="0.7"/>
    <!-- Amber telemetry slit (NOT eyes) -->
    <rect class="tars-telemetry-bar" x="44" y="31" width="10" height="2.2" rx="0.6" fill="#e59a3c"/>
    <rect class="tars-telemetry-sub" x="44" y="36" width="6" height="1.4" rx="0.5" fill="#9ca3af"/>
    <line x1="41" y1="54" x2="57" y2="54" stroke="#0d0e11" stroke-width="1.2"/>
    <line x1="41" y1="102" x2="57" y2="102" stroke="#0d0e11" stroke-width="1.2"/>
    <!-- Center spine hinge -->
    <rect x="58" y="60" width="4" height="22" rx="0.8" fill="#14161b" stroke="#525864" stroke-width="0.7"/>
  </g>

  <!-- Segment 2 (Right inner torso monolith) -->
  <g class="tars-seg" data-seg="2">
    <rect x="61" y="12" width="20" height="126" rx="1.5" fill="url(#tarsMetalA-${instanceId})" stroke="#636975" stroke-width="0.95"/>
    <rect x="62" y="13" width="18" height="124" rx="1" fill="none" stroke="url(#tarsBevel-${instanceId})" stroke-width="0.7"/>
    <rect x="64" y="26" width="14" height="16" rx="1" fill="#0d0f12" stroke="#393e47" stroke-width="0.7"/>
    <line x1="66" y1="32" x2="76" y2="32" stroke="#4b5563" stroke-width="1.2"/>
    <line x1="66" y1="36" x2="73" y2="36" stroke="#374151" stroke-width="1.2"/>
    <line x1="63" y1="54" x2="79" y2="54" stroke="#0d0e11" stroke-width="1.2"/>
    <line x1="63" y1="102" x2="79" y2="102" stroke="#0d0e11" stroke-width="1.2"/>
    <!-- Mechanical joint pin -->
    <rect x="80" y="64" width="4" height="14" rx="0.8" fill="#15171c" stroke="#4b515b" stroke-width="0.6"/>
  </g>

  <!-- Segment 3 (Right outer monolith) -->
  <g class="tars-seg" data-seg="3">
    <rect x="84" y="16" width="18" height="122" rx="1.5" fill="url(#tarsMetalB-${instanceId})" stroke="#555b66" stroke-width="0.9"/>
    <rect x="85" y="17" width="16" height="120" rx="1" fill="none" stroke="url(#tarsBevel-${instanceId})" stroke-width="0.7"/>
    <line x1="86" y1="48" x2="100" y2="48" stroke="#0d0e11" stroke-width="1.2"/>
    <line x1="86" y1="98" x2="100" y2="98" stroke="#0d0e11" stroke-width="1.2"/>
    <circle cx="93" cy="24" r="1.2" fill="#6b7280"/>
    <circle cx="93" cy="130" r="1.2" fill="#6b7280"/>
  </g>
</svg>`;
}

/**
 * Drives smooth, deliberate mechanical articulation of the 4 TARS segments.
 */
export function mountTarsAnimator(
  container: HTMLElement,
  reducedMotion: boolean
): TarsController {
  let rafId = 0;
  let destroyed = false;
  let currentPosture: TarsPosture = 'idle';
  let postureUntil = 0;
  const start = performance.now();

  const segs = Array.from(container.querySelectorAll<SVGGElement>('.tars-seg'));
  const bar = container.querySelector<SVGRectElement>('.tars-telemetry-bar');

  const applyPosture = (now: number) => {
    if (destroyed) return;
    if (postureUntil > 0 && now > postureUntil) {
      currentPosture = 'idle';
      postureUntil = 0;
    }

    const t = (now - start) / 1000;

    if (reducedMotion || segs.length < 4) {
      segs.forEach((s) => s.setAttribute('transform', ''));
      return;
    }

    // Articulation kinematics per posture
    segs.forEach((seg, i) => {
      let tx = 0;
      let ty = 0;
      let rot = 0;
      const cx = 27 + i * 22;
      const cy = 78;

      if (currentPosture === 'idle') {
        // Subtle hydraulic poise & alternating outer-block balance
        const phase = t * 0.9 + i * 0.65;
        ty = Math.sin(phase) * (i === 0 || i === 3 ? 1.4 : 0.7);
        rot = Math.sin(t * 0.45 + i * 0.4) * (i === 0 ? -0.7 : i === 3 ? 0.7 : 0.25);
      } else if (currentPosture === 'walking') {
        // Signature 4-monolith alternating gait
        const gait = t * 3.6;
        const pairA = i === 0 || i === 2 ? 1 : -1;
        ty = Math.sin(gait + (pairA > 0 ? 0 : Math.PI)) * 4.5;
        tx = Math.cos(gait + (pairA > 0 ? 0 : Math.PI)) * 1.4;
        rot = Math.sin(gait + (pairA > 0 ? 0 : Math.PI)) * 3.8 * pairA;
      } else if (currentPosture === 'speaking') {
        // Crisp inner-segment modulation while communicating
        const pulse = Math.sin(t * 7.5 + i * 0.9);
        ty = (i === 1 || i === 2 ? pulse * 1.6 : pulse * 0.6);
        rot = (i === 0 ? -1.4 : i === 3 ? 1.4 : pulse * 0.6);
      } else if (currentPosture === 'briefing') {
        // Formal upright alignment with subtle forward lean
        ty = Math.sin(t * 1.8 + i * 0.3) * 0.9;
        rot = (i - 1.5) * 0.55;
      } else if (currentPosture === 'transform') {
        // Mechanical fan-out reconfiguration
        const fan = Math.sin(t * 4.2);
        tx = (i - 1.5) * (2.6 + Math.abs(fan) * 1.8);
        ty = (i === 0 || i === 3 ? -3.5 : 1.5);
        rot = (i - 1.5) * 4.2;
      }

      seg.setAttribute(
        'transform',
        `translate(${tx.toFixed(2)} ${ty.toFixed(2)}) rotate(${rot.toFixed(2)} ${cx} ${cy})`
      );
    });

    if (bar) {
      const opacity =
        currentPosture === 'speaking'
          ? 0.55 + 0.45 * Math.abs(Math.sin(t * 9.0))
          : currentPosture === 'briefing'
            ? 0.95
            : 0.72 + 0.22 * Math.sin(t * 2.2);
      bar.setAttribute('opacity', opacity.toFixed(2));
    }

    rafId = requestAnimationFrame(applyPosture);
  };

  if (!reducedMotion) {
    rafId = requestAnimationFrame(applyPosture);
  }

  return {
    setPosture: (posture: TarsPosture, durationMs = 0) => {
      currentPosture = posture;
      postureUntil = durationMs > 0 ? performance.now() + durationMs : 0;
      container.dataset.posture = posture;
      if (reducedMotion) applyPosture(performance.now());
    },
    destroy: () => {
      destroyed = true;
      cancelAnimationFrame(rafId);
    },
  };
}

/**
 * Generates TARS's returning-user welcome & contextual mission briefing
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
      'Telemetry is currently clear: no exams or study objectives are logged yet. Open Calendar to plot your exam dates or Mission Log to add your first objective.'
    );
    if (humour >= 50) {
      parts.push('I promise not to judge an empty flight plan — at least for the first five minutes.');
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
    parts.push(`All ${todayTasks.length} objective${todayTasks.length === 1 ? '' : 's'} for today are cleared.`);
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
        return 'Mission Control is online. Add an exam or objective to begin tracking.';
      }
      return `Mission Control ready: ${todayPending} pending today, ${upcomingExams} upcoming exam${upcomingExams === 1 ? '' : 's'}.`;
    case 'calendar':
      return upcomingExams > 0
        ? `${upcomingExams} upcoming exam milestone${upcomingExams === 1 ? '' : 's'} plotted on the mission calendar.`
        : 'Calendar ready. Select any date to schedule an exam or review tasks.';
    case 'archive':
      return 'Mission Archive bay open. Upload study files locally or open PDFs with dedicated reading telemetry.';
    case 'log':
      return totalTasks > 0
        ? `Mission Log active: ${doneTasks} of ${totalTasks} objectives cleared.`
        : 'Mission Log active. No study objectives recorded yet.';
    case 'music':
      return 'Audio deck standing by. Local tracks play offline; Spotify launches externally.';
    case 'systems':
      return 'Systems & Sync bay ready. Local IndexedDB vault, backups, and device pairing controls available.';
  }
}

/**
 * Generates TARS's response to user queries using real local state and configurable humour/honesty.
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

  if (q.includes('humour') || q.includes('humor') || q.includes('joke')) {
    return `Humour setting is currently at ${humour}%, honesty at ${honesty}%. Adjust either slider in this console whenever you want less sarcasm and more telemetry.`;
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
      ? 'Today’s scheduled objectives are clear. You can review Mission Log or upload revision material in Mission Archive.'
      : 'No objectives are logged yet. Add a task in Mission Log or schedule an exam in Calendar to build today’s brief.';
  }

  if (q.includes('ready') || q.includes('readiness') || q.includes('progress') || q.includes('status')) {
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
    return `Recovery plan: ${overdue.length} overdue objective(s) detected, starting with "${overdue[0].title}". Clear one short block first, or reschedule remaining items in Mission Log.`;
  }

  if (q.includes('exam') || q.includes('calendar') || q.includes('schedule')) {
    if (upcomingExams.length === 0) {
      return 'No upcoming exams are currently saved in Calendar.';
    }
    return upcomingExams
      .slice(0, 4)
      .map((e) => `${e.name} — ${formatDisplayDate(e.date)}${e.time ? ` (${e.time})` : ''}`)
      .join(' | ');
  }

  return `${buildReturningBriefing(state, now)} Ask about today's focus, readiness, exams, or overdue recovery.`;
}
