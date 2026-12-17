import './styles/fonts.css';
import './styles/intro.css';
import './styles/app.css';
import './styles/home.css';
import './styles/luxe.css';

import {
  clearAllMissionData,
  defaultState,
  loadMissionState,
  migrateLegacyLocalStorage,
  openDatabase,
  saveMissionState,
  STORES,
} from './storage/db';
import { loadPreferences, savePreferences } from './storage/preferences';
import { formatBytes, getStorageQuotaInfo, requestPersistentStorage } from './storage/quota';
import { registerServiceWorker } from './pwa/registerSw';
import { prefersReducedMotion } from './features/particleSequence';
import { mountGargantuaIntro, type GargantuaController } from './features/gargantuaIntro';
import { mountFlapBoard, type FlapBoard } from './features/flapBoard';
import {
  answerTarsQuery,
  buildReturningBriefing,
  carryOverDate,
  buildScreenStatus,
  type ScreenId,
} from './features/tars';
import { createStarFigure, type FigureController, type FigureState, type FigureTopic } from './features/starFigure';
import { HELP_LINES, parseCommand, rankMatches, type Command } from './features/commands';
import { createNoisePlayer, NOISE_LABEL, type NoiseColor } from './features/noise';
import { buildCalendar } from './features/ics';
import qrcode from 'qrcode-generator';
import { decodeDock, encodeDock, joinParts, makePayload, mergeDock, parsePart, splitParts, type DockPayload, type Part } from './features/dock';
import {
  ensurePermission,
  entriesFromFileList,
  fileKind,
  groupIntoDossiers,
  KIND_LABEL,
  loadHandle,
  pickFolder,
  saveHandle,
  scanDirectory,
  supportsFolderAccess,
  type DirHandle,
  type FileKind,
  type VaultEntry,
} from './features/folderVault';
import {
  beginLogin as spotifyLogin,
  completeLoginFromUrl as spotifyCompleteLogin,
  control as spotifyControl,
  disconnect as spotifyDisconnect,
  fetchNowPlaying,
  getClientId as spotifyClientId,
  isConnected as isSpotifyConnected,
  needsLoopbackSwitch,
  redirectUri as spotifyRedirectUri,
  playSearch as spotifyPlaySearch,
  setClientId as setSpotifyClientId,
  type NowPlaying,
} from './features/spotify';
import { entryPath, parseRef, refFileName, setDayRefs, storedRef, toggleRef, vaultRef } from './features/materials';
import type { ArchiveFileMeta, Exam, MissionState, MissionTask, StudySession } from './types/mission';
import {
  formatDisplayDate,
  pad2,
  parseIsoDate,
  toIsoDate,
} from './utils/dates';
import { $, showToast } from './utils/dom';
import { escHtml, validCallsign } from './utils/validation';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}
interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}
interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}
interface SpeechRecognitionErrorEventLike {
  error: string;
}
interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}
type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

declare global {
  interface Window {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  }
}

interface PersistedTimerState {
  running: boolean;
  startedAtMs: number | null;
  accumulatedMs: number;
  subject: string;
  topic: string;
}

const TIMER_KEY = 'hail-mary-study-timer-v1';
const PDF_POS_KEY = 'hail-mary-pdf-positions-v1';

interface LocalAudioTrack {
  id: string;
  name: string;
  /** an object URL; made only when the song is first played, for folder songs */
  url: string;
  getFile?: () => Promise<File>;
  fromFolder?: boolean;
}

async function idbGetAll<T>(db: IDBDatabase, storeName: string): Promise<T[]> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve((req.result as T[]) ?? []);
    req.onerror = () => reject(req.error ?? new Error(`Failed reading ${storeName}`));
  });
}

async function idbPut<T>(db: IDBDatabase, storeName: string, value: T): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(value);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error(`Failed writing ${storeName}`));
  });
}

async function idbGet<T>(db: IDBDatabase, storeName: string, key: string): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error ?? new Error(`Failed reading key from ${storeName}`));
  });
}

async function idbDelete(db: IDBDatabase, storeName: string, key: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error(`Failed deleting from ${storeName}`));
  });
}

function formatHms(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hh = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  return `${pad2(hh)}:${pad2(mm)}:${pad2(ss)}`;
}

function formatMmSs(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const mm = Math.floor(s / 60);
  const ss = s % 60;
  return `${pad2(mm)}:${pad2(ss)}`;
}

async function bootstrap(): Promise<void> {
  const now = new Date();
  const reduced = prefersReducedMotion();
  let db: IDBDatabase | null = null;
  let state: MissionState = defaultState();
  let sessions: StudySession[] = [];
  let archiveFiles: ArchiveFileMeta[] = [];
  let selectedDate = '';
  let currentScreen: ScreenId = 'control';
  const prefs = loadPreferences();

  let gargantuaCtrl: GargantuaController | null = null;
  let atlas: FigureController | null = null;
  /** Placeholder until the user picks a name; change it here (later: in Settings). */
  /** What you call him; 'Companion' until you choose. */
  const companionName = () => state.companionName?.trim() || 'Companion';
  const validCompanionName = (n: string) => /^[\p{L}][\p{L}\p{M} .'’-]{0,19}$/u.test(n.trim());
  function renderCompanionName(): void {
    const el = $('homeName');
    if (el) el.textContent = companionName();
    const inp = $('companionNameInput') as HTMLInputElement | null;
    if (inp && document.activeElement !== inp) inp.value = state.companionName ?? '';
  }
  /** Where the burst starts (NDC): the centre of the screen, where the intro's black hole was. */
  const BURST_ORIGIN: [number, number] = [0, 0.05];

  // Service Worker for offline-first asset caching
  const swStatus = await registerServiceWorker();
  const offlineStatusEl = $('offlineStatus');
  if (offlineStatusEl) {
    const updateNetLabel = () => {
      const online = navigator.onLine;
      offlineStatusEl.textContent = online
        ? swStatus.registered
          ? 'Ready, even offline'
          : 'Ready'
        : 'Offline · everything is here';
    };
    updateNetLabel();
    window.addEventListener('online', updateNetLabel);
    window.addEventListener('offline', updateNetLabel);
  }

  // Open IndexedDB & migrate legacy localStorage if present
  try {
    db = await openDatabase();
    const migration = await migrateLegacyLocalStorage(db);
    state = await loadMissionState(db);
    sessions = await idbGetAll<StudySession>(db, STORES.SESSIONS);
    archiveFiles = await idbGetAll<ArchiveFileMeta>(db, STORES.ARCHIVE_META);
    if (migration.migrated) {
      showToast(
        `Brought ${migration.tasksMigrated} agenda items and ${migration.examsMigrated} examinations into this version.`
      );
    }
  } catch (err) {
    console.error('IndexedDB initialisation failed:', err);
    showToast('Storage is unavailable in this browser, so changes will not be kept.');
  }

  // If this load is Spotify's redirect back, finish the login (then clean the URL)
  const spotifyLoginResult = await spotifyCompleteLogin();

  // ==================== DOCKING (phone ⇄ laptop, no server) ====================
  /** Merges a dock into this device and keeps it; returns what to tell the user. */
  async function applyDock(dock: DockPayload): Promise<string> {
    const merged = mergeDock(state, sessions, dock);
    const before = new Set(sessions.map((s) => s.id));
    state = merged.state;
    sessions = merged.sessions;
    if (db) {
      await saveMissionState(db, state);
      for (const s of sessions) if (!before.has(s.id)) await idbPut(db, STORES.SESSIONS, s);
    }
    const { added, updated } = merged.report;
    if (!added && !updated) return 'Docked. This device already had everything.';
    const bits = [added && `${added} new`, updated && `${updated} updated`].filter(Boolean).join(', ');
    return `Docked from your ${dock.from}: ${bits}. Your plan is the same on both now.`;
  }
  /** A scanned dock code opens the app with the data in the #fragment (never sent anywhere). */
  async function receiveDockFromUrl(): Promise<string | null> {
    const m = /^#dock=(.+)$/.exec(location.hash);
    if (!m) return null;
    history.replaceState(null, '', location.pathname + location.search);
    const part = parsePart(decodeURIComponent(m[1]));
    if (!part) return 'That dock code could not be read. Try the dock file instead.';
    let parts: Part[] = [];
    try {
      parts = (JSON.parse(localStorage.getItem('dock-parts') || '[]') as Part[]).filter((p) => p.id === part.id);
    } catch {
      parts = [];
    }
    parts = [...parts.filter((p) => p.i !== part.i), part];
    const whole = joinParts(parts);
    if (!whole) {
      localStorage.setItem('dock-parts', JSON.stringify(parts));
      return `Code ${parts.length} of ${part.n} received. Scan the next one on your laptop.`;
    }
    localStorage.removeItem('dock-parts');
    try {
      return await applyDock(await decodeDock(whole));
    } catch {
      return 'That dock code was damaged in transit. Show it again and rescan.';
    }
  }
  const dockNote = await receiveDockFromUrl();

  async function save(): Promise<void> {
    if (db) {
      try {
        await saveMissionState(db, state);
      } catch (err) {
        console.error('Failed to save to IndexedDB:', err);
        showToast('Your changes could not be saved on this device.');
      }
    }
    renderAll();
  }

  async function refreshStorageTelemetry(): Promise<void> {
    const statusEl = $('storageStatus');
    if (!statusEl) return;
    const quota = await getStorageQuotaInfo();
    if (!quota.supported) {
      statusEl.textContent = 'Everything is kept on this device.';
      return;
    }
    const persistLabel =
      quota.persisted === true
        ? 'Protected: your browser will keep it'
        : quota.persisted === false
          ? 'Not yet protected; your browser could clear it if space runs low'
          : 'Protection unknown';
    statusEl.textContent = `${formatBytes(quota.usageBytes)} kept on this device. ${persistLabel}.`;
  }

  // ==================== GARGANTUA INTRO (PLAYS EVERY LAUNCH) ====================
  /** The title is revealed by CSS once the black hole has settled. */
  function typeMissionTitle(): void {
    $('introTitle')?.classList.add('shown');
  }

  let flaps: FlapBoard | null = null;
  function updateDDay(): void {
    const target = new Date('2026-12-22T09:30:00+05:30').getTime();
    const diff = Math.max(0, target - Date.now());
    if (!flaps) {
      const root = $('flapBoard');
      if (root) flaps = mountFlapBoard(root, reduced);
    }
    flaps?.show(
      Math.floor(diff / 86400000),
      Math.floor((diff % 86400000) / 3600000),
      Math.floor((diff % 3600000) / 60000),
      Math.floor((diff % 60000) / 1000)
    );
    if (diff === 0) {
      const when = $('cdWhen');
      if (when) when.textContent = 'Today is the day';
    }
  }

  function startGargantuaIntro(): void {
    const introEl = $('intro');
    const canvas = $('gargantuaCanvas') as HTMLCanvasElement | null;
    if (!introEl || !canvas) return;

    updateDDay();
    window.setInterval(updateDDay, 1000);

    gargantuaCtrl = mountGargantuaIntro(canvas, reduced, () => {
      introEl.classList.remove('sequence-running');
      introEl.classList.add('intro-settled');
      typeMissionTitle();
      window.setTimeout(() => flaps?.flutter(), 250);
    });
  }

  /** The bright star he is born from: it appears, holds, then splits (CSS animation). */
  function playFlare(): void {
    const flare = $('homeFlare');
    flare?.classList.remove('go');
    void flare?.offsetWidth;
    flare?.classList.add('go');
  }

  function enterSpacecraft(): void {
    $('intro')?.classList.add('intro-hidden');
    gargantuaCtrl?.destroy();
    gargantuaCtrl = null;

    const appEl = $('app');
    if (appEl) appEl.style.display = 'block';

    // The companion: stars stream out of a flare where the intro's black hole was and form him
    initAtlas();
    atlas?.burst(reduced ? 0 : 860);
    // A Spotify login that finished during the intro is reported once he has formed
    if (dockNote) {
      window.setTimeout(() => {
        showToast(dockNote);
        atlasSay(dockNote);
      }, spotifyLoginResult ? 7000 : 3200);
    }
    if (spotifyLoginResult) {
      const note = spotifyLoginResult === 'ok' ? 'Spotify is linked. I can see what you are playing now.' : spotifyLoginResult;
      window.setTimeout(() => {
        if (spotifyLoginResult === 'ok') showPage('music');
        atlasSay(note);
      }, 3200);
    }
    if (!reduced) playFlare();

    if (!state.profile) {
      showOnboard();
    } else if (!state.companionName && !sessionStorage.getItem('name-later')) {
      updateHeader();
      renderAll();
      window.setTimeout(() => openNameModal(), reduced ? 0 : 3400);
    } else if (!state.tourDone) {
      updateHeader();
      renderAll();
      window.setTimeout(() => {
        if (!state.tourDone) startTour();
      }, reduced ? 0 : 3400);
    } else {
      updateHeader();
      renderAll();
      deliverTarsReturningGreeting();
    }
  }

  // ==================== NAMING HIM ====================
  function openNameModal(): void {
    if (state.companionName || $('nameModal')?.classList.contains('open')) return;
    const inp = $('nameModalInput') as HTMLInputElement | null;
    if (inp) inp.value = '';
    $('nameModal')?.classList.add('open');
    atlas?.holdAwake(true);
    atlas?.setState('listening', 4000);
    window.setTimeout(() => inp?.focus(), 200);
  }
  async function setCompanionName(n: string): Promise<string | null> {
    const name = n.trim();
    if (!validCompanionName(name)) return 'A name needs to start with a letter and be at most 20 characters.';
    state.companionName = name;
    await save();
    renderCompanionName();
    return null;
  }
  $('nameModalSave')?.addEventListener('click', async () => {
    const inp = $('nameModalInput') as HTMLInputElement | null;
    const problem = await setCompanionName(inp?.value || '');
    const err = $('nameModalError');
    if (problem) {
      if (err) {
        err.textContent = problem;
        err.style.display = 'block';
      }
      return;
    }
    if (err) err.style.display = 'none';
    $('nameModal')?.classList.remove('open');
    atlas?.holdAwake(false);
    if (!state.tourDone) startTour();
    else atlasSay(`${companionName()}. I like it. Thank you.`);
  });
  $('nameModalInput')?.addEventListener('keydown', (e) => {
    if ((e as KeyboardEvent).key === 'Enter') $('nameModalSave')?.click();
  });
  $('nameModalLater')?.addEventListener('click', () => {
    sessionStorage.setItem('name-later', '1');
    $('nameModal')?.classList.remove('open');
    atlas?.holdAwake(false);
    if (!state.tourDone) startTour();
    else deliverTarsReturningGreeting();
  });
  $('companionNameSave')?.addEventListener('click', async () => {
    const inp = $('companionNameInput') as HTMLInputElement | null;
    const problem = await setCompanionName(inp?.value || '');
    showToast(problem ?? `He is ${companionName()} now.`);
  });

  // ==================== THE FIRST-RUN TOUR ====================
  interface TourStep {
    page: ScreenId | null;
    focus?: string;
    say: () => string;
  }
  const TOUR: TourStep[] = [
    {
      page: null,
      say: () =>
        `Hello, ${state.profile?.name ?? 'there'}. I'm ${companionName()}. Let me show you around; it takes about a minute. Press Next when you are ready.`,
    },
    { page: 'control', focus: '#homeBar [data-open="control"]', say: () => 'Today holds your agenda for the day and a focus timer. Start a session when you sit down to study, and I keep count of the time.' },
    { page: 'calendar', focus: '#homeBar [data-open="calendar"]', say: () => 'Plan shows every day until your examinations. Add an exam, reserve days, and I can compose a study plan around them. Add to my calendar puts reminders on your phone.' },
    { page: 'archive', focus: '#homeBar [data-open="archive"]', say: () => 'Files is your study library. Link the folder where your notes live: nothing is copied, I read them where they are, and you can pin them to days.' },
    { page: 'music', focus: '#homeBar [data-open="music"]', say: () => 'Music plays your own songs. Link your music folder once and they are here every time. There is rain and soft noise for focus, too.' },
    { page: 'log', focus: '#homeBar [data-open="log"]', say: () => 'Progress shows how far through your agenda you are, and the hours you have studied.' },
    { page: 'systems', focus: '#homeBar [data-open="systems"]', say: () => `Settings has your profile, backups, carrying your plan to your phone, installing the app, and how cheeky I am. You can rename me there too.` },
    { page: null, focus: '#recordDisc', say: () => 'Up here is the record player. Press it to play your music or the ambience; click its title for more.' },
    {
      page: null,
      focus: '#homeAskForm',
      say: () =>
        'And this line is how you talk to me. Try “my maths exam is on 22 dec”, “add revise Laplace tomorrow”, or just say help. That is everything. I am here whenever you need me.',
    },
  ];
  let tourIndex = -1;
  function clearTourFocus(): void {
    document.querySelectorAll('.tour-focus').forEach((el) => el.classList.remove('tour-focus'));
  }
  function showTourStep(): void {
    const step = TOUR[tourIndex];
    clearTourFocus();
    if (step.page) openSheet(step.page);
    else closeSheet();
    if (step.focus) document.querySelector(step.focus)?.classList.add('tour-focus');
    const label = $('tourStep');
    if (label) label.textContent = `${tourIndex + 1} of ${TOUR.length}`;
    const next = $('tourNext');
    if (next) next.textContent = tourIndex === TOUR.length - 1 ? 'Done' : 'Next';
    atlas?.setState('briefing', 1800);
    const text = step.say();
    const tt = $('tourText');
    if (tt) tt.textContent = `“${text}”`;
    atlasSay(text);
  }
  function startTour(): void {
    if (tourIndex >= 0) return;
    state.tarsIntroCompleted = true;
    tourIndex = 0;
    // he stays awake and lit while he shows you around
    atlas?.holdAwake(true);
    document.body.classList.add('touring');
    $('tourBar')?.classList.remove('hide');
    showTourStep();
  }
  async function endTour(): Promise<void> {
    tourIndex = -1;
    atlas?.holdAwake(false);
    clearTourFocus();
    document.body.classList.remove('touring');
    $('tourBar')?.classList.add('hide');
    closeSheet();
    state.tourDone = true;
    state.tarsIntroCompleted = true;
    await save();
  }
  $('tourNext')?.addEventListener('click', () => {
    if (tourIndex < 0) return;
    if (tourIndex >= TOUR.length - 1) {
      void endTour();
      return;
    }
    tourIndex++;
    showTourStep();
  });
  $('tourSkip')?.addEventListener('click', () => {
    void endTour();
    atlasSay(`All right. Say “show me around” whenever you want the tour.`);
  });
  $('tourAgain')?.addEventListener('click', () => {
    closeSheet();
    window.setTimeout(startTour, 300);
  });

  let launching = false;
  function launchMission(): void {
    if (launching) return;
    launching = true;
    const btn = $('enterBtn');
    btn?.setAttribute('disabled', 'true');
    if (reduced || !gargantuaCtrl?.plunge) {
      enterSpacecraft();
      return;
    }
    // the words lift away while the camera falls into the dark, then he is born from it
    $('intro')?.classList.add('intro-leaving');
    gargantuaCtrl.plunge();
    window.setTimeout(enterSpacecraft, 820);
  }

  $('enterBtn')?.addEventListener('click', launchMission);
  // Spotify signs in by returning to a web address, which a file on disk does not have
  if (location.protocol === 'file:') $('spFold')?.classList.add('hide');

  // ==================== ONBOARDING & ONE-TIME TARS INTRO ====================
  function showOnboard(): void {
    const overlay = $('onboardOverlay');
    if (overlay) overlay.style.display = 'block';
    const nameInput = $('obName') as HTMLInputElement | null;
    if (nameInput) nameInput.focus();
  }


  $('obContinue')?.addEventListener('click', async () => {
    const nameEl = $('obName') as HTMLInputElement | null;
    const branchEl = $('obBranch') as HTMLSelectElement | null;
    const err = $('profileError');
    const name = (nameEl?.value || '').trim();
    const branch = branchEl?.value || '';

    if (!validCallsign(name)) {
      if (err) {
        err.textContent =
          'Please enter your name: 2 to 24 characters, beginning with a letter.';
        err.style.display = 'block';
      }
      return;
    }
    if (!branch) {
      if (err) {
        err.textContent = 'Select your academic branch before proceeding.';
        err.style.display = 'block';
      }
      return;
    }
    if (err) err.style.display = 'none';

    const cName = (($('obCompanion') as HTMLInputElement | null)?.value || '').trim();
    if (cName && !validCompanionName(cName)) {
      if (err) {
        err.textContent = 'A name needs to start with a letter and be at most 20 characters.';
        err.style.display = 'block';
      }
      return;
    }
    if (cName) state.companionName = cName;
    state.profile = { name, branch, updatedAt: new Date().toISOString() };
    const overlay = $('onboardOverlay');
    if (overlay) overlay.style.display = 'none';
    await save();

    updateHeader();
    renderCompanionName();
    // he forms from the stars first; the welcome follows once he is there
    window.setTimeout(() => {
      if (!state.companionName) openNameModal();
      else if (!state.tourDone) startTour();
      else deliverTarsReturningGreeting();
    }, reduced ? 0 : 3000);
  });

  // stage values are stored as before; these are the names shown
  const STAGE_LABEL: Record<string, string> = {
    Exploration: 'First reading',
    'Systems Testing': 'Practice',
    'Final Countdown': 'Final revision',
    Deployment: 'Examination day',
    Custom: 'Other',
  };

  // ==================== ATLAS — 3D PERSISTENT COMPANION ====================
  const SCREEN_LABELS: Record<ScreenId, string> = {
    control: '01 / Today',
    calendar: '02 / CALENDAR',
    archive: '03 / Files',
    log: '04 / Progress',
    music: '05 / MUSIC',
    systems: '06 / Settings',
  };
  const STATE_LABEL: Record<FigureState, string> = {
    idle: 'IDLE',
    moving: 'MOVING',
    briefing: 'BRIEFING',
    speaking: 'SPEAKING',
    listening: 'LISTENING',
    transform: 'SPINNING',
  };
  let voiceOut = localStorage.getItem('atlas-voice-out') !== 'off';
  let speakTimer = 0;
  let speakStop = 0;
  let captionTimer = 0;
  let captionHide = 0;
  let bayOpen = false;

  function initAtlas(): void {
    if (atlas) return;
    const stage = $('homeStage');
    if (!stage) return;
    atlas = createStarFigure(stage, {
      reducedMotion: reduced,
      origin: BURST_ORIGIN,
      // with a screen open beside him, only the column left of it is his
      area: () => {
        const sheet = document.querySelector<HTMLElement>('#app > .app-sheet');
        const right =
          document.body.classList.contains('sheet-open') && sheet && window.innerWidth > 980
            ? sheet.getBoundingClientRect().left
            : window.innerWidth;
        return { left: 0, right, top: 0, bottom: window.innerHeight };
      },
    });
    renderCompanionName();
    // clicking him: he condenses into the star, which splits and re-forms him
    atlas.onClick(() => {
      if (!reduced) playFlare();
    });
    atlas.onWakeChange((awake) => {
      const st = $('homeState');
      if (st && atlas?.getState() === 'idle') st.textContent = awake ? 'AWAKE' : 'ASLEEP';
      document.body.classList.toggle('companion-awake', awake);
    });
    atlas.onStateChange((s) => {
      const st = $('homeState');
      if (st) st.textContent = s === 'idle' ? (atlas?.isAwake() ? 'AWAKE' : 'ASLEEP') : STATE_LABEL[s];
      const label = STATE_LABEL[s];
      const a = $('atlasStateReadout');
      if (a) a.textContent = label;
      const b = $('atlasDockState');
      if (b) b.textContent = label;
      document.body.dataset.atlasState = s;
    });
  }

  function pickVoice(): SpeechSynthesisVoice | null {
    const voices = window.speechSynthesis?.getVoices() ?? [];
    const en = voices.filter((v) => v.lang.toLowerCase().startsWith('en'));
    return (
      en.find((v) => v.localService && /david|george|guy|daniel|ravi|mark|male/i.test(v.name)) ||
      en.find((v) => v.localService) ||
      en[0] ||
      null
    );
  }

  function stopSpeechPulses(): void {
    window.clearInterval(speakTimer);
    window.clearTimeout(speakStop);
  }

  /** ATLAS speaks: subtitle caption + optical-band modulation + optional offline TTS. */
  function atlasSay(text: string, query?: string): void {
    const capText = $('atlasCaptionText');
    const who = $('atlasCaptionWho');
    if (who) who.textContent = query ? `${companionName()} · RE: “${query.length > 38 ? query.slice(0, 38) + '…' : query}”` : companionName();
    if (capText) {
      window.clearInterval(captionTimer);
      if (reduced) {
        capText.textContent = text;
      } else {
        let i = 0;
        capText.textContent = '';
        captionTimer = window.setInterval(() => {
          i += 2;
          capText.textContent = text.slice(0, i);
          if (i >= text.length) window.clearInterval(captionTimer);
        }, 16);
      }
    }
    const dockStatus = $('atlasDockStatus');
    if (dockStatus) dockStatus.textContent = text;
    const homeCap = $('homeCaption');
    if (homeCap) {
      homeCap.classList.remove('show');
      void homeCap.offsetWidth;
      homeCap.textContent = text;
      homeCap.classList.add('show');
      document.body.classList.add('captioning');
      window.clearTimeout(captionHide);
      captionHide = window.setTimeout(() => {
        homeCap.classList.remove('show');
        document.body.classList.remove('captioning');
      }, Math.min(16000, 4500 + text.length * 60));
    }

    const est = Math.min(12000, 700 + text.length * 55);
    stopSpeechPulses();
    atlas?.setState('speaking', est);
    const synth = window.speechSynthesis;
    if (voiceOut && synth) {
      synth.cancel();
      const u = new SpeechSynthesisUtterance(text);
      const v = pickVoice();
      if (v) u.voice = v;
      u.rate = 1.02;
      u.pitch = 0.8;
      let boundaries = false;
      u.onboundary = () => {
        boundaries = true;
        atlas?.pulse(1);
      };
      u.onstart = () => atlas?.setState('speaking');
      u.onend = () => {
        stopSpeechPulses();
        if (atlas?.getState() === 'speaking') atlas.setState('idle');
      };
      speakTimer = window.setInterval(() => {
        if (!boundaries) atlas?.pulse(0.5 + Math.random() * 0.6);
      }, 140);
      speakStop = window.setTimeout(stopSpeechPulses, est * 2);
      synth.speak(u);
    } else {
      speakTimer = window.setInterval(() => atlas?.pulse(0.45 + Math.random() * 0.7), 120);
      speakStop = window.setTimeout(stopSpeechPulses, est);
    }
  }

  function updateTarsScreenContext(): void {
    const statusText = buildScreenStatus(currentScreen, state, new Date());
    const dockStatus = $('atlasDockStatus');
    if (dockStatus && atlas?.getState() !== 'speaking') dockStatus.textContent = statusText;
    const tag = $('atlasScreenTag');
    if (tag) tag.textContent = SCREEN_LABELS[currentScreen];
    const bannerText = $('tarsBriefText');
    if (bannerText) {
      bannerText.textContent = state.profile ? buildReturningBriefing(state, new Date(), sessions) : statusText;
    }
  }

  function deliverTarsReturningGreeting(): void {
    const msg = buildReturningBriefing(state, new Date(), sessions);
    atlas?.setState('briefing', 1500);
    window.setTimeout(() => atlasSay(msg), reduced ? 0 : 1300);
  }

  function toggleAtlasBay(force?: boolean): void {
    const bay = $('atlasBay');
    const dock = $('atlasDock');
    if (!bay || !dock) return;
    bayOpen = force !== undefined ? force : !bay.classList.contains('open');
    bay.classList.toggle('open', bayOpen);
    bay.setAttribute('aria-hidden', String(!bayOpen));
    dock.setAttribute('aria-expanded', String(bayOpen));
    document.body.classList.toggle('atlas-bay-open', bayOpen);
    atlas?.setState(bayOpen ? 'transform' : 'moving', bayOpen ? 1600 : 900);
    if (bayOpen) {
      const t = $('atlasCaptionText');
      if (t && t.textContent === 'Standing by.') t.textContent = buildScreenStatus(currentScreen, state, new Date());
    }
  }

  const atlasDockEl = $('atlasDock');
  atlasDockEl?.addEventListener('click', () => toggleAtlasBay(true));
  atlasDockEl?.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      toggleAtlasBay(true);
    }
  });
  $('atlasCloseBtn')?.addEventListener('click', () => toggleAtlasBay(false));
  document.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key === 'Escape' && bayOpen) toggleAtlasBay(false);
  });

  const humourSlider = $('tarsHumourSlider') as HTMLInputElement | null;
  const honestySlider = $('tarsHonestySlider') as HTMLInputElement | null;
  function updateDialReadouts(): void {
    const h = state.tarsHumour ?? 65;
    const ho = state.tarsHonesty ?? 90;
    const set = (id: string, v: string) => {
      const el = $(id);
      if (el) el.textContent = v;
    };
    set('tarsHumourVal', `${h}%`);
    set('tarsHonestyVal', `${ho}%`);
    set('atlasHumourReadout', `${h}%`);
    set('atlasHonestyReadout', `${ho}%`);
  }
  humourSlider?.addEventListener('input', () => {
    state.tarsHumour = Number(humourSlider.value);
    updateDialReadouts();
  });
  humourSlider?.addEventListener('change', () => {
    void save();
    atlasSay(`Humour set to ${state.tarsHumour}%.${(state.tarsHumour ?? 0) >= 80 ? ' Expect running commentary on your study habits.' : ''}`);
  });
  honestySlider?.addEventListener('input', () => {
    state.tarsHonesty = Number(honestySlider.value);
    updateDialReadouts();
  });
  honestySlider?.addEventListener('change', () => {
    void save();
    atlasSay(`Honesty set to ${state.tarsHonesty}%.${(state.tarsHonesty ?? 100) < 60 ? ' I will be diplomatic. Mostly.' : ''}`);
  });

  const voiceOutBtn = $('atlasVoiceOut');
  const syncVoiceOutBtn = () => {
    if (!voiceOutBtn) return;
    voiceOutBtn.textContent = voiceOut ? 'VOICE ON' : 'VOICE OFF';
    voiceOutBtn.setAttribute('aria-pressed', String(voiceOut));
  };
  syncVoiceOutBtn();
  voiceOutBtn?.addEventListener('click', () => {
    voiceOut = !voiceOut;
    localStorage.setItem('atlas-voice-out', voiceOut ? 'on' : 'off');
    if (!voiceOut) window.speechSynthesis?.cancel();
    syncVoiceOutBtn();
  });

  $('atlasKeyboardToggle')?.addEventListener('click', (e) => {
    const line = $('atlasTypeline');
    if (!line) return;
    const show = line.classList.toggle('hide') === false;
    (e.currentTarget as HTMLElement).setAttribute('aria-pressed', String(show));
    if (show) ($('chatInput') as HTMLInputElement | null)?.focus();
  });

  // ==================== COMMANDS: tell him, he does it ====================
  const TOPIC_NAME: Record<ScreenId, string> = {
    control: 'Today',
    calendar: 'Plan',
    archive: 'Files',
    log: 'Progress',
    music: 'Music',
    systems: 'Settings',
  };

  /** Play a topic's animation for a moment, then go back to whatever is open. */
  let performTimer = 0;
  function perform(topic: FigureTopic, ms = 4600): void {
    window.clearTimeout(performTimer);
    atlas?.setTopic(topic);
    performTimer = window.setTimeout(() => atlas?.setTopic(sheetPage), ms);
  }

  // ---- undo: a snapshot of what commands can change, taken before each change
  interface Snapshot {
    label: string;
    tasks: MissionTask[];
    exams: Exam[];
    blocked: Record<string, string>;
  }
  const undoStack: Snapshot[] = [];
  let undoHide = 0;
  function remember(label: string): void {
    undoStack.push({
      label,
      tasks: JSON.parse(JSON.stringify(state.tasks)) as MissionTask[],
      exams: JSON.parse(JSON.stringify(state.exams)) as Exam[],
      blocked: { ...(state.blocked ?? {}) },
    });
    if (undoStack.length > 20) undoStack.shift();
    const btn = $('homeUndo');
    if (btn) {
      btn.textContent = `UNDO · ${label.toUpperCase()}`;
      btn.classList.add('show');
      document.body.classList.add('can-undo');
      window.clearTimeout(undoHide);
      undoHide = window.setTimeout(() => {
        btn.classList.remove('show');
        document.body.classList.remove('can-undo');
      }, 15000);
    }
  }
  function undoLast(): string {
    const snap = undoStack.pop();
    $('homeUndo')?.classList.remove('show');
    document.body.classList.remove('can-undo');
    if (!snap) return 'There is nothing of mine to undo.';
    state.tasks = snap.tasks;
    state.exams = snap.exams;
    state.blocked = snap.blocked;
    void save();
    return `Undone: ${snap.label}.`;
  }
  $('homeUndo')?.addEventListener('click', () => {
    perform('calendar', 2400);
    atlasSay(undoLast());
  });

  const shortDate = (d: string) => {
    const x = parseIsoDate(d);
    return `${x.toLocaleDateString('en-IN', { weekday: 'short' })} ${x.getDate()} ${x.toLocaleDateString('en-IN', { month: 'short' })}`;
  };
  /** "Sun 20 Dec", "Sun 20 Dec – Thu 24 Dec", "3 days (…)" */
  function describeDays(dates: string[]): string {
    if (dates.length === 1) return shortDate(dates[0]);
    const contiguous = dates.every((d, i) => i === 0 || addDaysIso(dates[i - 1], 1) === d);
    if (contiguous) return `${shortDate(dates[0])} to ${shortDate(dates[dates.length - 1])}`;
    const all = dates.map(shortDate);
    return all.length > 1 ? `${all.slice(0, -1).join(', ')} and ${all[all.length - 1]}` : all[0];
  }
  function addDaysIso(d: string, n: number): string {
    const x = parseIsoDate(d);
    x.setDate(x.getDate() + n);
    return toIsoDate(x);
  }

  function openSpotifySearch(q: string): void {
    const a = document.createElement('a');
    a.href = `spotify:search:${encodeURIComponent(q)}`;
    a.click();
  }

  /** Carry out a command; returns what he says. */
  async function runCommand(c: Command, said: string): Promise<string> {
    const today = toIsoDate(now);
    switch (c.kind) {
      case 'nav': {
        if (!c.page) {
          closeSheet();
          return 'Back with you.';
        }
        openSheet(c.page);
        return `${TOPIC_NAME[c.page]}. ${buildScreenStatus(c.page, state, new Date())}`;
      }
      case 'block': {
        remember(`reserve ${c.dates.length} day${c.dates.length === 1 ? '' : 's'}`);
        state.blocked = { ...(state.blocked ?? {}) };
        for (const d of c.dates) state.blocked[d] = c.label;
        selectedDate = c.dates[0];
        await save();
        openSheet('calendar');
        const exams = state.exams.filter((e) => c.dates.includes(e.date));
        return `Reserved ${describeDays(c.dates)} for ${c.label}.${
          exams.length ? ` Note that ${exams.map((e) => e.name).join(' and ')} falls within those days.` : ''
        }`;
      }
      case 'unblock': {
        const had = c.dates.filter((d) => state.blocked?.[d]);
        if (!had.length) return `${describeDays(c.dates)} ${c.dates.length === 1 ? 'was not' : 'were not'} reserved.`;
        remember(`free ${had.length} day${had.length === 1 ? '' : 's'}`);
        const next = { ...(state.blocked ?? {}) };
        for (const d of had) delete next[d];
        state.blocked = next;
        await save();
        openSheet('calendar');
        return `Freed ${describeDays(had)}.`;
      }
      case 'plan': {
        remember(`study plan (${c.items.length} items)`);
        state.blocked = { ...(state.blocked ?? {}) };
        for (const it of c.items) {
          state.tasks.push({
            id: `task-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            title: it.title,
            subject: 'Study plan',
            date: it.date,
            stage: 'Custom',
            mins: 60,
            done: false,
            generated: false,
            updatedAt: new Date().toISOString(),
          });
          if (!state.blocked[it.date]) state.blocked[it.date] = it.title;
        }
        const dates = [...new Set(c.items.map((i) => i.date))].sort();
        selectedDate = dates[0];
        await save();
        openSheet('calendar');
        return `Your plan is on the calendar: ${c.items.length} objectives across ${describeDays(dates)}, and those days are blocked for study.`;
      }
      case 'addTask': {
        remember(`add “${c.title}”`);
        state.tasks.push({
          id: `task-${Date.now()}`,
          title: c.title,
          subject: 'General',
          date: c.date,
          stage: 'Custom',
          mins: c.mins,
          done: false,
          generated: false,
          updatedAt: new Date().toISOString(),
        });
        await save();
        perform(c.date === today ? 'control' : 'calendar');
        return `Added “${c.title}” for ${c.date === today ? 'today' : shortDate(c.date)}, ${c.mins} minutes.`;
      }
      case 'exam': {
        remember(`exam ${c.name}`);
        const replaced = state.exams.find((e) => e.date === c.date);
        state.exams = state.exams.filter((e) => e.date !== c.date);
        state.exams.push({ date: c.date, name: c.name, course: state.profile?.branch ?? '', time: c.time });
        await save();
        perform('calendar');
        const days = Math.round((parseIsoDate(c.date).getTime() - parseIsoDate(today).getTime()) / 86400000);
        return `${c.name} exam saved for ${shortDate(c.date)}${c.time ? ` at ${c.time}` : ''}. That is ${
          days <= 0 ? 'today' : `${days} day${days === 1 ? '' : 's'} away`
        }.${replaced ? ` It replaces ${replaced.name} on that date.` : ''}`;
      }
      case 'open': {
        perform('archive');
        const items = pickerItems();
        if (!items.length) {
          return vaultNeedsReconnect
            ? 'Your study folder needs one click to reconnect first. It is in Files.'
            : 'I have no files to search yet. Link your study folder in Files and I can open anything in it.';
        }
        const hits = rankMatches(c.query, items, (i) => `${i.name} ${i.where}`);
        if (!hits.length) return `I couldn't find anything called “${c.query}” in your files.`;
        void openMaterial(hits[0].ref);
        return `Opening ${hits[0].name}.${hits.length > 1 ? ` I also found ${hits.length - 1} other match${hits.length === 2 ? '' : 'es'}.` : ''}`;
      }
      case 'play': {
        perform('music');
        const local = rankMatches(c.query, audioQueue, (t) => t.name);
        if (local.length) {
          playTrackAt(audioQueue.indexOf(local[0]));
          return `Playing ${songName(local[0].name)} from your music.`;
        }
        if (!isSpotifyConnected()) {
          openSpotifySearch(c.query);
          return `Spotify isn't linked here, so I can't start songs myself. I opened Spotify's search for “${c.query}”.`;
        }
        const res = await spotifyPlaySearch(c.query);
        window.setTimeout(() => void pollSpotify(), 900);
        if (res.result === 'ok') return `Playing ${res.title} by ${res.artist}.`;
        if (res.result === 'notfound') return `Spotify has nothing matching “${c.query}”.`;
        openSpotifySearch(c.query);
        if (res.result === 'premium') return `Spotify only lets Premium accounts start songs from other apps. I opened ${res.title ?? 'the search'} in Spotify; press play there.`;
        if (res.result === 'nodevice') return 'Spotify needs to be open on one of your devices first. I opened it; ask me again once it is running.';
        return 'Spotify did not answer. I opened its search instead.';
      }
      case 'rename': {
        const old = companionName();
        const problem = await setCompanionName(c.name);
        return problem ?? `${companionName()}. I like it better than ${old}.`;
      }
      case 'tour':
        window.setTimeout(startTour, 200);
        return 'Gladly.';
      case 'carryOver': {
        const target = carryOverDate(new Date());
        const moving = state.tasks.filter((t) => !t.done && t.date < target);
        if (!moving.length) return 'Nothing is left unfinished, so there is nothing to carry.';
        remember(`carry over ${moving.length} item${moving.length === 1 ? '' : 's'}`);
        const stampNow = new Date().toISOString();
        for (const t of moving) {
          t.date = target;
          t.updatedAt = stampNow;
        }
        await save();
        perform('calendar');
        const when = target === toIsoDate(new Date()) ? 'today' : `tomorrow, ${shortDate(target)}`;
        return `Moved ${moving.length === 1 ? moving[0].title : `${moving.length} items`} to ${when}. Say undo to put ${moving.length === 1 ? 'it' : 'them'} back.`;
      }
      case 'dock':
        showPage('systems');
        await openDockCode();
        return 'Scan this with your phone’s camera. Whatever is on your phone is kept; this only adds and updates.';
      case 'calendar': {
        perform('calendar');
        const n = exportCalendar();
        return n
          ? `I made a calendar file with ${n} event${n === 1 ? '' : 's'} and reminders. Open it in your downloads to add them to Google, Apple or Outlook Calendar.`
          : 'Your plan is empty, so the calendar file has nothing in it yet. Add an exam first.';
      }
      case 'noise':
        perform('music');
        await noise.play(c.color);
        return `${NOISE_LABEL[c.color]} is on the record, looping softly. Say pause when you want quiet.`;
      case 'media': {
        perform('music', 2600);
        // the record player's own sound first
        if (noise.isPlaying() && (c.action === 'pause' || c.action === 'resume')) {
          if (c.action === 'pause') noise.stop();
          return c.action === 'pause' ? 'Quiet now.' : `${NOISE_LABEL[noise.color()]} is already playing.`;
        }
        const localLoaded = audioIndex >= 0 && !!audioEl.src;
        if (localLoaded && (!isSpotifyConnected() || !audioEl.paused || c.action === 'resume')) {
          if (c.action === 'pause') audioEl.pause();
          else if (c.action === 'resume') playAudio();
          else playTrackAt((audioIndex + (c.action === 'next' ? 1 : -1) + audioQueue.length) % audioQueue.length);
          return c.action === 'pause' ? 'Paused.' : c.action === 'resume' ? 'Resuming.' : `Now: ${audioQueue[audioIndex] ? songName(audioQueue[audioIndex].name) : 'the next song'}.`;
        }
        if (isSpotifyConnected()) {
          await spotifyAction(c.action === 'resume' ? 'play' : c.action);
          return c.action === 'pause' ? 'Pausing Spotify.' : c.action === 'resume' ? 'Resuming Spotify.' : 'Skipping.';
        }
        if (c.action === 'resume') {
          await noise.play();
          return `Nothing else was playing, so I put ${NOISE_LABEL[noise.color()].toLowerCase()} on the record.`;
        }
        return 'Nothing is playing that I can control. Load local audio in Music or link Spotify.';
      }
      case 'timerStart': {
        perform('control');
        const subj = $('timerSubject') as HTMLInputElement | null;
        if (subj && c.subject) subj.value = c.subject;
        const start = $('timerStartBtn') as HTMLButtonElement | null;
        if (start && !start.disabled) start.click();
        window.clearTimeout(timerGoal);
        if (c.mins) {
          timerGoal = window.setTimeout(() => {
            perform('control');
            atlasSay(`${c.mins} minutes${c.subject ? ` of ${c.subject}` : ''} done. Save the session, or keep going.`);
          }, c.mins * 60000);
        }
        return `Timer running${c.subject ? ` for ${c.subject}` : ''}.${c.mins ? ` I'll tell you when ${c.mins} minutes are up.` : ''}`;
      }
      case 'timerPause': {
        const b = $('timerPauseBtn') as HTMLButtonElement | null;
        if (!b || b.disabled) return 'The timer is not running.';
        b.click();
        perform('control', 2400);
        return 'Timer paused.';
      }
      case 'timerStop': {
        const b = $('timerStopBtn') as HTMLButtonElement | null;
        if (!b || b.disabled) return 'There is no timed session to save.';
        window.clearTimeout(timerGoal);
        b.click();
        perform('log');
        return 'Session saved to your progress.';
      }
      case 'done': {
        const pending = state.tasks.filter((t) => !t.done);
        const hits = rankMatches(c.query, pending, (t) => `${t.title} ${t.subject}`);
        if (!hits.length) return `No pending objective matches “${c.query}”.`;
        remember(`complete “${hits[0].title}”`);
        hits[0].done = true;
        hits[0].updatedAt = new Date().toISOString();
        await save();
        perform('log');
        const left = state.tasks.filter((t) => !t.done).length;
        return `Marked “${hits[0].title}” done. ${left ? `${left} to go.` : 'That was the last one.'}`;
      }
      case 'due': {
        perform('calendar');
        const inRange = (d: string) => d >= c.from && d <= c.to;
        const tasks = state.tasks.filter((t) => !t.done && inRange(t.date)).sort((a, b) => a.date.localeCompare(b.date));
        const exams = state.exams.filter((e) => inRange(e.date));
        const blocked = Object.entries(state.blocked ?? {}).filter(([d]) => inRange(d));
        const when = c.from === c.to ? (c.from === today ? 'today' : `on ${shortDate(c.from)}`) : `from ${shortDate(c.from)} to ${shortDate(c.to)}`;
        if (!tasks.length && !exams.length && !blocked.length) return `Nothing is due ${when}.`;
        const parts: string[] = [];
        if (exams.length) parts.push(`Exams: ${exams.map((e) => `${e.name} ${shortDate(e.date)}`).join(', ')}.`);
        if (tasks.length) {
          parts.push(
            `${tasks.length} objective${tasks.length === 1 ? '' : 's'}: ${tasks
              .slice(0, 4)
              .map((t) => (c.from === c.to ? t.title : `${t.title} (${shortDate(t.date)})`))
              .join('; ')}${tasks.length > 4 ? '…' : ''}.`
          );
        }
        if (blocked.length) parts.push(`${blocked.length} blocked day${blocked.length === 1 ? '' : 's'}.`);
        return `Due ${when}: ${parts.join(' ')}`;
      }
      case 'undo':
        perform('calendar', 2400);
        return undoLast();
      case 'help':
        return `Here's what I understand. ${HELP_LINES.join(' ')}`;
      case 'chat':
        return answerTarsQuery(said, state, new Date());
    }
  }

  let timerGoal = 0;
  function handleTarsQuery(q: string): void {
    const trimmed = q.trim();
    if (!trimmed) return;
    const c = parseCommand(trimmed, new Date());
    if (!c) return;
    atlas?.setState('listening', 650);
    window.setTimeout(
      () => {
        void runCommand(c, trimmed)
          .then((reply) => atlasSay(reply, trimmed.split('\n')[0]))
          .catch(() => atlasSay('Something went wrong on my side. Nothing was changed.'));
      },
      reduced ? 0 : 520
    );
  }

  $('sendChat')?.addEventListener('click', () => {
    const inp = $('chatInput') as HTMLInputElement | null;
    if (!inp) return;
    handleTarsQuery(inp.value);
    inp.value = '';
  });

  $('chatInput')?.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key === 'Enter') {
      const inp = $('chatInput') as HTMLInputElement | null;
      if (!inp) return;
      handleTarsQuery(inp.value);
      inp.value = '';
    }
  });

  document.querySelectorAll<HTMLButtonElement>('.atlas-cmd').forEach((btn) => {
    btn.addEventListener('click', () => {
      handleTarsQuery(btn.dataset.q || btn.textContent || '');
    });
  });

  // Voice commands (browser speech recognition where available)
  const SpeechCtor = window.SpeechRecognition || window.webkitSpeechRecognition;
  let recognizer: SpeechRecognitionLike | null = null;
  let listening = false;
  const voiceBtn = $('voiceCommand');
  const voiceStatus = $('voiceStatus');

  voiceBtn?.addEventListener('click', () => {
    if (!SpeechCtor) {
      if (voiceStatus) voiceStatus.textContent = 'VOICE INPUT UNAVAILABLE IN THIS BROWSER — USE THE COMMAND KEYS';
      atlasSay('Voice input is not available in this browser. Use the command keys, or the keyboard toggle.');
      return;
    }
    if (listening && recognizer) {
      recognizer.stop();
      return;
    }
    recognizer = new SpeechCtor();
    recognizer.lang = 'en-IN';
    recognizer.continuous = false;
    recognizer.interimResults = false;
    recognizer.onstart = () => {
      listening = true;
      window.speechSynthesis?.cancel();
      voiceBtn.setAttribute('aria-pressed', 'true');
      if (voiceStatus) voiceStatus.textContent = 'LISTENING…';
      atlas?.setState('listening');
    };
    recognizer.onresult = (e) => {
      const text = e.results[e.resultIndex]?.[0]?.transcript || '';
      if (text) handleTarsQuery(text);
    };
    recognizer.onerror = (e) => {
      if (voiceStatus) voiceStatus.textContent = `VOICE ERROR: ${e.error.toUpperCase()}`;
    };
    recognizer.onend = () => {
      listening = false;
      voiceBtn.setAttribute('aria-pressed', 'false');
      if (voiceStatus) voiceStatus.textContent = 'VOICE STANDBY';
      if (atlas?.getState() === 'listening') atlas.setState('idle');
    };
    recognizer.start();
  });

  // ==================== HEADER & NAVIGATION (6 SCREENS) ====================
  function updateHeader(): void {
    const chip = $('userChip');
    if (chip) {
      chip.textContent = state.profile
        ? `${state.profile.name.toUpperCase()} · ${state.profile.branch.split(' ')[0].toUpperCase()}`
        : 'Welcome';
    }
    const pName = $('profileName') as HTMLInputElement | null;
    const pBranch = $('profileBranch') as HTMLSelectElement | null;
    if (pName && state.profile) pName.value = state.profile.name;
    if (pBranch && state.profile) pBranch.value = state.profile.branch;

    if (humourSlider) humourSlider.value = String(state.tarsHumour ?? 65);
    if (honestySlider) honestySlider.value = String(state.tarsHonesty ?? 90);
    updateDialReadouts();
  }

  function showPage(name: ScreenId): void {
    currentScreen = name;
    document.querySelectorAll('.page').forEach((p) => {
      p.classList.toggle('active', p.id === `page-${name}`);
    });
    savePreferences({ ...prefs, lastActivePage: name });
    if (document.body.classList.contains('sheet-open')) {
      sheetPage = name;
      atlas?.setTopic(name);
      markBar(name);
    }
    atlas?.setState('moving', 1100);
    updateTarsScreenContext();
  }

  /** Light up the bar button of the topic that is open (null = none). */
  function markBar(page: ScreenId | null): void {
    document.querySelectorAll<HTMLElement>('#homeBar [data-open]').forEach((b) => {
      b.classList.toggle('on', b.dataset.open === page);
    });
  }

  $('quickAddTask')?.addEventListener('click', openTaskModal);

  // ==================== HOME: bar, sheet, ask line ====================
  let sheetPage: ScreenId | null = null;
  function openSheet(page: ScreenId): void {
    showPage(page);
    sheetPage = page;
    atlas?.setTopic(page);
    markBar(page);
    document.body.classList.add('sheet-open');
    const sheet = $('appSheet');
    if (sheet) sheet.scrollTop = 0;
  }
  function closeSheet(): void {
    document.body.classList.remove('sheet-open');
    sheetPage = null;
    atlas?.setTopic(null);
    markBar(null);
  }
  let topicHoverTimer = 0;
  const barButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('#homeBar [data-open]'));
  barButtons.forEach((b, i) => {
    const topic = b.dataset.open as ScreenId;
    // outer buttons turn his head further than the ones right below him
    const mid = (barButtons.length - 1) / 2 || 1;
    const strength = 0.6 + (1.1 * Math.abs(i - mid)) / mid;
    b.addEventListener('click', () => openSheet(topic));
    // hovering (or keyboard focus) previews that topic's animation
    const preview = () => {
      window.clearTimeout(topicHoverTimer);
      atlas?.setTopic(topic);
      atlas?.attend(b, strength);
    };
    const end = () => {
      window.clearTimeout(topicHoverTimer);
      atlas?.attend(null);
      topicHoverTimer = window.setTimeout(() => atlas?.setTopic(sheetPage), 350);
    };
    b.addEventListener('pointerenter', preview);
    b.addEventListener('focus', preview);
    b.addEventListener('pointerleave', end);
    b.addEventListener('blur', end);
  });
  // every other button on his screen (mic, send, undo): he looks at it for a few seconds too
  document.querySelectorAll<HTMLButtonElement>('#homeDock button:not([data-open])').forEach((b) => {
    b.addEventListener('pointerenter', () => atlas?.attend(b, 1));
    b.addEventListener('pointerleave', () => atlas?.attend(null));
  });
  $('sheetClose')?.addEventListener('click', closeSheet);
  document.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || !document.body.classList.contains('sheet-open')) return;
    const blocking = document.querySelector('.modal-back.open') || !$('pdfReaderPanel')?.classList.contains('hide');
    if (!blocking) closeSheet();
  });
  const homeDock = $('homeDock');
  /** The tour and the naming card keep him awake whatever the pointer does. */
  const keptAwake = () => document.body.classList.contains('touring') || !!$('nameModal')?.classList.contains('open');
  homeDock?.addEventListener('pointerenter', () => atlas?.holdAwake(true));
  homeDock?.addEventListener('pointerleave', () => {
    if (document.activeElement !== $('homeAsk') && !keptAwake()) atlas?.holdAwake(false);
  });
  $('homeAsk')?.addEventListener('focus', () => atlas?.holdAwake(true));
  $('homeAsk')?.addEventListener('blur', () => {
    if (!keptAwake()) atlas?.holdAwake(false);
  });
  $('homeAskForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const inp = $('homeAsk') as HTMLInputElement | null;
    if (!inp || !inp.value.trim()) return;
    handleTarsQuery(inp.value);
    inp.value = '';
  });
  // a pasted study plan keeps its lines (a one-line input would flatten them)
  $('homeAsk')?.addEventListener('paste', (e: ClipboardEvent) => {
    const text = e.clipboardData?.getData('text') ?? '';
    if (!/\n/.test(text.trim())) return;
    e.preventDefault();
    const inp = e.currentTarget as HTMLInputElement;
    handleTarsQuery(`${inp.value}\n${text}`);
    inp.value = '';
  });

  function renderHomeHud(): void {
    const total = state.tasks.length;
    atlas?.setProgress(total ? state.tasks.filter((t) => t.done).length / total : 0);
    const cs = $('homeCallsign');
    if (cs) cs.textContent = state.profile?.name ?? '';
    const cd = $('homeCountdown');
    if (!cd) return;
    const today = toIsoDate(now);
    const next = state.exams.filter((e) => e.date >= today).sort((a, b) => a.date.localeCompare(b.date))[0];
    if (!next) {
      cd.textContent = 'No examinations planned';
      return;
    }
    const days = Math.round((parseIsoDate(next.date).getTime() - parseIsoDate(today).getTime()) / 86400000);
    cd.textContent = days === 0 ? `${next.name.toUpperCase()} · TODAY` : `${days} DAY${days === 1 ? '' : 'S'} TO ${next.name.toUpperCase()}`;
  }

  // ==================== STUDY TIMER (TIMESTAMP-BACKED) ====================
  let timerState: PersistedTimerState = (() => {
    try {
      const raw = localStorage.getItem(TIMER_KEY);
      if (raw) return JSON.parse(raw) as PersistedTimerState;
    } catch {
      // ignore
    }
    return { running: false, startedAtMs: null, accumulatedMs: 0, subject: '', topic: '' };
  })();

  function persistTimer(): void {
    try {
      localStorage.setItem(TIMER_KEY, JSON.stringify(timerState));
    } catch {
      // ignore
    }
  }

  function getTimerElapsedMs(): number {
    if (timerState.running && timerState.startedAtMs !== null) {
      return timerState.accumulatedMs + Math.max(0, Date.now() - timerState.startedAtMs);
    }
    return timerState.accumulatedMs;
  }

  function renderTimerUi(): void {
    const disp = $('studyTimerDisplay');
    const startBtn = $('timerStartBtn') as HTMLButtonElement | null;
    const pauseBtn = $('timerPauseBtn') as HTMLButtonElement | null;
    const stopBtn = $('timerStopBtn') as HTMLButtonElement | null;
    const statusLine = $('timerStatusLine');
    const subjInp = $('timerSubject') as HTMLInputElement | null;
    const topicInp = $('timerTopic') as HTMLInputElement | null;

    const elapsedMs = getTimerElapsedMs();
    if (disp) disp.textContent = formatHms(elapsedMs / 1000);
    if (subjInp && !subjInp.value && timerState.subject) subjInp.value = timerState.subject;
    if (topicInp && !topicInp.value && timerState.topic) topicInp.value = timerState.topic;

    if (startBtn) {
      startBtn.disabled = timerState.running;
      startBtn.textContent = elapsedMs > 0 && !timerState.running ? 'RESUME' : 'START';
    }
    if (pauseBtn) pauseBtn.disabled = !timerState.running;
    if (stopBtn) stopBtn.disabled = elapsedMs < 1000;
    if (statusLine) {
      statusLine.textContent = timerState.running
        ? `In session${timerState.subject ? `: ${timerState.subject}` : ''}.`
        : elapsedMs > 0
          ? 'Paused. Time away is not counted.'
          : 'Ready when you are.';
    }
  }

  window.setInterval(renderTimerUi, 500);

  $('timerStartBtn')?.addEventListener('click', () => {
    const subjInp = $('timerSubject') as HTMLInputElement | null;
    const topicInp = $('timerTopic') as HTMLInputElement | null;
    timerState.subject = subjInp?.value.trim() || 'General';
    timerState.topic = topicInp?.value.trim() || '';
    timerState.running = true;
    timerState.startedAtMs = Date.now();
    persistTimer();
    renderTimerUi();
  });

  $('timerPauseBtn')?.addEventListener('click', () => {
    if (!timerState.running) return;
    timerState.accumulatedMs = getTimerElapsedMs();
    timerState.running = false;
    timerState.startedAtMs = null;
    persistTimer();
    renderTimerUi();
  });

  $('timerResetBtn')?.addEventListener('click', () => {
    timerState = { running: false, startedAtMs: null, accumulatedMs: 0, subject: '', topic: '' };
    persistTimer();
    renderTimerUi();
  });

  $('timerStopBtn')?.addEventListener('click', async () => {
    const totalMs = getTimerElapsedMs();
    if (totalMs < 1000) return;
    const mins = Math.max(1, Math.round(totalMs / 60000));
    const endIso = new Date().toISOString();
    const startIso = new Date(Date.now() - totalMs).toISOString();
    const session: StudySession = {
      id: `sess-${Date.now()}`,
      date: toIsoDate(new Date()),
      subject: timerState.subject || 'General',
      mins,
      startedAt: startIso,
      endedAt: endIso,
      notes: timerState.topic || undefined,
    };
    sessions.unshift(session);
    if (db) {
      await idbPut(db, STORES.SESSIONS, session);
    }
    timerState = { running: false, startedAtMs: null, accumulatedMs: 0, subject: '', topic: '' };
    persistTimer();
    renderTimerUi();
    renderMissionLogTelemetry();
    showToast(`Recorded ${mins} min study session for ${session.subject}.`);
  });

  // ==================== MONTHLY CALENDAR & EXAMS ====================
  /** Mission window: today through 30 December (14 days if already past it). */
  function calendarRange(): string[] {
    const start = new Date();
    start.setHours(12, 0, 0, 0);
    let end = new Date(start.getFullYear(), 11, 30, 12);
    if (end < start) end = new Date(start.getTime() + 13 * 86400000);
    const days: string[] = [];
    for (const d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) days.push(toIsoDate(d));
    return days;
  }

  function renderCalendar(): void {
    const titleEl = $('calMonthTitle');
    const grid = $('dateGrid');
    if (!grid) return;

    const days = calendarRange();
    const today = days[0];
    const fmt = (iso: string, o: Intl.DateTimeFormatOptions) => parseIsoDate(iso).toLocaleDateString('en-IN', o);
    if (titleEl) {
      titleEl.textContent = `${fmt(days[0], { day: 'numeric', month: 'short' })} – ${fmt(days[days.length - 1], {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })} · ${days.length} DAYS`.toUpperCase();
    }

    const cells: string[] = days.map((iso) => {
      const exam = state.exams.find((e) => e.date === iso);
      const dayTasks = state.tasks.filter((t) => t.date === iso);
      const pending = dayTasks.filter((t) => !t.done).length;
      const doneCount = dayTasks.length - pending;
      const isSelected = selectedDate === iso;
      const taskNote = pending ? `${pending} to do` : doneCount ? 'all done' : '';
      const blockedFor = state.blocked?.[iso];
      return `<button type="button" class="day-tile${isSelected ? ' selected' : ''}${exam ? ' has-exam' : ''}${blockedFor ? ' is-blocked' : ''}${
        iso === today ? ' is-today' : ''
      }" data-date="${iso}">
          <span class="day-wd">${iso === today ? 'TODAY' : fmt(iso, { weekday: 'short' }).toUpperCase()}</span>
          <span class="day-num">${fmt(iso, { day: 'numeric' })}</span>
          <span class="day-note">${exam ? escHtml(exam.name) : blockedFor ? escHtml(blockedFor) : taskNote}</span>
        </button>`;
    });

    grid.innerHTML = cells.join('');
    grid.querySelectorAll<HTMLButtonElement>('.day-tile[data-date]').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedDate = btn.dataset.date || '';
        const dateView = $('examDateView') as HTMLInputElement | null;
        const nameInput = $('examName') as HTMLInputElement | null;
        const courseInput = $('examCourse') as HTMLInputElement | null;
        const timeInput = $('examTime') as HTMLInputElement | null;
        const existing = state.exams.find((e) => e.date === selectedDate);
        if (dateView) dateView.value = selectedDate ? formatDisplayDate(selectedDate) : '';
        if (nameInput) nameInput.value = existing ? existing.name : '';
        if (courseInput) courseInput.value = existing ? existing.course : '';
        if (timeInput) timeInput.value = existing ? existing.time : '';
        renderCalendar();
      });
    });
    renderDayPack();

    const examList = $('examList');
    if (examList) {
      const sorted = [...state.exams].sort((a, b) => a.date.localeCompare(b.date));
      examList.innerHTML = sorted.length
        ? sorted
            .map(
              (e) =>
                `<div class="exam-row">
                  <div><b>${escHtml(formatDisplayDate(e.date))}</b> · ${escHtml(e.name)} ${
                    e.time ? `<span class="muted">(${escHtml(e.time)})</span>` : ''
                  }</div>
                  <button class="btn ghost" data-del-exam="${escHtml(e.date)}" type="button">REMOVE</button>
                </div>`
            )
            .join('')
        : '<p class="small muted">No examinations yet. Choose a date above to add one.</p>';

      examList.querySelectorAll<HTMLButtonElement>('[data-del-exam]').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.exams = state.exams.filter((e) => e.date !== btn.dataset.delExam);
          void save();
          showToast('Examination removed.');
        });
      });
    }
  }

  $('saveExam')?.addEventListener('click', () => {
    if (!selectedDate) {
      showToast('Select a calendar date first.');
      return;
    }
    const name = ($('examName') as HTMLInputElement | null)?.value.trim() || '';
    if (!name) {
      showToast('Enter the exam or subject name.');
      return;
    }
    const course = ($('examCourse') as HTMLInputElement | null)?.value.trim() || '';
    const time = ($('examTime') as HTMLInputElement | null)?.value.trim() || '';

    const next: Exam = { date: selectedDate, name, course, time };
    state.exams = state.exams.filter((e) => e.date !== selectedDate);
    state.exams.push(next);
    void save();
    showToast(`Saved ${name} on ${formatDisplayDate(selectedDate)}.`);
  });

  function generateDefaultRoute(): void {
    const sorted = [...state.exams].sort((a, b) => a.date.localeCompare(b.date));
    if (!sorted.length) {
      showToast('Add an examination first, and I will compose a plan around it.');
      return;
    }
    const startVal = ($('prepStart') as HTMLInputElement | null)?.value || state.prepStart;
    state.prepStart = startVal;
    const hoursVal = Number(($('dailyHours') as HTMLInputElement | null)?.value || state.dailyHours);
    state.dailyHours = Math.min(16, Math.max(1, hoursVal));

    state.tasks = state.tasks.filter((t) => !t.generated);
    const start = parseIsoDate(state.prepStart);
    const firstExam = parseIsoDate(sorted[0].date);
    const days = Math.max(1, Math.round((firstExam.getTime() - start.getTime()) / 86400000));
    const templates = [
      ['Map syllabus & key formulas', 'Exploration', 50],
      ['Solve core problem set', 'Systems Testing', 60],
      ['Timed mock & error review', 'Final Countdown', 45],
    ] as const;

    for (let i = 0; i < days; i++) {
      const d = new Date(start);
      d.setDate(d.getDate() + i);
      const exam = sorted[i % sorted.length];
      const tpl = templates[i % templates.length];
      state.tasks.push({
        id: `gen-${Date.now()}-${i}`,
        title: `${exam.name}: ${tpl[0]}`,
        subject: exam.name,
        date: toIsoDate(d),
        stage: tpl[1],
        mins: tpl[2],
        done: false,
        generated: true,
      });
    }
    void save();
    showToast('Your study plan has been composed.');
  }

  $('generateProtocolBtn')?.addEventListener('click', generateDefaultRoute);
  $('regenerate')?.addEventListener('click', generateDefaultRoute);

  // ==================== MISSION ARCHIVE & PDF READER ====================
  let activePdfUrl: string | null = null;
  let activePdfId: string | null = null;
  let pdfTimerInterval: number | null = null;
  let pdfTimerRunning = false;
  let pdfElapsedSec = 0;

  function loadPdfPositions(): Record<string, number> {
    try {
      const raw = localStorage.getItem(PDF_POS_KEY);
      return raw ? (JSON.parse(raw) as Record<string, number>) : {};
    } catch {
      return {};
    }
  }

  function savePdfPosition(fileId: string, page: number): void {
    const map = loadPdfPositions();
    map[fileId] = page;
    try {
      localStorage.setItem(PDF_POS_KEY, JSON.stringify(map));
    } catch {
      // ignore
    }
  }

  function updatePdfTimerBadge(): void {
    const badge = $('pdfReadingTimerBadge');
    if (badge) badge.textContent = `Reading time ${formatMmSs(pdfElapsedSec)}`;
  }

  function stopPdfTimer(): void {
    pdfTimerRunning = false;
    if (pdfTimerInterval !== null) {
      window.clearInterval(pdfTimerInterval);
      pdfTimerInterval = null;
    }
  }

  function startPdfTimer(): void {
    stopPdfTimer();
    pdfTimerRunning = true;
    pdfTimerInterval = window.setInterval(() => {
      if (pdfTimerRunning) {
        pdfElapsedSec += 1;
        updatePdfTimerBadge();
      }
    }, 1000);
  }

  async function openPdfReader(meta: ArchiveFileMeta, context?: string): Promise<void> {
    if (!db) return;
    const record = await idbGet<{ id: string; blob: Blob }>(db, STORES.ARCHIVE_BLOBS, meta.id);
    if (!record?.blob) {
      showToast('PDF binary not found in local vault.');
      return;
    }
    openPdfBlob(record.blob, meta.id, meta.name, meta.subject || 'General', context);
  }

  function openPdfBlob(blob: Blob, id: string, name: string, subject: string, context?: string): void {
    if (activePdfUrl) URL.revokeObjectURL(activePdfUrl);
    activePdfUrl = URL.createObjectURL(blob);
    activePdfId = id;
    pdfElapsedSec = 0;
    updatePdfTimerBadge();
    startPdfTimer();

    const panel = $('pdfReaderPanel');
    const frame = $('pdfFrame') as HTMLIFrameElement | null;
    const title = $('pdfReaderTitle');
    const metaEl = $('pdfReaderMeta');
    const pageInput = $('pdfPageBookmark') as HTMLInputElement | null;
    const lastPage = loadPdfPositions()[id] || 1;

    if (title) title.textContent = name;
    if (metaEl) metaEl.textContent = `${context ? `${context} · ` : ''}${subject} · bookmarked page ${lastPage}`;
    if (pageInput) pageInput.value = String(lastPage);
    if (frame) frame.src = `${activePdfUrl}#page=${lastPage}`;
    panel?.classList.remove('hide');
    document.body.classList.add('reading');
    const btn = $('pdfTimerToggle');
    if (btn) btn.textContent = 'PAUSE TIMER';
  }

  function closePdfReader(): void {
    stopPdfTimer();
    $('pdfReaderPanel')?.classList.add('hide');
    document.body.classList.remove('reading');
    const frame = $('pdfFrame') as HTMLIFrameElement | null;
    if (frame) frame.removeAttribute('src');
    if (activePdfUrl) {
      URL.revokeObjectURL(activePdfUrl);
      activePdfUrl = null;
    }
    activePdfId = null;
  }

  $('pdfTimerToggle')?.addEventListener('click', () => {
    const btn = $('pdfTimerToggle');
    pdfTimerRunning = !pdfTimerRunning;
    if (btn) btn.textContent = pdfTimerRunning ? 'PAUSE TIMER' : 'RESUME TIMER';
  });

  $('pdfSaveBookmarkBtn')?.addEventListener('click', () => {
    if (!activePdfId) return;
    const page = Math.max(1, Number(($('pdfPageBookmark') as HTMLInputElement | null)?.value || 1));
    savePdfPosition(activePdfId, page);
    showToast(`Bookmarked page ${page}.`);
  });

  $('pdfFullscreenBtn')?.addEventListener('click', () => {
    const frame = $('pdfFrame');
    if (frame && frame.requestFullscreen) {
      void frame.requestFullscreen();
    }
  });

  $('pdfCloseBtn')?.addEventListener('click', closePdfReader);

  function renderArchive(): void {
    const list = $('archiveList');
    const countLbl = $('archiveCountLabel');
    if (countLbl) countLbl.textContent = `${archiveFiles.length || 'None'}${archiveFiles.length ? ` file${archiveFiles.length === 1 ? '' : 's'}` : ' yet'}`;
    if (!list) return;

    const q = (($('archiveSearch') as HTMLInputElement | null)?.value || '').toLowerCase();
    const fmt = ($('archiveFilterType') as HTMLSelectElement | null)?.value || 'all';

    const filtered = archiveFiles.filter((f) => {
      const matchesQ =
        !q ||
        f.name.toLowerCase().includes(q) ||
        f.subject.toLowerCase().includes(q) ||
        f.tags.some((t) => t.toLowerCase().includes(q));
      if (!matchesQ) return false;
      if (fmt === 'all') return true;
      if (fmt === 'pdf') return f.mimeType === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf');
      if (fmt === 'image') return f.mimeType.startsWith('image/');
      if (fmt === 'text') return f.mimeType.startsWith('text/');
      if (fmt === 'audio') return f.mimeType.startsWith('audio/');
      return (
        f.mimeType !== 'application/pdf' &&
        !f.mimeType.startsWith('image/') &&
        !f.mimeType.startsWith('text/') &&
        !f.mimeType.startsWith('audio/')
      );
    });

    list.innerHTML = filtered.length
      ? filtered
          .map((f) => {
            const isPdf = f.mimeType === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf');
            return `<div class="task-row">
              <div>
                <div class="task-title">${escHtml(f.name)}</div>
                <div class="task-meta">${escHtml(f.subject || 'General')} · ${escHtml(
                  f.module || 'No module'
                )} · ${formatBytes(f.size)}</div>
              </div>
              <div style="display:flex;gap:6px;flex-wrap:wrap">
                ${isPdf ? `<button class="btn primary" data-open-pdf="${escHtml(f.id)}" type="button">READ PDF</button>` : ''}
                <button class="btn" data-dl-file="${escHtml(f.id)}" type="button">DOWNLOAD</button>
                <button class="btn ghost" data-del-file="${escHtml(f.id)}" type="button">DELETE</button>
              </div>
            </div>`;
          })
          .join('')
      : '<p class="small muted">No local study files stored yet. Upload PDFs, notes, images, or audio above.</p>';

    list.querySelectorAll<HTMLButtonElement>('[data-open-pdf]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const meta = archiveFiles.find((f) => f.id === btn.dataset.openPdf);
        if (meta) void openPdfReader(meta);
      });
    });

    list.querySelectorAll<HTMLButtonElement>('[data-dl-file]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!db) return;
        const meta = archiveFiles.find((f) => f.id === btn.dataset.dlFile);
        const rec = await idbGet<{ id: string; blob: Blob }>(db, STORES.ARCHIVE_BLOBS, btn.dataset.dlFile || '');
        if (!meta || !rec?.blob) return;
        const url = URL.createObjectURL(rec.blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = meta.name;
        a.click();
        URL.revokeObjectURL(url);
      });
    });

    list.querySelectorAll<HTMLButtonElement>('[data-del-file]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.delFile || '';
        if (db) {
          await idbDelete(db, STORES.ARCHIVE_META, id);
          await idbDelete(db, STORES.ARCHIVE_BLOBS, id);
        }
        archiveFiles = archiveFiles.filter((f) => f.id !== id);
        renderArchive();
        void refreshStorageTelemetry();
        showToast('File removed.');
      });
    });
  }

  $('archiveUploadBtn')?.addEventListener('click', async () => {
    const fileInput = $('archiveFileInput') as HTMLInputElement | null;
    const file = fileInput?.files?.[0];
    if (!file) {
      showToast('Choose a file to keep.');
      return;
    }
    const subject = ($('archiveSubject') as HTMLInputElement | null)?.value.trim() || 'General';
    const mod = ($('archiveModule') as HTMLInputElement | null)?.value.trim() || '';
    const tagsRaw = ($('archiveTags') as HTMLInputElement | null)?.value.trim() || '';
    const tags = tagsRaw ? tagsRaw.split(',').map((s) => s.trim()).filter(Boolean) : [];

    const id = `file-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const meta: ArchiveFileMeta = {
      id,
      name: file.name,
      subject,
      module: mod,
      topic: '',
      mimeType: file.type || 'application/octet-stream',
      size: file.size,
      description: '',
      tags,
      uploadedAt: new Date().toISOString(),
      notes: '',
      revised: false,
    };

    if (db) {
      await idbPut(db, STORES.ARCHIVE_BLOBS, { id, blob: file });
      await idbPut(db, STORES.ARCHIVE_META, meta);
    }
    archiveFiles.unshift(meta);
    if (fileInput) fileInput.value = '';
    renderArchive();
    void refreshStorageTelemetry();
    showToast(`${file.name} is now kept in the app.`);
  });

  $('archiveSearch')?.addEventListener('input', renderArchive);
  $('archiveFilterType')?.addEventListener('change', renderArchive);

  // ==================== ARCHIVE: LINKED FOLDER AS MISSION DOSSIERS ====================
  let vaultHandle: DirHandle | null = null;
  let vaultEntries: VaultEntry[] = [];
  let vaultName = '';
  let vaultOpen: string | null = null;
  let vaultNeedsReconnect = false;
  let vaultScanning = false;
  const DOSSIER_HUES = ['#f4b86c', '#8fe3ff', '#b9a0ff', '#ff9fb8', '#8ff0c6', '#ffd66e', '#9fb8ff', '#ffb38f'];

  /** A line-drawn stack of pages, the same image he plays for Files. */
  function dossierIcon(_hue: string, _uid: string): string {
    return `<svg class="dossier-svg" viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" aria-hidden="true">
      <path d="M15 9h17l7 7v25H15z" opacity=".35" transform="rotate(8 27 25)"/>
      <path d="M12 8h17l7 7v25H12z" opacity=".6" transform="rotate(3 24 24)"/>
      <path d="M9 7h17l7 7v27H9z" fill="#000"/>
      <path d="M26 7v7h7"/>
      <path d="M14 20h14M14 25h14M14 30h10M14 35h12" stroke-linecap="round" opacity=".75"/>
    </svg>`;
  }

  function setVaultStatus(): void {
    const st = $('vaultStatus');
    const btn = $('vaultConnectBtn');
    if (st) {
      st.textContent = vaultScanning
        ? 'SCANNING…'
        : vaultEntries.length
          ? `${vaultName.toUpperCase()} · ${vaultEntries.length} FILES`
          : vaultNeedsReconnect
            ? `${vaultName.toUpperCase()} · ACCESS PAUSED`
            : 'NO FOLDER LINKED';
    }
    if (btn) btn.textContent = vaultNeedsReconnect ? 'RECONNECT' : vaultEntries.length ? 'CHANGE FOLDER' : 'LINK FOLDER';
    $('vaultRescanBtn')?.classList.toggle('hide', !vaultHandle || vaultNeedsReconnect || !vaultEntries.length);
  }

  function renderVault(): void {
    const view = $('vaultView');
    const crumbs = $('vaultCrumbs');
    if (!view) return;
    setVaultStatus();
    const q = (($('vaultSearch') as HTMLInputElement | null)?.value || '').trim().toLowerCase();

    if (!vaultEntries.length) {
      if (crumbs) crumbs.innerHTML = '';
      view.innerHTML = `<div class="vault-empty">
          ${dossierIcon(DOSSIER_HUES[0], 'empty')}
          <h3>${vaultNeedsReconnect ? 'Folder access paused' : 'Link your study folder'}</h3>
          <p>${
            vaultNeedsReconnect
              ? 'Your browser asks to re-confirm folder access after a restart. One click and everything is back.'
              : 'Choose one folder on this computer. Each subfolder becomes a dossier. Your files stay exactly where they are; the app only reads them.'
          }</p>
          <button class="btn primary" data-vault-link type="button">${vaultNeedsReconnect ? 'RECONNECT' : 'LINK FOLDER'}</button>
        </div>`;
      view.querySelector('[data-vault-link]')?.addEventListener('click', () => void linkVault());
      return;
    }

    const dossiers = groupIntoDossiers(vaultEntries);
    let shown: VaultEntry[] = [];
    const row = (e: VaultEntry, i: number) => `<button class="vault-file" data-vf="${i}" type="button">
        <span class="kind-badge kind-${e.kind}">${KIND_LABEL[e.kind]}</span>
        <span class="vf-name">${escHtml(e.name)}</span>
        <span class="vf-path">${escHtml(e.path.slice(1).join(' / ') || e.path[0] || 'root')}</span>
        <span class="vf-size">${formatBytes(e.size)}</span>
        <span class="vf-act">${e.kind === 'pdf' ? 'READ' : 'OPEN'} ↗</span>
      </button>`;

    if (q) {
      shown = vaultEntries
        .filter((e) => e.name.toLowerCase().includes(q) || e.path.join('/').toLowerCase().includes(q))
        .slice(0, 300);
      if (crumbs) crumbs.innerHTML = `<span>SEARCH · ${shown.length} MATCH${shown.length === 1 ? '' : 'ES'}</span>`;
      view.innerHTML = shown.length
        ? `<div class="vault-files">${shown.map(row).join('')}</div>`
        : '<p class="small muted vault-none">No files match that search.</p>';
    } else if (vaultOpen !== null && dossiers.some((d) => d.key === vaultOpen)) {
      const d = dossiers.find((x) => x.key === vaultOpen)!;
      shown = d.entries;
      if (crumbs) {
        crumbs.innerHTML = `<button type="button" data-crumb-root>ALL DOSSIERS</button><i>/</i><span>${escHtml(
          d.codename
        )} · ${escHtml(d.title.toUpperCase())}</span>`;
        crumbs.querySelector('[data-crumb-root]')?.addEventListener('click', () => {
          vaultOpen = null;
          renderVault();
        });
      }
      view.innerHTML = `<div class="vault-files">${shown.map(row).join('')}</div>`;
    } else {
      vaultOpen = null;
      if (crumbs) crumbs.innerHTML = `<span>${dossiers.length} DOSSIER${dossiers.length === 1 ? '' : 'S'} · ${formatBytes(
        vaultEntries.reduce((a, e) => a + e.size, 0)
      )}</span>`;
      view.innerHTML = `<div class="dossier-grid">${dossiers
        .map((d) => {
          const hue = DOSSIER_HUES[d.index % DOSSIER_HUES.length];
          const kinds = (Object.entries(d.kinds) as Array<[FileKind, number]>)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 3)
            .map(([k, n]) => `<span class="kind-badge kind-${k}">${KIND_LABEL[k]} ${n}</span>`)
            .join('');
          return `<button class="dossier" type="button" data-dossier="${escHtml(d.key)}" style="--hue:${hue}">
              <span class="dossier-icon">${dossierIcon(hue, String(d.index))}</span>
              <span class="dossier-code">${escHtml(d.codename)}</span>
              <span class="dossier-title">${escHtml(d.title)}</span>
              <span class="dossier-meta">${d.entries.length} FILE${d.entries.length === 1 ? '' : 'S'} · ${formatBytes(d.size)}</span>
              <span class="dossier-kinds">${kinds}</span>
            </button>`;
        })
        .join('')}</div>`;
      view.querySelectorAll<HTMLButtonElement>('[data-dossier]').forEach((b) => {
        b.addEventListener('click', () => {
          vaultOpen = b.dataset.dossier ?? '';
          renderVault();
          $('vaultView')?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
        });
      });
    }

    view.querySelectorAll<HTMLButtonElement>('[data-vf]').forEach((b) => {
      b.addEventListener('click', () => {
        const e = shown[Number(b.dataset.vf)];
        if (e) void openVaultEntry(e);
      });
    });
  }

  async function openVaultEntry(e: VaultEntry, context?: string): Promise<void> {
    let f: File;
    try {
      f = await e.getFile();
    } catch {
      showToast('That file moved or is locked. Try RESCAN.');
      return;
    }
    if (e.kind === 'pdf') {
      openPdfBlob(f, vaultRef(entryPath(e)), e.name, e.path[0] || vaultName, context);
      return;
    }
    const url = URL.createObjectURL(f);
    window.open(url, '_blank', 'noopener');
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  async function scanVault(): Promise<void> {
    if (!vaultHandle) return;
    vaultScanning = true;
    setVaultStatus();
    try {
      vaultEntries = await scanDirectory(vaultHandle);
    } catch {
      vaultEntries = [];
      showToast('Could not read that folder.');
    }
    vaultScanning = false;
    renderVault();
    refreshMaterialViews();
  }

  async function linkVault(): Promise<void> {
    if (vaultNeedsReconnect && vaultHandle) {
      if (await ensurePermission(vaultHandle, true)) {
        vaultNeedsReconnect = false;
        await scanVault();
      }
      return;
    }
    if (!supportsFolderAccess()) {
      ($('vaultFallbackInput') as HTMLInputElement | null)?.click();
      return;
    }
    const h = await pickFolder();
    if (!h) return;
    vaultHandle = h;
    vaultName = h.name;
    vaultOpen = null;
    if (db) await saveHandle(db, STORES.META, h).catch(() => undefined);
    await scanVault();
    const n = groupIntoDossiers(vaultEntries).length;
    atlasSay(`Folder "${vaultName}" linked. I sorted ${vaultEntries.length} files into ${n} dossier${n === 1 ? '' : 's'}.`);
  }

  async function restoreVault(): Promise<void> {
    if (!db || !supportsFolderAccess()) {
      renderVault();
      return;
    }
    try {
      const h = await loadHandle(db, STORES.META);
      if (!h) {
        renderVault();
        return;
      }
      vaultHandle = h;
      vaultName = h.name;
      if (await ensurePermission(h, false)) await scanVault();
      else {
        vaultNeedsReconnect = true;
        renderVault();
      }
    } catch {
      renderVault();
    }
  }

  $('vaultConnectBtn')?.addEventListener('click', () => void linkVault());
  $('vaultRescanBtn')?.addEventListener('click', () => void scanVault());
  $('vaultSearch')?.addEventListener('input', () => renderVault());
  $('vaultFallbackInput')?.addEventListener('change', (ev) => {
    const files = (ev.target as HTMLInputElement).files;
    if (!files || !files.length) return;
    vaultEntries = entriesFromFileList(files);
    const first = files[0] as File & { webkitRelativePath?: string };
    vaultName = (first.webkitRelativePath || 'Folder').split('/')[0];
    vaultHandle = null;
    vaultOpen = null;
    renderVault();
    refreshMaterialViews();
  });

  // ==================== STUDY MATERIAL LINKS (objectives & days) ====================
  const storedName = (id: string) => archiveFiles.find((f) => f.id === id)?.name;

  function materialStatus(ref: string): 'ok' | 'paused' | 'missing' {
    const r = parseRef(ref);
    if (r.kind === 'stored') return archiveFiles.some((f) => f.id === r.id) ? 'ok' : 'missing';
    if (vaultEntries.some((e) => entryPath(e) === r.path)) return 'ok';
    return vaultNeedsReconnect || !vaultEntries.length ? 'paused' : 'missing';
  }

  function matChipsHtml(refs: readonly string[] | undefined, opts: { owner?: string; removable?: boolean } = {}): string {
    return (refs ?? [])
      .map((ref) => {
        const st = materialStatus(ref);
        const name = refFileName(ref, storedName);
        const kind = fileKind(name);
        const tip = st === 'missing' ? 'Not found: moved or renamed?' : st === 'paused' ? 'Reconnects your folder, then opens' : 'Open';
        return `<span class="mat-chip ${st}"><button type="button" class="mat-open" data-open-mat="${escHtml(ref)}" data-mat-owner="${escHtml(
          opts.owner ?? ''
        )}" title="${tip}"><span class="kind-badge kind-${kind}">${KIND_LABEL[kind]}</span><span class="mat-name">${escHtml(name)}</span><span class="mat-go">↗</span></button>${
          opts.removable ? `<button type="button" class="mat-x" data-remove-mat="${escHtml(ref)}" aria-label="Remove ${escHtml(name)}">×</button>` : ''
        }</span>`;
      })
      .join('');
  }

  const attachBtnHtml = (taskId: string, count: number) =>
    `<button type="button" class="mat-clip" data-attach-task="${escHtml(taskId)}" title="Attach study material" aria-label="Attach study material">${
      count ? 'FILES' : '+ MATERIAL'
    }</button>`;

  function prefillTimerFor(task: MissionTask): void {
    if (timerState.running || getTimerElapsedMs() > 0) return;
    const subj = $('timerSubject') as HTMLInputElement | null;
    const topic = $('timerTopic') as HTMLInputElement | null;
    if (subj) subj.value = task.subject || '';
    if (topic) topic.value = task.title;
  }

  async function openMaterial(ref: string, ownerTaskId?: string): Promise<void> {
    const task = ownerTaskId ? state.tasks.find((t) => t.id === ownerTaskId) : undefined;
    const context = task ? `For “${task.title}”` : undefined;
    if (task) prefillTimerFor(task);
    const r = parseRef(ref);
    const name = refFileName(ref, storedName);

    if (r.kind === 'stored') {
      const meta = archiveFiles.find((f) => f.id === r.id);
      if (!meta) {
        showToast('That stored copy was deleted from the app.');
        return;
      }
      if (meta.mimeType === 'application/pdf' || meta.name.toLowerCase().endsWith('.pdf')) {
        await openPdfReader(meta, context);
        return;
      }
      const rec = db ? await idbGet<{ id: string; blob: Blob }>(db, STORES.ARCHIVE_BLOBS, meta.id) : undefined;
      if (!rec?.blob) {
        showToast('File data not found in the local vault.');
        return;
      }
      const url = URL.createObjectURL(rec.blob);
      window.open(url, '_blank', 'noopener');
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      return;
    }

    let entry = vaultEntries.find((e) => entryPath(e) === r.path);
    if (!entry && vaultHandle && vaultNeedsReconnect) {
      if (await ensurePermission(vaultHandle, true)) {
        vaultNeedsReconnect = false;
        await scanVault();
        entry = vaultEntries.find((e) => entryPath(e) === r.path);
      }
    }
    if (!entry) {
      showToast(
        vaultEntries.length
          ? `“${name}” isn't in the linked folder any more. Was it moved or renamed?`
          : 'Link your study folder in Files to open this.'
      );
      return;
    }
    await openVaultEntry(entry, context);
  }

  // ----- picker -----
  let pickerSel: string[] = [];
  let pickerDone: ((refs: string[]) => void) | null = null;

  interface PickItem {
    ref: string;
    name: string;
    where: string;
    kind: FileKind;
  }

  function pickerItems(): PickItem[] {
    const items: PickItem[] = vaultEntries.map((e) => ({
      ref: vaultRef(entryPath(e)),
      name: e.name,
      where: e.path.join(' / ') || vaultName,
      kind: e.kind,
    }));
    for (const f of archiveFiles) {
      items.push({ ref: storedRef(f.id), name: f.name, where: `Stored in app · ${f.subject || 'General'}`, kind: fileKind(f.name) });
    }
    // keep already-attached refs visible (even if missing) so they can be removed
    for (const ref of pickerSel) {
      if (!items.some((i) => i.ref === ref)) {
        const name = refFileName(ref, storedName);
        items.push({ ref, name, where: 'Not found right now', kind: fileKind(name) });
      }
    }
    return items;
  }

  function updatePickerCount(): void {
    const c = $('matPickCount');
    if (c) c.textContent = `${pickerSel.length} selected`;
  }

  function renderPicker(): void {
    const list = $('matPickList');
    if (!list) return;
    const q = (($('matPickSearch') as HTMLInputElement | null)?.value || '').trim().toLowerCase();
    const all = pickerItems();
    const hits = all
      .filter((i) => !q || i.name.toLowerCase().includes(q) || i.where.toLowerCase().includes(q))
      .sort((a, b) => Number(pickerSel.includes(b.ref)) - Number(pickerSel.includes(a.ref)) || a.where.localeCompare(b.where) || a.name.localeCompare(b.name))
      .slice(0, 250);

    const banner = vaultNeedsReconnect
      ? `<div class="mat-pick-banner">Your folder "${escHtml(vaultName)}" needs one click to reconnect. <button type="button" class="btn" data-picker-link>RECONNECT</button></div>`
      : !vaultEntries.length
        ? `<div class="mat-pick-banner">Link your study folder to pick files from it. <button type="button" class="btn primary" data-picker-link>LINK FOLDER</button></div>`
        : '';

    list.innerHTML =
      banner +
      (hits.length
        ? hits
            .map(
              (i) => `<button type="button" class="mat-pick${pickerSel.includes(i.ref) ? ' on' : ''}" data-pick="${escHtml(i.ref)}">
                <span class="mat-check" aria-hidden="true"></span>
                <span class="kind-badge kind-${i.kind}">${KIND_LABEL[i.kind]}</span>
                <span class="mp-name">${escHtml(i.name)}</span>
                <span class="mp-where">${escHtml(i.where)}</span>
              </button>`
            )
            .join('')
        : `<p class="small muted mat-pick-none">${all.length ? 'No files match that search.' : 'No study files yet.'}</p>`);
    updatePickerCount();
  }

  function openMaterialPicker(title: string, sub: string, initial: readonly string[], onDone: (refs: string[]) => void): void {
    pickerSel = [...initial];
    pickerDone = onDone;
    const t = $('matPickTitle');
    if (t) t.textContent = title;
    const st = $('matPickSub');
    if (st) st.textContent = sub;
    const search = $('matPickSearch') as HTMLInputElement | null;
    if (search) search.value = '';
    renderPicker();
    $('materialModal')?.classList.add('open');
    window.setTimeout(() => search?.focus(), 50);
  }

  function closeMaterialPicker(): void {
    $('materialModal')?.classList.remove('open');
    pickerDone = null;
  }

  $('matPickList')?.addEventListener('click', (ev) => {
    const target = ev.target as Element;
    if (target.closest('[data-picker-link]')) {
      void linkVault().then(renderPicker);
      return;
    }
    const b = target.closest<HTMLElement>('[data-pick]');
    if (!b) return;
    pickerSel = toggleRef(pickerSel, b.dataset.pick || '');
    b.classList.toggle('on', pickerSel.includes(b.dataset.pick || ''));
    updatePickerCount();
  });
  $('matPickSearch')?.addEventListener('input', renderPicker);
  $('matPickCancel')?.addEventListener('click', closeMaterialPicker);
  $('matPickDone')?.addEventListener('click', () => {
    const cb = pickerDone;
    const refs = [...pickerSel];
    closeMaterialPicker();
    cb?.(refs);
  });

  // ----- attaching -----
  function attachToTask(taskId: string): void {
    const task = state.tasks.find((t) => t.id === taskId);
    if (!task) return;
    openMaterialPicker('Attach study material', `Objective: ${task.title}`, task.resourceIds ?? [], (refs) => {
      task.resourceIds = refs;
      task.updatedAt = new Date().toISOString();
      void save();
      showToast(refs.length ? `${refs.length} file${refs.length === 1 ? '' : 's'} linked to this objective.` : 'Material removed from this objective.');
    });
  }

  function dayPackDate(): string {
    return selectedDate || toIsoDate(now);
  }

  $('dayPackAttach')?.addEventListener('click', () => {
    const date = dayPackDate();
    openMaterialPicker('Pin material to this day', formatDisplayDate(date), state.dayMaterials?.[date] ?? [], (refs) => {
      state.dayMaterials = setDayRefs(state.dayMaterials, date, refs);
      void save();
    });
  });
  $('dayPackDay')?.addEventListener('click', (ev) => {
    const x = (ev.target as Element).closest<HTMLElement>('[data-remove-mat]');
    if (!x) return;
    const date = dayPackDate();
    state.dayMaterials = setDayRefs(state.dayMaterials, date, (state.dayMaterials?.[date] ?? []).filter((r) => r !== x.dataset.removeMat));
    void save();
  });

  // Draft material for the "new objective" form
  let draftMaterials: string[] = [];
  function renderDraftMaterials(): void {
    const host = $('newTaskMaterials');
    if (host) host.innerHTML = matChipsHtml(draftMaterials, { removable: true });
    const btn = $('newTaskAttach');
    if (btn) btn.textContent = draftMaterials.length ? 'EDIT MATERIAL' : '+ ATTACH MATERIAL';
  }
  $('newTaskAttach')?.addEventListener('click', () => {
    const title = (($('newTaskTitle') as HTMLInputElement | null)?.value || '').trim();
    openMaterialPicker('Attach study material', title ? `Objective: ${title}` : 'For the new objective', draftMaterials, (refs) => {
      draftMaterials = refs;
      renderDraftMaterials();
    });
  });
  $('newTaskMaterials')?.addEventListener('click', (ev) => {
    const x = (ev.target as Element).closest<HTMLElement>('[data-remove-mat]');
    if (!x) return;
    draftMaterials = draftMaterials.filter((r) => r !== x.dataset.removeMat);
    renderDraftMaterials();
  });

  // One handler for every "open material" chip and attach button in the app
  document.addEventListener('click', (ev) => {
    const target = ev.target as Element | null;
    if (!target?.closest) return;
    if (target.closest('#newTaskMaterials')) {
      const open = target.closest<HTMLElement>('[data-open-mat]');
      if (open) {
        ev.preventDefault();
        void openMaterial(open.dataset.openMat || '');
      }
      return;
    }
    const open = target.closest<HTMLElement>('[data-open-mat]');
    if (open) {
      ev.preventDefault();
      void openMaterial(open.dataset.openMat || '', open.dataset.matOwner || undefined);
      return;
    }
    const clip = target.closest<HTMLElement>('[data-attach-task]');
    if (clip) {
      ev.preventDefault();
      attachToTask(clip.dataset.attachTask || '');
    }
  });

  document.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    if ($('materialModal')?.classList.contains('open')) closeMaterialPicker();
    else if (!$('pdfReaderPanel')?.classList.contains('hide')) closePdfReader();
  });

  function renderDayPack(): void {
    const date = dayPackDate();
    const today = toIsoDate(now);
    const title = $('dayPackTitle');
    if (title) {
      title.textContent = parseIsoDate(date).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' });
    }
    const kicker = $('dayPackKicker');
    const blockedFor = state.blocked?.[date];
    if (kicker) kicker.textContent = `${date === today ? 'Today' : 'This day'}${blockedFor ? ` · reserved for ${blockedFor}` : ''}`;

    const dayRefs = state.dayMaterials?.[date] ?? [];
    const dayHost = $('dayPackDay');
    if (dayHost) {
      dayHost.innerHTML = dayRefs.length
        ? matChipsHtml(dayRefs, { removable: true })
        : '<span class="small muted">Nothing pinned to this day yet. Pin the notes and papers you plan to use.</span>';
    }
    const tasksHost = $('dayPackTasks');
    if (tasksHost) {
      const tasks = state.tasks.filter((t) => t.date === date);
      tasksHost.innerHTML = tasks.length
        ? tasks
            .map(
              (t) => `<div class="pack-task${t.done ? ' done' : ''}">
                <div class="pack-task-head"><span class="task-title">${escHtml(t.title)}</span><span class="task-meta">${escHtml(t.subject)} · ${t.mins}m</span>${attachBtnHtml(
                  t.id,
                  t.resourceIds?.length ?? 0
                )}</div>
                ${t.resourceIds?.length ? `<div class="mat-chips">${matChipsHtml(t.resourceIds, { owner: t.id })}</div>` : ''}
              </div>`
            )
            .join('')
        : '';
    }
  }

  function refreshMaterialViews(): void {
    renderMissionControl();
    renderCalendar();
    renderTasks();
  }

  // ==================== SPOTIFY NOW PLAYING ====================
  let np: NowPlaying | null = null;

  // your own music files (the local player); declared here so the record can use them
  const audioEl = new Audio();
  audioEl.volume = 0.8;
  const audioQueue: LocalAudioTrack[] = [];
  let audioIndex = -1;
  /** Start the song; an interrupted start (pressing pause or another song at once) is not an error. */
  const playAudio = () => {
    audioEl.play().catch((e: unknown) => {
      if (!(e instanceof DOMException && e.name === 'AbortError')) showToast('That song could not be played. It may be in a format this browser does not read.');
    });
  };
  /** A file name as a song title: no extension, no leading track number, no underscores. */
  const songName = (name: string) =>
    name
      .replace(/\.[a-z0-9]{2,5}$/i, '')
      .replace(/[_]+/g, ' ')
      .replace(/^\s*(?:\d{1,3}|[A-D]\d{1,2})(?:\s*[-.)]\s*|\s+)(?=\S)/, '')
      .replace(/\s{2,}/g, ' ')
      .trim() || name;
  const localLoaded = () => audioIndex >= 0 && !!audioQueue[audioIndex];
  const localPlaying = () => localLoaded() && !audioEl.paused;
  let musicHandle: DirHandle | null = null;
  let musicNeedsReconnect = false;

  // ==================== THE RECORD PLAYER ====================
  // Shows the Spotify track when one is playing; otherwise plays sound generated on this device.
  const noise = createNoisePlayer();
  const recordEl = $('record');
  const recordMenu = $('recordMenu');
  const noiseVols = Array.from(document.querySelectorAll<HTMLInputElement>('.noise-volume'));
  noiseVols.forEach((v) => (v.value = String(noise.volume())));
  function spotifyOnRecord(): boolean {
    return isSpotifyConnected() && !!np && np.isPlaying;
  }
  function renderRecord(): void {
    if (!recordEl) return;
    const set = (id: string, v: string) => {
      const el = $(id);
      if (el) el.textContent = v;
    };
    const label = $('recordLabel');
    let spinning = false;
    const song = localLoaded() ? songName(audioQueue[audioIndex].name) : '';
    if (localPlaying()) {
      spinning = true;
      set('recordKicker', 'Your music');
      set('recordTitle', song);
      set('recordSub', audioQueue.length > 1 ? `${audioIndex + 1} of ${audioQueue.length}` : 'Playing');
      if (label) label.style.backgroundImage = '';
    } else if (spotifyOnRecord() && np) {
      spinning = true;
      set('recordKicker', 'Spotify');
      set('recordTitle', np.title);
      set('recordSub', np.artists);
      if (label) label.style.backgroundImage = np.art ? `url("${np.art}")` : '';
    } else if (noise.isPlaying()) {
      spinning = true;
      set('recordKicker', 'On the record');
      set('recordTitle', NOISE_LABEL[noise.color()]);
      set('recordSub', 'Looping softly');
      if (label) label.style.backgroundImage = '';
    } else if (localLoaded()) {
      set('recordKicker', 'Your music · paused');
      set('recordTitle', song);
      set('recordSub', 'Press the record to play');
      if (label) label.style.backgroundImage = '';
    } else if (audioQueue.length || (musicHandle && musicNeedsReconnect)) {
      set('recordKicker', 'Your music');
      set('recordTitle', audioQueue.length ? songName(audioQueue[0].name) : musicHandle!.name);
      set('recordSub', audioQueue.length ? 'Press the record to play' : 'Press the record to allow your folder');
      if (label) label.style.backgroundImage = '';
    } else if (isSpotifyConnected() && np) {
      set('recordKicker', 'Spotify · paused');
      set('recordTitle', np.title);
      set('recordSub', np.artists);
      if (label) label.style.backgroundImage = np.art ? `url("${np.art}")` : '';
    } else {
      set('recordKicker', 'On the record');
      set('recordTitle', NOISE_LABEL[noise.color()]);
      set('recordSub', 'Press the record to play');
      if (label) label.style.backgroundImage = '';
    }
    recordEl.classList.toggle('is-spinning', spinning);
    const songEl = $('recordSong');
    if (songEl) songEl.textContent = song || 'No songs added yet';
    $('recordMusicRow')?.classList.toggle('empty', !audioQueue.length);
    recordEl.classList.toggle('is-spotify', isSpotifyConnected() && !!np && (spinning ? spotifyOnRecord() : !noise.isPlaying()));
    document.querySelectorAll<HTMLButtonElement>('[data-noise]').forEach((b) => {
      b.classList.toggle('on', noise.isPlaying() && b.dataset.noise === noise.color());
    });
  }
  // one sound at a time: your music and the ambience make way for each other
  noise.onChange(() => {
    if (noise.isPlaying() && localPlaying()) audioEl.pause();
    renderRecord();
  });
  audioEl.addEventListener('play', () => {
    if (noise.isPlaying()) noise.stop();
    renderRecord();
  });
  audioEl.addEventListener('pause', renderRecord);
  $('recordPrev')?.addEventListener('click', () => {
    if (audioQueue.length) playTrackAt((Math.max(audioIndex, 0) - 1 + audioQueue.length) % audioQueue.length);
  });
  $('recordNext')?.addEventListener('click', () => {
    if (audioQueue.length) playTrackAt((audioIndex + 1) % audioQueue.length);
  });
  $('recordAdd')?.addEventListener('click', () => {
    if (!musicHandle || musicNeedsReconnect) void linkMusicFolder();
    else $('localAudioInput')?.click();
  });
  $('recordDisc')?.addEventListener('click', async () => {
    if (localPlaying()) {
      audioEl.pause();
    } else if (spotifyOnRecord()) {
      await spotifyAction('pause');
    } else if (noise.isPlaying()) {
      noise.stop();
    } else if (localLoaded()) {
      if (audioEl.src) playAudio();
      else playTrackAt(audioIndex);
    } else if (musicNeedsReconnect && musicHandle) {
      // a click is what the browser needs to allow the folder again
      if (await ensurePermission(musicHandle, true)) {
        await loadMusicFolder(musicHandle);
        if (audioQueue.length) playTrackAt(0);
      }
    } else if (audioQueue.length) {
      playTrackAt(0);
    } else if (isSpotifyConnected() && np) {
      await spotifyAction('play');
    } else {
      await noise.play();
    }
    renderRecord();
  });
  const setMenu = (open: boolean) => {
    if (!recordMenu) return;
    recordMenu.hidden = !open;
    $('recordText')?.setAttribute('aria-expanded', String(open));
  };
  $('recordText')?.addEventListener('click', () => setMenu(!!recordMenu?.hidden));
  document.addEventListener('pointerdown', (e) => {
    if (recordEl && !recordEl.contains(e.target as Node)) setMenu(false);
  });
  document.querySelectorAll<HTMLButtonElement>('[data-noise]').forEach((b) => {
    b.addEventListener('click', async () => {
      const c = b.dataset.noise as NoiseColor;
      if (noise.isPlaying() && noise.color() === c) noise.stop();
      else {
        if (spotifyOnRecord()) await spotifyAction('pause');
        await noise.play(c);
      }
    });
  });
  noiseVols.forEach((v) =>
    v.addEventListener('input', () => {
      noise.setVolume(Number(v.value));
      noiseVols.forEach((o) => o !== v && (o.value = v.value));
    })
  );
  $('recordMusic')?.addEventListener('click', () => {
    setMenu(false);
    showPage('music');
  });
  const PLAY_ICON = '<svg viewBox="0 0 24 24"><path d="M8 5.5v13l11-6.5z"/></svg>';
  const PAUSE_ICON = '<svg viewBox="0 0 24 24"><path d="M6.5 5h4v14h-4zM13.5 5h4v14h-4z"/></svg>';
  const fmtMs = (ms: number) => {
    const sec = Math.max(0, Math.floor(ms / 1000));
    return `${Math.floor(sec / 60)}:${pad2(sec % 60)}`;
  };
  const npProgress = () =>
    np ? Math.min(np.durationMs, np.progressMs + (np.isPlaying ? Date.now() - np.fetchedAt : 0)) : 0;

  function tickSpotify(): void {
    if (!np) return;
    const pos = npProgress();
    const pct = np.durationMs ? (pos / np.durationMs) * 100 : 0;
    const set = (id: string, v: string) => {
      const el = $(id);
      if (el) el.textContent = v;
    };
    set('spPos', fmtMs(pos));
    set('spDur', fmtMs(np.durationMs));
    const f1 = $('spFill');
    if (f1) f1.style.width = `${pct}%`;
    const f2 = $('npFill');
    if (f2) f2.style.width = `${pct}%`;
  }

  function renderSpotify(): void {
    const connected = isSpotifyConnected();
    $('spSetup')?.classList.toggle('hide', connected);
    $('spLive')?.classList.toggle('hide', !connected || !np);
    $('spIdle')?.classList.toggle('hide', !connected || !!np);
    $('npBar')?.classList.toggle('hide', !connected || !np);
    document.body.classList.toggle('has-np', connected && !!np);
    // when a song starts on Spotify, the generated sound makes way for it
    if (np?.isPlaying && noise.isPlaying()) noise.stop();
    renderRecord();

    const redirect = $('spRedirect');
    if (redirect) redirect.textContent = spotifyRedirectUri();
    const cid = $('spClientId') as HTMLInputElement | null;
    if (cid && !cid.value) cid.value = spotifyClientId();

    if (!np) return;
    const set = (id: string, v: string) => {
      const el = $(id);
      if (el) el.textContent = v;
    };
    set('spTitle', np.title);
    set('spArtist', np.artists);
    set('spAlbum', np.album);
    set('spState', np.isPlaying ? 'NOW PLAYING' : 'PAUSED');
    set('npTitle', np.title);
    set('npArtist', np.artists);
    const art = np.art || '';
    ($('spArt') as HTMLImageElement | null)?.setAttribute('src', art);
    ($('npArt') as HTMLImageElement | null)?.setAttribute('src', art);
    const amb = $('spAmbient');
    if (amb) amb.style.backgroundImage = art ? `url("${art}")` : 'none';
    const open = $('spOpen') as HTMLAnchorElement | null;
    if (open) open.href = np.url || 'https://open.spotify.com';
    const icon = np.isPlaying ? PAUSE_ICON : PLAY_ICON;
    const b1 = $('spPlay');
    if (b1) b1.innerHTML = icon;
    const b2 = $('npPlay');
    if (b2) b2.innerHTML = icon;
    $('spotifyCard')?.classList.toggle('is-playing', np.isPlaying);
    $('npBar')?.classList.toggle('is-playing', np.isPlaying);
    tickSpotify();
  }

  let spotifyRefused = false;
  let spotifyRetryAt = Number(localStorage.getItem('spotify-retry-at') || 0);
  let spotifyRefusedSaved = spotifyRetryAt > Date.now();
  async function pollSpotify(): Promise<void> {
    if (!isSpotifyConnected() || document.hidden) return;
    // Spotify refused (owner has no Premium): ask again only every few hours, not every 5 s
    if ((spotifyRefused || spotifyRefusedSaved) && Date.now() < spotifyRetryAt) {
      if (!spotifyRefused) {
        // known from an earlier launch: show the explanation without asking Spotify again
        spotifyRefusedSaved = false;
        spotifyRefused = true;
        const t = $('spIdleTitle');
        const n = $('spIdleNote');
        if (t) t.textContent = 'Spotify is refusing this app.';
        if (n) n.textContent = 'Spotify only answers developer apps whose owner has Premium. Your link is fine; it will be tried again later.';
        const fold = $('spFoldNote');
        if (fold) fold.textContent = 'Linked, but Spotify needs Premium';
        renderSpotify();
      }
      return;
    }
    const r = await fetchNowPlaying();
    const refused = r === 'owner-premium';
    if (refused !== spotifyRefused) {
      spotifyRefused = refused;
      if (!refused) localStorage.removeItem('spotify-retry-at');
      const t = $('spIdleTitle');
      const n = $('spIdleNote');
      if (t) t.textContent = refused ? 'Spotify is refusing this app.' : 'Nothing playing right now.';
      if (n)
        n.textContent = refused
          ? 'Spotify now only answers developer apps whose owner (the account that created the app in the developer dashboard) has Premium. Your link is fine; Spotify simply will not share what is playing until that account has Premium, and it can take a few hours to take effect after upgrading.'
          : 'Start a song in Spotify on any device and it appears here within a few seconds.';
    }
    const foldNote = $('spFoldNote');
    if (foldNote) foldNote.textContent = refused ? 'Linked, but Spotify needs Premium' : 'Linked';
    if (refused) {
      spotifyRetryAt = Date.now() + 3 * 3600 * 1000;
      localStorage.setItem('spotify-retry-at', String(spotifyRetryAt));
      np = null;
      renderSpotify();
      return;
    }
    if (r === 'offline') {
      if (!isSpotifyConnected()) {
        np = null;
        renderSpotify();
      }
      return;
    }
    np = r;
    renderSpotify();
  }

  async function spotifyAction(action: 'play' | 'pause' | 'next' | 'previous'): Promise<void> {
    const r = await spotifyControl(action);
    if (r === 'premium') {
      showToast('Spotify only allows play, pause and skip from other apps with Premium.');
      return;
    }
    if (r === 'nodevice') {
      showToast('Open Spotify on a device first, then try again.');
      return;
    }
    if (r === 'error') {
      showToast('Spotify did not respond. Try again in a moment.');
      return;
    }
    if (np && (action === 'play' || action === 'pause')) {
      np = { ...np, isPlaying: action === 'play', progressMs: npProgress(), fetchedAt: Date.now() };
      renderSpotify();
    }
    window.setTimeout(() => void pollSpotify(), 700);
  }

  const togglePlay = () => void spotifyAction(np?.isPlaying ? 'pause' : 'play');
  $('spPlay')?.addEventListener('click', togglePlay);
  $('npPlay')?.addEventListener('click', (e) => {
    e.stopPropagation();
    togglePlay();
  });
  $('spNext')?.addEventListener('click', () => void spotifyAction('next'));
  $('spPrev')?.addEventListener('click', () => void spotifyAction('previous'));
  const npBarEl = $('npBar');
  npBarEl?.addEventListener('click', () => showPage('music'));
  npBarEl?.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key === 'Enter') showPage('music');
  });
  const doDisconnect = () => {
    spotifyDisconnect();
    np = null;
    renderSpotify();
    showToast('Spotify disconnected. Tokens removed from this device.');
  };
  $('spDisconnect')?.addEventListener('click', doDisconnect);
  $('spDisconnect2')?.addEventListener('click', doDisconnect);
  $('spCopyRedirect')?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(spotifyRedirectUri());
      showToast('Redirect URI copied.');
    } catch {
      showToast(spotifyRedirectUri());
    }
  });
  $('spConnectBtn')?.addEventListener('click', () => {
    const id = (($('spClientId') as HTMLInputElement | null)?.value || '').trim();
    if (!/^[0-9a-f]{32}$/i.test(id)) {
      showToast('That does not look like a Spotify Client ID (32 letters/numbers).');
      return;
    }
    setSpotifyClientId(id);
    if (needsLoopbackSwitch()) {
      // Spotify only redirects back to 127.0.0.1; the login must start there too (same-origin PKCE state).
      showToast('Reopening at 127.0.0.1 (Spotify requires it). Press CONNECT once more there.');
      window.setTimeout(() => location.assign(spotifyRedirectUri()), 1400);
      return;
    }
    void spotifyLogin(id);
  });

  window.setInterval(() => void pollSpotify(), 5000);
  window.setInterval(tickSpotify, 1000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void pollSpotify();
  });
  renderSpotify();
  void pollSpotify();
  void restoreVault();

  // ==================== MISSION LOG & TASKS ====================
  function openTaskModal(): void {
    const d = $('newTaskDate') as HTMLInputElement | null;
    if (d && !d.value) d.value = toIsoDate(now);
    draftMaterials = [];
    renderDraftMaterials();
    $('taskModal')?.classList.add('open');
  }

  $('openAddTask')?.addEventListener('click', openTaskModal);
  $('cancelTask')?.addEventListener('click', () => $('taskModal')?.classList.remove('open'));

  $('saveTask')?.addEventListener('click', () => {
    const title = ($('newTaskTitle') as HTMLInputElement | null)?.value.trim() || '';
    if (!title) {
      showToast('What would you like to study?');
      return;
    }
    const task: MissionTask = {
      id: `task-${Date.now()}`,
      title,
      subject: ($('newTaskSubject') as HTMLInputElement | null)?.value.trim() || 'General',
      date: ($('newTaskDate') as HTMLInputElement | null)?.value || toIsoDate(now),
      stage: ($('newTaskStage') as HTMLSelectElement | null)?.value || 'Custom',
      mins: Math.max(5, Number(($('newTaskMins') as HTMLInputElement | null)?.value || 45)),
      done: false,
      generated: false,
      resourceIds: draftMaterials.length ? [...draftMaterials] : undefined,
      updatedAt: new Date().toISOString(),
    };
    draftMaterials = [];
    state.tasks.push(task);
    const titleInp = $('newTaskTitle') as HTMLInputElement | null;
    if (titleInp) titleInp.value = '';
    $('taskModal')?.classList.remove('open');
    void save();
    showToast('Added to your agenda.');
  });

  function renderTasks(): void {
    const host = $('allTasks');
    if (!host) return;
    const q = (($('taskSearch') as HTMLInputElement | null)?.value || '').toLowerCase();
    const filter = ($('taskFilter') as HTMLSelectElement | null)?.value || 'all';

    const list = state.tasks
      .filter((t) => {
        const matchesQ = !q || t.title.toLowerCase().includes(q) || t.subject.toLowerCase().includes(q);
        const matchesF = filter === 'all' || (filter === 'done' ? t.done : !t.done);
        return matchesQ && matchesF;
      })
      .sort((a, b) => a.date.localeCompare(b.date));

    host.innerHTML = list.length
      ? list
          .map(
            (t) => `<div class="task-row${t.done ? ' done' : ''}">
              <label class="task-left">
                <input type="checkbox" data-toggle-task="${escHtml(t.id)}" ${t.done ? 'checked' : ''}>
                <div>
                  <div class="task-title">${escHtml(t.title)}</div>
                  <div class="task-meta">${escHtml(formatDisplayDate(t.date))} · ${escHtml(t.subject)} · ${
                    t.mins
                  }m · ${escHtml(STAGE_LABEL[t.stage] ?? t.stage)}</div>
                </div>
              </label>
              <div class="task-actions">${attachBtnHtml(t.id, t.resourceIds?.length ?? 0)}<button class="btn ghost" data-del-task="${escHtml(t.id)}" type="button">DELETE</button></div>
              ${t.resourceIds?.length ? `<div class="mat-chips task-mats">${matChipsHtml(t.resourceIds, { owner: t.id })}</div>` : ''}
            </div>`
          )
          .join('')
      : '<p class="small muted">Nothing on your agenda matches.</p>';

    host.querySelectorAll<HTMLInputElement>('[data-toggle-task]').forEach((cb) => {
      cb.addEventListener('change', () => {
        const target = state.tasks.find((t) => t.id === cb.dataset.toggleTask);
        if (target) {
          target.done = cb.checked;
          void save();
        }
      });
    });

    host.querySelectorAll<HTMLButtonElement>('[data-del-task]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.tasks = state.tasks.filter((t) => t.id !== btn.dataset.delTask);
        void save();
      });
    });
  }

  $('taskSearch')?.addEventListener('input', renderTasks);
  $('taskFilter')?.addEventListener('change', renderTasks);

  function renderMissionLogTelemetry(): void {
    const totalMins = sessions.reduce((acc, s) => acc + s.mins, 0);
    const badge = $('sessionTotalsBadge');
    if (badge) badge.textContent = `${totalMins} min in all`;

    const histEl = $('sessionHistoryList');
    if (histEl) {
      histEl.innerHTML = sessions.length
        ? sessions
            .slice(0, 15)
            .map(
              (s) => `<div class="exam-row">
                <div><b>${escHtml(s.subject)}</b> · ${escHtml(formatDisplayDate(s.date))}${
                  s.notes ? ` <span class="muted">(${escHtml(s.notes)})</span>` : ''
                }</div>
                <span class="accent-amber">${s.mins} min</span>
              </div>`
            )
            .join('')
        : '<p class="small muted">No study sessions recorded yet. Begin a focus session on Today.</p>';
    }

    const subjEl = $('subjectStatsList');
    if (subjEl) {
      const bySubj = new Map<string, number>();
      for (const s of sessions) {
        bySubj.set(s.subject, (bySubj.get(s.subject) ?? 0) + s.mins);
      }
      const entries = [...bySubj.entries()].sort((a, b) => b[1] - a[1]);
      subjEl.innerHTML = entries.length
        ? entries
            .map(
              ([subj, mins]) => `<div class="exam-row">
                <span>${escHtml(subj)}</span>
                <span class="accent-green">${mins} min</span>
              </div>`
            )
            .join('')
        : '<p class="small muted">Subject totals will appear once study sessions are recorded.</p>';
    }
  }

  // ==================== MISSION CONTROL (01) ====================
  function renderMissionControl(): void {
    const today = toIsoDate(now);
    const todayLabel = $('todayLabel');
    if (todayLabel) {
      todayLabel.textContent = parseIsoDate(today)
        .toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })
        .toUpperCase();
    }

    const total = state.tasks.length;
    const done = state.tasks.filter((t) => t.done).length;
    const pct = total ? Math.round((done / total) * 100) : 0;

    const statProgress = $('statProgress');
    const overallBar = $('overallBar');
    const statDone = $('statDone');
    const statTotal = $('statTotal');

    if (statProgress) statProgress.textContent = `${pct}%`;
    if (overallBar) overallBar.style.width = `${pct}%`;
    if (statDone) statDone.textContent = String(done);
    if (statTotal) statTotal.textContent = `/ ${total} complete`;

    const upcoming = state.exams
      .filter((e) => e.date >= today)
      .sort((a, b) => a.date.localeCompare(b.date));
    const nextCd = $('nextCountdown');
    const cdLabel = $('countdownLabel');
    if (upcoming.length > 0 && nextCd && cdLabel) {
      const diff = Math.max(
        0,
        Math.round((parseIsoDate(upcoming[0].date).getTime() - parseIsoDate(today).getTime()) / 86400000)
      );
      nextCd.textContent = String(diff);
      cdLabel.textContent = `days until ${upcoming[0].name}`;
    } else if (nextCd && cdLabel) {
      nextCd.textContent = '--';
      cdLabel.textContent = 'No examinations planned';
    }

    const todayList = state.tasks.filter((t) => t.date === today);
    const todayCount = $('todayTaskCount');
    if (todayCount) todayCount.textContent = `${todayList.length ? todayList.length : 'Nothing'}${todayList.length ? ` item${todayList.length === 1 ? '' : 's'}` : ' yet'}`;

    const packEl = $('todayPack');
    if (packEl) {
      const packRefs = state.dayMaterials?.[today] ?? [];
      packEl.innerHTML = packRefs.length ? `<span class="mc-pack-label">For today</span><div class="mat-chips">${matChipsHtml(packRefs)}</div>` : '';
      packEl.classList.toggle('hide', !packRefs.length);
    }

    const todayEl = $('todayMissions');
    if (todayEl) {
      todayEl.innerHTML = todayList.length
        ? todayList
            .map(
              (t) => `<div class="task-row${t.done ? ' done' : ''}">
                <label class="task-left">
                  <input type="checkbox" data-ctrl-toggle="${escHtml(t.id)}" ${t.done ? 'checked' : ''}>
                  <div>
                    <div class="task-title">${escHtml(t.title)}</div>
                    <div class="task-meta">${escHtml(t.subject)} · ${t.mins}m</div>
                  </div>
                </label>
                ${attachBtnHtml(t.id, t.resourceIds?.length ?? 0)}
                ${t.resourceIds?.length ? `<div class="mat-chips task-mats">${matChipsHtml(t.resourceIds, { owner: t.id })}</div>` : ''}
              </div>`
            )
            .join('')
        : '<p class="small muted mc-empty">A quiet day. Nothing is planned.</p>';

      todayEl.querySelectorAll<HTMLInputElement>('[data-ctrl-toggle]').forEach((cb) => {
        cb.addEventListener('change', () => {
          const target = state.tasks.find((t) => t.id === cb.dataset.ctrlToggle);
          if (target) {
            target.done = cb.checked;
            void save();
          }
        });
      });
    }

    const rText = $('readinessText');
    const rBar = $('readinessBar');
    const rHint = $('readinessHint');
    if (rText) rText.textContent = `${pct}%`;
    if (rBar) rBar.style.width = `${pct}%`;
    if (rHint) {
      rHint.textContent = total
        ? `${done} of ${total} complete.`
        : 'Complete your first item and your progress begins.';
    }
  }

  // ==================== LOCAL MUSIC PLAYER (PERSISTENT ACROSS NAV) ====================

  function renderAudioUi(): void {
    const vinyl = $('vinylDisc');
    const playBtn = $('audioPlayPauseBtn');
    const titleEl = $('trackTitle');
    const metaEl = $('trackMeta');
    const queueEl = $('audioQueueList');

    const isPlaying = !audioEl.paused && audioIndex >= 0;
    vinyl?.classList.toggle('playing', isPlaying);
    if (playBtn) playBtn.textContent = isPlaying ? 'Pause' : 'Play';

    if (audioIndex >= 0 && audioQueue[audioIndex]) {
      if (titleEl) titleEl.textContent = songName(audioQueue[audioIndex].name);
      if (metaEl) metaEl.textContent = isPlaying ? 'Now playing' : 'Paused';
    }

    if (queueEl) {
      queueEl.innerHTML = audioQueue.length
        ? audioQueue
            .map(
              (t, idx) => `<div class="exam-row">
                <span style="${idx === audioIndex ? 'color:var(--gold);font-weight:600' : ''}">${escHtml(songName(t.name))}</span>
                <button class="btn ghost" data-play-idx="${idx}" type="button">${
                  idx === audioIndex && isPlaying ? 'PLAYING' : 'PLAY'
                }</button>
              </div>`
            )
            .join('')
        : '<p class="small muted">No songs yet. Link a music folder, or add songs above.</p>';

      queueEl.querySelectorAll<HTMLButtonElement>('[data-play-idx]').forEach((btn) => {
        btn.addEventListener('click', () => {
          playTrackAt(Number(btn.dataset.playIdx));
        });
      });
    }
  }

  function playTrackAt(idx: number): void {
    if (idx < 0 || idx >= audioQueue.length) return;
    audioIndex = idx;
    renderRecord();
    const track = audioQueue[idx];
    void (async () => {
      if (!track.url && track.getFile) {
        try {
          track.url = URL.createObjectURL(await track.getFile());
        } catch {
          showToast(`${songName(track.name)} could not be opened. It may have been moved.`);
          return;
        }
      }
      if (audioIndex !== idx) return;
      audioEl.src = track.url;
      playAudio();
      renderAudioUi();
    })();
    renderAudioUi();
  }

  // ---------- the music folder: linked once, remembered ----------
  const MUSIC_KEY = 'musicFolderHandle';
  const AUDIO_EXT = /\.(mp3|m4a|aac|wav|ogg|oga|opus|flac|weba|webm)$/i;
  function renderMusicFolder(): void {
    const name = $('musicFolderName');
    const linkBtn = $('musicFolderLink');
    const forget = $('musicFolderForget');
    const folderSongs = audioQueue.filter((t) => t.fromFolder).length;
    if (name)
      name.textContent = !musicHandle
        ? 'No music folder linked yet. Link one and your songs are here every time you open the app.'
        : musicNeedsReconnect
          ? `${musicHandle.name}: your browser asks you to allow it again after a restart.`
          : `${musicHandle.name} · ${folderSongs} song${folderSongs === 1 ? '' : 's'}`;
    if (linkBtn) linkBtn.textContent = !musicHandle ? 'Link a music folder' : musicNeedsReconnect ? 'Allow music folder' : 'Change folder';
    forget?.classList.toggle('hide', !musicHandle);
    const rec = $('recordAdd');
    if (rec) rec.textContent = !musicHandle ? 'Link a music folder' : musicNeedsReconnect ? 'Allow music folder' : 'Add music';
  }
  async function loadMusicFolder(h: DirHandle): Promise<void> {
    const entries = (await scanDirectory(h, 4, 3000))
      .filter((e) => AUDIO_EXT.test(e.name))
      .sort((a, b) => [...a.path, a.name].join('/').localeCompare([...b.path, b.name].join('/'), undefined, { numeric: true }));
    const playingId = localLoaded() ? audioQueue[audioIndex].id : null;
    // replace the folder's songs, keep any added one by one
    for (const t of audioQueue.filter((t) => t.fromFolder && t.url)) URL.revokeObjectURL(t.url);
    const loose = audioQueue.filter((t) => !t.fromFolder);
    audioQueue.length = 0;
    audioQueue.push(
      ...entries.map((e) => ({ id: `dir:${[...e.path, e.name].join('/')}`, name: e.name, url: '', getFile: e.getFile, fromFolder: true })),
      ...loose
    );
    audioIndex = playingId ? audioQueue.findIndex((t) => t.id === playingId) : -1;
    musicNeedsReconnect = false;
    renderMusicFolder();
    renderAudioUi();
    renderRecord();
  }
  /** Links a folder, or re-allows the remembered one. Needs a click (browsers insist). */
  async function linkMusicFolder(change = false): Promise<void> {
    if (!supportsFolderAccess()) {
      showToast('This browser cannot remember folders. Use Chrome or Edge, or add songs one by one.');
      $('localAudioInput')?.click();
      return;
    }
    if (musicHandle && musicNeedsReconnect && !change) {
      if (await ensurePermission(musicHandle, true)) await loadMusicFolder(musicHandle);
      return;
    }
    const h = await pickFolder('hail-mary-music');
    if (!h) return;
    musicHandle = h;
    if (db) await saveHandle(db, STORES.META, h, MUSIC_KEY);
    await loadMusicFolder(h);
    const n = audioQueue.filter((t) => t.fromFolder).length;
    showToast(n ? `${n} song${n === 1 ? '' : 's'} from ${h.name}. They will be here next time too.` : `No songs found in ${h.name}.`);
  }
  $('musicFolderLink')?.addEventListener('click', () => void linkMusicFolder(!!musicHandle && !musicNeedsReconnect));
  $('musicFolderForget')?.addEventListener('click', async () => {
    musicHandle = null;
    musicNeedsReconnect = false;
    if (db) await saveHandle(db, STORES.META, null, MUSIC_KEY);
    const wasPlaying = localLoaded() && audioQueue[audioIndex].fromFolder;
    if (wasPlaying) audioEl.pause();
    const loose = audioQueue.filter((t) => !t.fromFolder);
    audioQueue.length = 0;
    audioQueue.push(...loose);
    audioIndex = wasPlaying ? -1 : Math.min(audioIndex, audioQueue.length - 1);
    renderMusicFolder();
    renderAudioUi();
    renderRecord();
    showToast('Music folder forgotten. Your files are untouched.');
  });
  void (async () => {
    if (!db) return renderMusicFolder();
    try {
      musicHandle = await loadHandle(db, STORES.META, MUSIC_KEY);
      if (musicHandle) {
        if (await ensurePermission(musicHandle, false)) await loadMusicFolder(musicHandle);
        else musicNeedsReconnect = true;
      }
    } catch {
      musicHandle = null;
    }
    renderMusicFolder();
  })();

  audioEl.addEventListener('play', renderAudioUi);
  audioEl.addEventListener('pause', renderAudioUi);
  audioEl.addEventListener('ended', () => {
    if (audioIndex + 1 < audioQueue.length) playTrackAt(audioIndex + 1);
    else {
      renderAudioUi();
      renderRecord();
    }
  });
  audioEl.addEventListener('timeupdate', () => {
    const cur = $('audioCurrentTime');
    const dur = $('audioDuration');
    const seek = $('audioSeek') as HTMLInputElement | null;
    if (cur) cur.textContent = formatMmSs(audioEl.currentTime);
    if (dur && Number.isFinite(audioEl.duration)) dur.textContent = formatMmSs(audioEl.duration);
    if (seek && audioEl.duration > 0) {
      seek.value = String(Math.round((audioEl.currentTime / audioEl.duration) * 100));
    }
  });

  $('localAudioInput')?.addEventListener('change', (e) => {
    const files = (e.target as HTMLInputElement).files;
    if (!files?.length) return;
    for (const f of Array.from(files)) {
      audioQueue.push({ id: `${Date.now()}-${f.name}`, name: f.name, url: URL.createObjectURL(f) });
    }
    if (audioIndex === -1) playTrackAt(0);
    else renderAudioUi();
  });

  $('audioPlayPauseBtn')?.addEventListener('click', () => {
    if (audioIndex === -1 && audioQueue.length > 0) {
      playTrackAt(0);
      return;
    }
    if (audioEl.paused) playAudio();
    else audioEl.pause();
  });

  $('audioPrevBtn')?.addEventListener('click', () => {
    if (audioQueue.length === 0) return;
    playTrackAt((audioIndex - 1 + audioQueue.length) % audioQueue.length);
  });

  $('audioNextBtn')?.addEventListener('click', () => {
    if (audioQueue.length === 0) return;
    playTrackAt((audioIndex + 1) % audioQueue.length);
  });

  $('audioSeek')?.addEventListener('input', (e) => {
    if (!Number.isFinite(audioEl.duration) || audioEl.duration <= 0) return;
    const pct = Number((e.target as HTMLInputElement).value);
    audioEl.currentTime = (pct / 100) * audioEl.duration;
  });

  $('audioVolume')?.addEventListener('input', (e) => {
    audioEl.volume = Number((e.target as HTMLInputElement).value);
  });

  // ==================== SYSTEMS & SYNC (06) ====================
  $('saveProfile')?.addEventListener('click', () => {
    const name = ($('profileName') as HTMLInputElement | null)?.value.trim() || '';
    const branch = ($('profileBranch') as HTMLSelectElement | null)?.value || '';
    if (!validCallsign(name) || !branch) {
      showToast('Please add a name and branch.');
      return;
    }
    state.profile = { name, branch, updatedAt: new Date().toISOString() };
    void save();
    updateHeader();
    showToast('Profile saved.');
  });

  /** Saves text as a file in the browser's downloads. */
  function saveFile(name: string, text: string, type: string): void {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function exportCalendar(): number {
    const ics = buildCalendar({ exams: state.exams, tasks: state.tasks, blocked: state.blocked });
    saveFile(`hail-mary-calendar-${toIsoDate(new Date())}.ics`, ics, 'text/calendar');
    return state.exams.length + state.tasks.filter((t) => !t.done).length + Object.keys(state.blocked ?? {}).length;
  }
  $('exportCalendar')?.addEventListener('click', () => {
    const n = exportCalendar();
    showToast(n ? 'Your calendar file is ready. Open it to add the reminders.' : 'There is nothing to add yet, but the calendar file is ready.');
  });

  $('exportData')?.addEventListener('click', () => {
    const payload = { version: 2, exportedAt: new Date().toISOString(), state, sessions };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `hail-mary-backup-${toIsoDate(new Date())}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Your data has been exported.');
  });

  // ---------- installing the app (a home-screen / desktop app, offline) ----------
  type InstallPrompt = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
  let installPrompt: InstallPrompt | null = (window as Window & { __installPrompt?: InstallPrompt }).__installPrompt ?? null;
  const isInstalled = () =>
    matchMedia('(display-mode: standalone)').matches ||
    matchMedia('(display-mode: window-controls-overlay)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  const platform = (): 'ios' | 'android' | 'desktop' => {
    const ua = navigator.userAgent;
    if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'ios';
    if (/Android/i.test(ua)) return 'android';
    return 'desktop';
  };
  /** Opened as the single shareable file, straight from disk. */
  const asFile = location.protocol === 'file:';
  function renderInstall(): void {
    const installed = isInstalled();
    $('introInstall')?.classList.toggle('hide', installed || asFile);
    const status = $('installStatus');
    if (status && asFile) {
      status.textContent =
        'You opened Project Hail Mary as a file. It works fully here, with no connection; your plan stays in this browser. Keep the file, and open it the same way each time.';
      $('installOpen')?.classList.add('hide');
      return;
    }
    if (status)
      status.textContent = installed
        ? 'Installed: you are using the app itself. It works with no connection.'
        : 'Keep the app on this laptop or phone, with its own icon, working offline.';
    $('installOpen')?.classList.toggle('hide', installed);
  }
  function openInstall(): void {
    if (installPrompt) {
      const p = installPrompt;
      installPrompt = null;
      void p.prompt();
      void p.userChoice.then((c) => {
        if (c.outcome === 'accepted') showToast('Installed. Look for Project Hail Mary among your apps.');
        renderInstall();
      });
      return;
    }
    const steps = $('installSteps');
    const note = $('installNote');
    const plat = platform();
    const lines =
      plat === 'ios'
        ? ['Open this page in <b>Safari</b>.', 'Tap the <b>Share</b> button (the square with an arrow).', 'Choose <b>Add to Home Screen</b>, then <b>Add</b>.']
        : plat === 'android'
          ? ['Open this page in <b>Chrome</b>.', 'Tap the <b>⋮</b> menu, top right.', 'Choose <b>Install app</b> (or <b>Add to Home screen</b>).']
          : [
              'Use <b>Chrome</b> or <b>Edge</b>.',
              'Click the <b>install</b> icon at the right end of the address bar (a screen with a down arrow).',
              'Or open the <b>⋮</b> / <b>…</b> menu and choose <b>Install Project Hail Mary</b> (in Chrome, under <i>Cast, save and share</i>; in Edge, under <i>Apps</i>).',
            ];
    if (steps) steps.innerHTML = lines.map((l) => `<li>${l}</li>`).join('');
    const local = /^(localhost|127\.|\[::1\])/.test(location.hostname);
    if (note)
      note.textContent = local
        ? 'This copy runs from this computer only. To install on your phone, open the app’s online address there (see Publishing in the docs folder); then dock your plan across.'
        : 'Your plan stays on each device. Use Settings, Your phone, to carry it between them.';
    $('installNow')?.classList.toggle('hide', true);
    $('installModal')?.classList.add('open');
  }
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    installPrompt = e as InstallPrompt;
    renderInstall();
  });
  window.addEventListener('appinstalled', () => {
    installPrompt = null;
    renderInstall();
  });
  $('introInstall')?.addEventListener('click', openInstall);
  $('installOpen')?.addEventListener('click', openInstall);
  $('installClose')?.addEventListener('click', () => $('installModal')?.classList.remove('open'));
  renderInstall();

  // ---------- docking: sending ----------
  const deviceKind = () => (matchMedia('(pointer: coarse)').matches && innerWidth < 900 ? 'phone' : 'laptop');
  let dockTimer = 0;
  function qrSvg(text: string): string {
    const qr = qrcode(0, 'L');
    qr.addData(text, 'Byte');
    qr.make();
    const n = qr.getModuleCount();
    let d = '';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c} ${r}h1v1h-1z`;
    return `<svg viewBox="-4 -4 ${n + 8} ${n + 8}" shape-rendering="crispEdges" xmlns="http://www.w3.org/2000/svg"><rect x="-4" y="-4" width="${n + 8}" height="${n + 8}" fill="#f6efe2"/><path d="${d}" fill="#0b0906"/></svg>`;
  }
  async function openDockCode(): Promise<void> {
    const enc = await encodeDock(makePayload(state, sessions, deviceKind()));
    const id = Math.random().toString(36).slice(2, 8);
    const base = location.href.split('#')[0];
    const codes = splitParts(enc, id).map((p) => `${base}#dock=${p}`);
    const box = $('dockQr');
    const step = $('dockStep');
    let i = 0;
    const show = () => {
      if (box) box.innerHTML = qrSvg(codes[i]);
      if (step) step.textContent = codes.length > 1 ? `Code ${i + 1} of ${codes.length}. Scan each one; they change on their own.` : 'Point your camera at the code and open the link it offers.';
      i = (i + 1) % codes.length;
    };
    show();
    window.clearInterval(dockTimer);
    if (codes.length > 1) dockTimer = window.setInterval(show, 3200);
    const local = location.protocol === 'file:' || /^(localhost|127\.|\[::1\])/.test(location.hostname);
    const hint = $('dockHint');
    if (hint)
      hint.textContent = local
        ? location.protocol === 'file:'
          ? 'This copy is a file on this computer, which your phone cannot open from a code. Send a dock file instead, and open it in the app on your phone.'
          : 'This app is running at a private address your phone cannot open. Once it is online at its own address, this code opens it directly; until then, send a dock file instead.'
        : 'The plan travels inside the link itself, after the # mark, which browsers never send to any server.';
    $('dockModal')?.classList.add('open');
  }
  $('dockShow')?.addEventListener('click', () => void openDockCode());
  $('dockClose')?.addEventListener('click', () => {
    window.clearInterval(dockTimer);
    $('dockModal')?.classList.remove('open');
  });
  $('dockSave')?.addEventListener('click', async () => {
    const enc = await encodeDock(makePayload(state, sessions, deviceKind()));
    const name = `hail-mary-${toIsoDate(new Date())}.hailmary`;
    const file = new File([enc], name, { type: 'application/octet-stream' });
    // on a phone, hand it to the share sheet (Nearby Share, AirDrop, a chat to yourself)
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: 'Project Hail Mary dock' });
        return;
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
      }
    }
    saveFile(name, enc, 'application/octet-stream');
    showToast('Dock file saved. Open it with this app on your other device.');
  });
  $('dockOpen')?.addEventListener('click', () => $('dockFile')?.click());
  $('dockFile')?.addEventListener('change', async (e) => {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    try {
      const note = await applyDock(await decodeDock(await file.text()));
      renderAll();
      showToast(note);
    } catch {
      showToast('That file is not a dock from this app.');
    }
  });

  $('importData')?.addEventListener('click', () => $('importFile')?.click());
  $('importFile')?.addEventListener('change', async (e) => {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    if (!window.confirm('Restore from this backup? Existing records will be replaced with the backup data.')) {
      return;
    }
    try {
      const parsed = JSON.parse(await file.text()) as { state?: MissionState; sessions?: StudySession[] };
      if (!parsed.state) throw new Error('Invalid backup structure');
      state = { ...defaultState(), ...parsed.state };
      if (Array.isArray(parsed.sessions)) {
        sessions = parsed.sessions;
        if (db) {
          for (const s of sessions) await idbPut(db, STORES.SESSIONS, s);
        }
      }
      await save();
      updateHeader();
      showToast('Backup restored.');
    } catch {
      showToast('Invalid backup JSON file.');
    }
  });

  $('localLogoutBtn')?.addEventListener('click', () => {
    if (!window.confirm('Switch profile? Your examinations, agenda and files stay on this device.')) {
      return;
    }
    showOnboard();
  });

  $('resetAll')?.addEventListener('click', async () => {
    if (!window.confirm('Erase everything: examinations, agenda and files? This cannot be undone.')) {
      return;
    }
    if (db) await clearAllMissionData(db);
    state = defaultState();
    sessions = [];
    archiveFiles = [];
    renderAll();
    showOnboard();
    showToast('Everything has been erased.');
  });

  $('requestPersistBtn')?.addEventListener('click', async () => {
    const granted = await requestPersistentStorage();
    showToast(granted ? 'Persistent storage granted.' : 'Browser kept best-effort storage.');
    void refreshStorageTelemetry();
  });

  // ==================== MASTER RENDER & BOOT ====================
  function renderAll(): void {
    renderHomeHud();
    renderMissionControl();
    renderCalendar();
    renderArchive();
    renderTasks();
    renderMissionLogTelemetry();
    renderAudioUi();
    updateTarsScreenContext();
    void refreshStorageTelemetry();
  }

  renderTimerUi();
  if (prefs.lastActivePage && ['control', 'calendar', 'archive', 'log', 'music', 'systems'].includes(prefs.lastActivePage)) {
    currentScreen = prefs.lastActivePage as ScreenId;
    document.querySelectorAll('.nav button').forEach((b) => {
      b.classList.toggle('active', (b as HTMLElement).dataset.page === currentScreen);
    });
    document.querySelectorAll('.page').forEach((p) => {
      p.classList.toggle('active', p.id === `page-${currentScreen}`);
    });
  }

  // Always run the Gargantua intro on app open (Option C)
  startGargantuaIntro();
}

void bootstrap();
