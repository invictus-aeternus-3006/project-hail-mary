import type { LegacyStateV1, MissionState, Exam, MissionTask } from '../types/mission';

export const DB_NAME = 'project-hail-mary-db';
export const DB_VERSION = 1;
export const LEGACY_STORAGE_KEY = 'project-blackhole-v1';

export const STORES = {
  META: 'meta',
  PROFILE: 'profile',
  SETTINGS: 'settings',
  EXAMS: 'exams',
  TASKS: 'tasks',
  CHAT: 'chat',
  ARCHIVE_META: 'archiveMeta',
  ARCHIVE_BLOBS: 'archiveBlobs',
  SESSIONS: 'sessions',
  NOTES: 'notes',
  SYNC_LOG: 'syncLog',
} as const;

export function defaultState(): MissionState {
  return {
    profile: null,
    exams: [],
    tasks: [],
    protocol: 'default',
    prepStart: '2026-12-13',
    dailyHours: 6,
    integrations: { calendar: false, ai: true, reminders: false },
    chat: [],
    tarsIntroCompleted: false,
    tarsHumour: 65,
    tarsHonesty: 90,
  };
}

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

export function openDatabase(idbFactory: IDBFactory = indexedDB): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = idbFactory.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;

      if (!db.objectStoreNames.contains(STORES.META)) {
        db.createObjectStore(STORES.META, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(STORES.PROFILE)) {
        db.createObjectStore(STORES.PROFILE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.SETTINGS)) {
        db.createObjectStore(STORES.SETTINGS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.EXAMS)) {
        db.createObjectStore(STORES.EXAMS, { keyPath: 'date' });
      }
      if (!db.objectStoreNames.contains(STORES.TASKS)) {
        const tasks = db.createObjectStore(STORES.TASKS, { keyPath: 'id' });
        tasks.createIndex('by_date', 'date', { unique: false });
        tasks.createIndex('by_subject', 'subject', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORES.CHAT)) {
        db.createObjectStore(STORES.CHAT, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.ARCHIVE_META)) {
        const meta = db.createObjectStore(STORES.ARCHIVE_META, { keyPath: 'id' });
        meta.createIndex('by_subject', 'subject', { unique: false });
        meta.createIndex('by_mimeType', 'mimeType', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORES.ARCHIVE_BLOBS)) {
        db.createObjectStore(STORES.ARCHIVE_BLOBS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.SESSIONS)) {
        const sessions = db.createObjectStore(STORES.SESSIONS, { keyPath: 'id' });
        sessions.createIndex('by_date', 'date', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORES.NOTES)) {
        const notes = db.createObjectStore(STORES.NOTES, { keyPath: 'id' });
        notes.createIndex('by_date', 'date', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORES.SYNC_LOG)) {
        db.createObjectStore(STORES.SYNC_LOG, { keyPath: 'id' });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Failed to open IndexedDB'));
  });
}

export interface MigrationResult {
  migrated: boolean;
  examsMigrated: number;
  tasksMigrated: number;
  hadProfile: boolean;
}

export async function migrateLegacyLocalStorage(
  db: IDBDatabase,
  storage: Pick<Storage, 'getItem'> | undefined = typeof localStorage !== 'undefined' ? localStorage : undefined
): Promise<MigrationResult> {
  if (!storage) {
    return { migrated: false, examsMigrated: 0, tasksMigrated: 0, hadProfile: false };
  }

  const raw = storage.getItem(LEGACY_STORAGE_KEY);
  if (!raw) {
    return { migrated: false, examsMigrated: 0, tasksMigrated: 0, hadProfile: false };
  }

  const checkTx = db.transaction([STORES.META, STORES.PROFILE, STORES.EXAMS, STORES.TASKS], 'readonly');
  const existingMigration = await reqToPromise(checkTx.objectStore(STORES.META).get('legacy_v1_migrated'));
  const existingProfile = await reqToPromise(checkTx.objectStore(STORES.PROFILE).get('primary'));
  const existingExamsCount = await reqToPromise(checkTx.objectStore(STORES.EXAMS).count());
  const existingTasksCount = await reqToPromise(checkTx.objectStore(STORES.TASKS).count());
  await txDone(checkTx);

  const dbHasData = Boolean(existingProfile) || existingExamsCount > 0 || existingTasksCount > 0;
  if (existingMigration && dbHasData) {
    return { migrated: false, examsMigrated: 0, tasksMigrated: 0, hadProfile: false };
  }

  let parsed: LegacyStateV1;
  try {
    parsed = JSON.parse(raw) as LegacyStateV1;
  } catch {
    return { migrated: false, examsMigrated: 0, tasksMigrated: 0, hadProfile: false };
  }

  const nowIso = new Date().toISOString();
  const tx = db.transaction(
    [STORES.META, STORES.PROFILE, STORES.SETTINGS, STORES.EXAMS, STORES.TASKS],
    'readwrite'
  );

  let hadProfile = false;
  if (parsed.profile && parsed.profile.name && parsed.profile.branch) {
    hadProfile = true;
    tx.objectStore(STORES.PROFILE).put({
      id: 'primary',
      name: parsed.profile.name,
      branch: parsed.profile.branch,
      updatedAt: nowIso,
    });
  }

  tx.objectStore(STORES.SETTINGS).put({
    id: 'app',
    protocol: parsed.protocol === 'custom' ? 'custom' : 'default',
    prepStart: parsed.prepStart || '2026-12-13',
    dailyHours: typeof parsed.dailyHours === 'number' ? parsed.dailyHours : 6,
    integrations: {
      calendar: Boolean(parsed.integrations?.calendar),
      ai: parsed.integrations?.ai !== undefined ? Boolean(parsed.integrations.ai) : true,
      reminders: Boolean(parsed.integrations?.reminders),
    },
    updatedAt: nowIso,
  });

  const exams = Array.isArray(parsed.exams) ? parsed.exams : [];
  for (const exam of exams) {
    if (!exam || !exam.date || !exam.name) continue;
    const normalized: Exam = {
      date: String(exam.date),
      name: String(exam.name),
      course: String(exam.course ?? ''),
      time: String(exam.time ?? ''),
    };
    tx.objectStore(STORES.EXAMS).put(normalized);
  }

  const tasks = Array.isArray(parsed.tasks) ? parsed.tasks : [];
  for (const task of tasks) {
    if (!task || !task.id || !task.title) continue;
    const normalized: MissionTask = {
      id: String(task.id),
      title: String(task.title),
      subject: String(task.subject ?? 'General'),
      date: String(task.date ?? '2026-12-13'),
      stage: String(task.stage ?? 'Custom'),
      mins: typeof task.mins === 'number' ? task.mins : 45,
      done: Boolean(task.done),
      generated: Boolean(task.generated),
      updatedAt: nowIso,
    };
    tx.objectStore(STORES.TASKS).put(normalized);
  }

  tx.objectStore(STORES.META).put({
    key: 'legacy_v1_migrated',
    migratedAt: nowIso,
    examsMigrated: exams.length,
    tasksMigrated: tasks.length,
    hadProfile,
  });

  await txDone(tx);
  return {
    migrated: true,
    examsMigrated: exams.length,
    tasksMigrated: tasks.length,
    hadProfile,
  };
}

export async function loadMissionState(db: IDBDatabase): Promise<MissionState> {
  const base = defaultState();
  const tx = db.transaction(
    [STORES.PROFILE, STORES.SETTINGS, STORES.EXAMS, STORES.TASKS, STORES.CHAT],
    'readonly'
  );

  const profileRow = (await reqToPromise(tx.objectStore(STORES.PROFILE).get('primary'))) as
    | { id: string; name: string; branch: string; updatedAt?: string }
    | undefined;
  const settingsRow = (await reqToPromise(tx.objectStore(STORES.SETTINGS).get('app'))) as
    | {
        id: string;
        protocol: 'default' | 'custom';
        prepStart: string;
        dailyHours: number;
        integrations: MissionState['integrations'];
        tarsIntroCompleted?: boolean;
        companionName?: string;
        tourDone?: boolean;
        tarsHumour?: number;
        tarsHonesty?: number;
        dayMaterials?: Record<string, string[]>;
        blocked?: Record<string, string>;
      }
    | undefined;
  const exams = (await reqToPromise(tx.objectStore(STORES.EXAMS).getAll())) as Exam[];
  const tasks = (await reqToPromise(tx.objectStore(STORES.TASKS).getAll())) as MissionTask[];
  const chat = (await reqToPromise(tx.objectStore(STORES.CHAT).getAll())) as MissionState['chat'];

  await txDone(tx);

  return {
    profile: profileRow
      ? { name: profileRow.name, branch: profileRow.branch, updatedAt: profileRow.updatedAt }
      : null,
    exams: exams ?? [],
    tasks: tasks ?? [],
    protocol: settingsRow?.protocol ?? base.protocol,
    prepStart: settingsRow?.prepStart ?? base.prepStart,
    dailyHours: settingsRow?.dailyHours ?? base.dailyHours,
    integrations: settingsRow?.integrations ?? base.integrations,
    chat: chat ?? [],
    tarsIntroCompleted: settingsRow?.tarsIntroCompleted ?? false,
    companionName: typeof settingsRow?.companionName === 'string' ? settingsRow.companionName : undefined,
    // anyone who already met him before the tour existed has had their welcome
    tourDone: settingsRow?.tourDone ?? false,
    tarsHumour: typeof settingsRow?.tarsHumour === 'number' ? settingsRow.tarsHumour : 65,
    tarsHonesty: typeof settingsRow?.tarsHonesty === 'number' ? settingsRow.tarsHonesty : 90,
    dayMaterials: settingsRow?.dayMaterials ?? {},
    blocked: settingsRow?.blocked ?? {},
  };
}

export async function saveMissionState(db: IDBDatabase, state: MissionState): Promise<void> {
  const nowIso = new Date().toISOString();
  const tx = db.transaction(
    [STORES.PROFILE, STORES.SETTINGS, STORES.EXAMS, STORES.TASKS, STORES.CHAT],
    'readwrite'
  );

  const profileStore = tx.objectStore(STORES.PROFILE);
  profileStore.clear();
  if (state.profile) {
    profileStore.put({
      id: 'primary',
      name: state.profile.name,
      branch: state.profile.branch,
      updatedAt: nowIso,
    });
  }

  tx.objectStore(STORES.SETTINGS).put({
    id: 'app',
    protocol: state.protocol,
    prepStart: state.prepStart,
    dailyHours: state.dailyHours,
    integrations: state.integrations,
    tarsIntroCompleted: Boolean(state.tarsIntroCompleted),
    companionName: state.companionName?.trim() || undefined,
    tourDone: Boolean(state.tourDone),
    tarsHumour: typeof state.tarsHumour === 'number' ? state.tarsHumour : 65,
    tarsHonesty: typeof state.tarsHonesty === 'number' ? state.tarsHonesty : 90,
    dayMaterials: state.dayMaterials ?? {},
    blocked: state.blocked ?? {},
    updatedAt: nowIso,
  });

  const examStore = tx.objectStore(STORES.EXAMS);
  examStore.clear();
  for (const exam of state.exams) {
    examStore.put(exam);
  }

  const taskStore = tx.objectStore(STORES.TASKS);
  taskStore.clear();
  for (const task of state.tasks) {
    taskStore.put(task);
  }

  const chatStore = tx.objectStore(STORES.CHAT);
  chatStore.clear();
  for (const msg of state.chat) {
    chatStore.put(msg);
  }

  await txDone(tx);
}

export async function clearAllMissionData(
  db: IDBDatabase,
  storage: Pick<Storage, 'removeItem'> | undefined = typeof localStorage !== 'undefined' ? localStorage : undefined
): Promise<void> {
  const storeNames = Object.values(STORES);
  const tx = db.transaction(storeNames, 'readwrite');
  for (const name of storeNames) {
    tx.objectStore(name).clear();
  }
  await txDone(tx);
  storage?.removeItem(LEGACY_STORAGE_KEY);
}
