import { describe, expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import {
  clearAllMissionData,
  LEGACY_STORAGE_KEY,
  loadMissionState,
  migrateLegacyLocalStorage,
  openDatabase,
  saveMissionState,
  STORES,
} from '../src/storage/db';
import type { MissionState } from '../src/types/mission';

function createMemoryStorage(initial: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
  };
}

describe('IndexedDB schema and legacy localStorage migration', () => {
  it('creates all required object stores on openDatabase', async () => {
    const idb = new IDBFactory();
    const db = await openDatabase(idb);

    for (const storeName of Object.values(STORES)) {
      expect(db.objectStoreNames.contains(storeName)).toBe(true);
    }
    db.close();
  });

  it('safely migrates project-blackhole-v1 localStorage data without data loss', async () => {
    const legacyPayload = {
      profile: { name: 'NOVA_07', branch: 'Electronics & Communication Engineering' },
      exams: [
        {
          date: '2026-12-22',
          name: 'Linear Algebra & Data Foundations',
          course: 'B.Tech ECE',
          time: '9:30 AM',
        },
      ],
      tasks: [
        {
          id: 'c-101',
          title: 'Solve 15 eigenvalue problems',
          subject: 'LADF',
          date: '2026-12-13',
          stage: 'Exploration',
          mins: 60,
          done: true,
          generated: false,
        },
      ],
      protocol: 'custom',
      prepStart: '2026-12-14',
      dailyHours: 8,
      integrations: { calendar: true, ai: false, reminders: true },
    };

    const storage = createMemoryStorage({
      [LEGACY_STORAGE_KEY]: JSON.stringify(legacyPayload),
    });
    const idb = new IDBFactory();
    const db = await openDatabase(idb);

    const result = await migrateLegacyLocalStorage(db, storage);
    expect(result.migrated).toBe(true);
    expect(result.hadProfile).toBe(true);
    expect(result.examsMigrated).toBe(1);
    expect(result.tasksMigrated).toBe(1);

    // Legacy localStorage is preserved as a non-destructive safety copy
    expect(storage.getItem(LEGACY_STORAGE_KEY)).not.toBeNull();

    const loaded = await loadMissionState(db);
    expect(loaded.profile?.name).toBe('NOVA_07');
    expect(loaded.profile?.branch).toBe('Electronics & Communication Engineering');
    expect(loaded.exams).toHaveLength(1);
    expect(loaded.exams[0].name).toBe('Linear Algebra & Data Foundations');
    expect(loaded.tasks).toHaveLength(1);
    expect(loaded.tasks[0].done).toBe(true);
    expect(loaded.protocol).toBe('custom');
    expect(loaded.prepStart).toBe('2026-12-14');
    expect(loaded.dailyHours).toBe(8);
    expect(loaded.integrations).toEqual({ calendar: true, ai: false, reminders: true });

    // Running migration a second time is idempotent
    const secondRun = await migrateLegacyLocalStorage(db, storage);
    expect(secondRun.migrated).toBe(false);

    db.close();
  });

  it('handles corrupted legacy JSON without throwing', async () => {
    const storage = createMemoryStorage({
      [LEGACY_STORAGE_KEY]: '{invalid-json',
    });
    const idb = new IDBFactory();
    const db = await openDatabase(idb);

    const result = await migrateLegacyLocalStorage(db, storage);
    expect(result.migrated).toBe(false);

    const loaded = await loadMissionState(db);
    expect(loaded.profile).toBeNull();
    expect(loaded.exams).toEqual([]);
    expect(loaded.tasks).toEqual([]);
    db.close();
  });

  it('persists and reloads state via saveMissionState and clears on reset', async () => {
    const idb = new IDBFactory();
    const db = await openDatabase(idb);
    const storage = createMemoryStorage({ [LEGACY_STORAGE_KEY]: '{}' });

    const nextState: MissionState = {
      profile: { name: 'WATNEY_1', branch: 'Mechanical Engineering' },
      exams: [{ date: '2026-12-24', name: 'Thermodynamics', course: 'ME', time: '09:30 AM' }],
      tasks: [
        {
          id: 't-1',
          title: 'Review Rankine cycle',
          subject: 'Thermodynamics',
          date: '2026-12-15',
          stage: 'Systems Testing',
          mins: 45,
          done: false,
          generated: false,
        },
      ],
      protocol: 'default',
      prepStart: '2026-12-13',
      dailyHours: 7,
      integrations: { calendar: false, ai: true, reminders: false },
      chat: [],
    };

    await saveMissionState(db, nextState);
    const reloaded = await loadMissionState(db);
    expect(reloaded.profile?.name).toBe('WATNEY_1');
    expect(reloaded.exams).toHaveLength(1);
    expect(reloaded.tasks).toHaveLength(1);

    await clearAllMissionData(db, storage);
    const cleared = await loadMissionState(db);
    expect(cleared.profile).toBeNull();
    expect(cleared.exams).toEqual([]);
    expect(cleared.tasks).toEqual([]);
    expect(storage.getItem(LEGACY_STORAGE_KEY)).toBeNull();

    db.close();
  });
});
