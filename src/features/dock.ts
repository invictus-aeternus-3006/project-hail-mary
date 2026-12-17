/**
 * Docking: moving your plan between laptop and phone with no server.
 *
 * A dock is a compressed snapshot of the plan (profile, examinations, agenda, reserved
 * days, preparation settings and focus sessions). It travels either
 *  - as a link inside a QR code, with the data in the link's #fragment, which browsers
 *    never send to any server: scan it with the phone's camera and the app merges it; or
 *  - as a small .hailmary file, shared however you like (Nearby Share, AirDrop, a chat).
 * Receiving a dock merges, never overwrites: newer edits win, nothing is lost.
 * Study files are not included; they stay in the folder you linked on each device.
 */
import type { Exam, MissionState, MissionTask, Profile, StudySession } from '../types/mission';

export interface DockPayload {
  v: 1;
  at: string;
  from: string;
  profile: Profile | null;
  exams: Exam[];
  tasks: MissionTask[];
  blocked: Record<string, string>;
  prepStart: string;
  dailyHours: number;
  sessions: StudySession[];
}

export interface MergeReport {
  added: number;
  updated: number;
}

export function makePayload(state: MissionState, sessions: StudySession[], from: string, now = new Date()): DockPayload {
  return {
    v: 1,
    at: now.toISOString(),
    from,
    profile: state.profile,
    exams: state.exams,
    // chat-sized fields are stripped to keep the code small
    tasks: state.tasks.map((t) => {
      const { resourceIds: _r, ...rest } = t;
      return rest;
    }),
    blocked: state.blocked ?? {},
    prepStart: state.prepStart,
    dailyHours: state.dailyHours,
    sessions,
  };
}

const examKey = (e: Exam) => `${e.date}|${e.name.trim().toLowerCase()}`;

/** Merges an incoming dock into local data. Pure: returns new objects and a count. */
export function mergeDock(
  state: MissionState,
  sessions: StudySession[],
  dock: DockPayload
): { state: MissionState; sessions: StudySession[]; report: MergeReport } {
  let added = 0;
  let updated = 0;

  // agenda: by id; the more recently edited copy wins; finished stays finished on a tie
  const tasks = new Map(state.tasks.map((t) => [t.id, t]));
  for (const inc of dock.tasks) {
    const cur = tasks.get(inc.id);
    if (!cur) {
      tasks.set(inc.id, inc);
      added++;
      continue;
    }
    const a = cur.updatedAt ?? '';
    const b = inc.updatedAt ?? '';
    if (b > a) {
      if (JSON.stringify({ ...inc, resourceIds: undefined }) !== JSON.stringify({ ...cur, resourceIds: undefined })) updated++;
      tasks.set(inc.id, { ...inc, resourceIds: cur.resourceIds });
    } else if (b === a && inc.done && !cur.done) {
      tasks.set(inc.id, { ...cur, done: true });
      updated++;
    }
  }

  // examinations: by date and name
  const exams = new Map(state.exams.map((e) => [examKey(e), e]));
  for (const inc of dock.exams) {
    const cur = exams.get(examKey(inc));
    if (!cur) added++;
    else if (cur.time !== inc.time || cur.course !== inc.course) updated++;
    exams.set(examKey(inc), cur ? { ...cur, time: inc.time || cur.time, course: inc.course || cur.course } : inc);
  }

  // reserved days: union, the incoming label wins
  const blocked = { ...(state.blocked ?? {}) };
  for (const [d, label] of Object.entries(dock.blocked ?? {})) {
    if (!(d in blocked)) added++;
    else if (blocked[d] !== label) updated++;
    blocked[d] = label;
  }

  // focus sessions: by id
  const ses = new Map(sessions.map((s) => [s.id, s]));
  for (const s of dock.sessions ?? []) {
    if (!ses.has(s.id)) {
      ses.set(s.id, s);
      added++;
    }
  }

  // profile: the newer one
  let profile = state.profile;
  if (dock.profile && (!profile || (dock.profile.updatedAt ?? '') > (profile.updatedAt ?? ''))) {
    profile = dock.profile;
  }

  return {
    state: {
      ...state,
      profile,
      tasks: [...tasks.values()].sort((x, y) => x.date.localeCompare(y.date)),
      exams: [...exams.values()].sort((x, y) => x.date.localeCompare(y.date)),
      blocked,
      prepStart: dock.prepStart || state.prepStart,
      dailyHours: dock.dailyHours || state.dailyHours,
    },
    sessions: [...ses.values()],
    report: { added, updated },
  };
}

// ---------- encoding ----------

function toBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(s: string): Uint8Array {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const res = new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(stream));
  return new Uint8Array(await res.arrayBuffer());
}

/** JSON → deflate → base64url. */
export async function encodeDock(p: DockPayload): Promise<string> {
  const raw = new TextEncoder().encode(JSON.stringify(p));
  return toBase64Url(await pipe(raw, new CompressionStream('deflate-raw')));
}

export async function decodeDock(s: string): Promise<DockPayload> {
  const json = new TextDecoder().decode(await pipe(fromBase64Url(s.trim()), new DecompressionStream('deflate-raw')));
  const p = JSON.parse(json) as DockPayload;
  if (p?.v !== 1 || !Array.isArray(p.tasks) || !Array.isArray(p.exams)) throw new Error('Not a dock from this app');
  return p;
}

/** The size of one QR frame's data, kept modest so a phone camera reads it off a screen. */
export const QR_CHUNK = 1100;

/** Splits encoded data into QR-sized parts: `id.i.n.data`. */
export function splitParts(encoded: string, id: string, size = QR_CHUNK): string[] {
  const n = Math.max(1, Math.ceil(encoded.length / size));
  return Array.from({ length: n }, (_, i) => `${id}.${i + 1}.${n}.${encoded.slice(i * size, (i + 1) * size)}`);
}

export interface Part {
  id: string;
  i: number;
  n: number;
  data: string;
}

export function parsePart(s: string): Part | null {
  const m = /^([a-z0-9]{4,12})\.(\d{1,3})\.(\d{1,3})\.([A-Za-z0-9_-]*)$/.exec(s);
  if (!m) return null;
  const i = Number(m[2]);
  const n = Number(m[3]);
  if (i < 1 || i > n) return null;
  return { id: m[1], i, n, data: m[4] };
}

/** Joins collected parts once all have arrived; null while some are missing. */
export function joinParts(parts: Part[]): string | null {
  if (!parts.length) return null;
  const n = parts[0].n;
  const byIndex = new Map(parts.filter((p) => p.id === parts[0].id && p.n === n).map((p) => [p.i, p.data]));
  if (byIndex.size < n) return null;
  return Array.from({ length: n }, (_, k) => byIndex.get(k + 1)).join('');
}
