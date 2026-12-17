import './styles/fonts.css';
import './styles/main.css';
import './styles/restyle.css';
import './styles/glass.css';
import './styles/home.css';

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
import { prefersReducedMotion, runParticleBurstSequence } from './features/particleSequence';
import { mountGargantuaIntro, type GargantuaController } from './features/gargantuaIntro';
import { mountStarfield, type StarfieldController } from './features/starfield';
import {
  answerTarsQuery,
  buildReturningBriefing,
  buildScreenStatus,
  detectNavigation,
  type ScreenId,
} from './features/tars';
import { createStarFigure, type FigureController, type FigureState } from './features/starFigure';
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
  url: string;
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
  let spacecraftCtrl: StarfieldController | null = null;
  let atlas: FigureController | null = null;
  /** Placeholder until the user picks a name; change it here (later: in Settings). */
  const COMPANION_NAME = 'COMPANION';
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
          ? 'SYSTEM ONLINE · OFFLINE READY'
          : 'SYSTEM ONLINE'
        : 'OFFLINE MODE · LOCAL VAULT';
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
        `Migrated ${migration.tasksMigrated} missions and ${migration.examsMigrated} exams to IndexedDB.`
      );
    }
  } catch (err) {
    console.error('IndexedDB initialisation failed:', err);
    showToast('Storage warning: IndexedDB unavailable in this browser context.');
  }

  // If this load is Spotify's redirect back, finish the login (then clean the URL)
  const spotifyLoginResult = await spotifyCompleteLogin();

  async function save(): Promise<void> {
    if (db) {
      try {
        await saveMissionState(db, state);
      } catch (err) {
        console.error('Failed to save to IndexedDB:', err);
        showToast('Failed to save mission data to local storage.');
      }
    }
    renderAll();
  }

  async function refreshStorageTelemetry(): Promise<void> {
    const statusEl = $('storageStatus');
    if (!statusEl) return;
    const quota = await getStorageQuotaInfo();
    if (!quota.supported) {
      statusEl.textContent = 'IndexedDB active. Browser storage quota API is unavailable.';
      return;
    }
    const persistLabel =
      quota.persisted === true
        ? 'Persistent storage granted'
        : quota.persisted === false
          ? 'Best-effort storage (browser may evict if disk is low)'
          : 'Persistence status unknown';
    statusEl.textContent = `IndexedDB active · ${formatBytes(quota.usageBytes)} used of ${formatBytes(
      quota.quotaBytes
    )} (${quota.percentUsed}%). ${persistLabel}.`;
  }

  // ==================== GARGANTUA INTRO (PLAYS EVERY LAUNCH) ====================
  function typeMissionTitle(): void {
    const target = $('typewriterTitle');
    if (!target || target.dataset.typed) return;
    target.dataset.typed = '1';
    const lines = ['PROJECT', 'HAIL MARY'];
    const full = lines.join('\n');
    let i = 0;

    if (reduced) {
      target.innerHTML = 'PROJECT<br>HAIL MARY';
      document.querySelector('.type-cursor')?.classList.add('done');
      return;
    }

    const tick = () => {
      i += 1;
      target.innerHTML = full.slice(0, i).replace(/\n/g, '<br>');
      if (i < full.length) {
        window.setTimeout(tick, full[i - 1] === '\n' ? 220 : 65);
      } else {
        document.querySelector('.type-cursor')?.classList.add('done');
      }
    };
    window.setTimeout(tick, 180);
  }

  function updateDDay(): void {
    const clock = $('dDayClock');
    if (!clock) return;
    const target = new Date('2026-12-22T09:30:00+05:30').getTime();
    const diff = target - Date.now();
    if (diff <= 0) {
      clock.textContent = 'DEPLOYMENT ACTIVE';
      return;
    }
    const d = Math.floor(diff / 86400000);
    const h = Math.floor((diff % 86400000) / 3600000);
    const m = Math.floor((diff % 3600000) / 60000);
    const s = Math.floor((diff % 60000) / 1000);
    clock.textContent = `T-${pad2(d)}D : ${pad2(h)}H : ${pad2(m)}M : ${pad2(s)}S`;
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
    });
  }

  function enterSpacecraft(): void {
    $('intro')?.classList.add('intro-hidden');
    gargantuaCtrl?.destroy();
    gargantuaCtrl = null;

    const appEl = $('app');
    if (appEl) appEl.style.display = 'block';

    // Mount shared spacecraft background once
    const bgCanvas = $('spacecraftCanvas') as HTMLCanvasElement | null;
    if (bgCanvas && !spacecraftCtrl) {
      // Same ray-traced black hole, distant and dimmed, behind every station
      spacecraftCtrl = mountStarfield(bgCanvas, reduced);
    }

    // The companion: stars stream out of the black hole and form him
    initAtlas();
    atlas?.burst(reduced ? 0 : 450);
    if (!reduced) {
      const flare = $('homeFlare');
      flare?.classList.remove('go');
      void flare?.offsetWidth;
      flare?.classList.add('go');
    }

    if (!state.profile) {
      showOnboard();
    } else if (!state.tarsIntroCompleted) {
      showTarsOneTimeIntro();
    } else {
      updateHeader();
      renderAll();
      deliverTarsReturningGreeting();
    }
  }

  let launching = false;
  function launchMission(): void {
    if (launching) return;
    launching = true;
    const btn = $('enterBtn');
    const iris = $('irisClose');
    btn?.setAttribute('disabled', 'true');

    if (reduced) {
      enterSpacecraft();
      return;
    }

    const particleCanvas = $('launchParticles') as HTMLCanvasElement | null;
    iris?.classList.add('active');
    if (particleCanvas) {
      runParticleBurstSequence({
        canvas: particleCanvas,
        particleCount: 420,
        durationMs: 1050,
        onComplete: enterSpacecraft,
      });
    } else {
      window.setTimeout(() => {
        enterSpacecraft();
      }, 950);
    }
  }

  $('enterBtn')?.addEventListener('click', launchMission);

  // ==================== ONBOARDING & ONE-TIME TARS INTRO ====================
  function showOnboard(): void {
    const overlay = $('onboardOverlay');
    if (overlay) overlay.style.display = 'block';
    const nameInput = $('obName') as HTMLInputElement | null;
    if (nameInput) nameInput.focus();
  }

  function showTarsOneTimeIntro(): void {
    state.tarsIntroCompleted = true;
    void save();
    updateHeader();
    atlas?.setState('briefing', 2600);
    window.setTimeout(() => {
      atlasSay(
        `Hello, ${state.profile?.name ?? 'pilot'}. I was asleep in the dark until you arrived. Everything I learn about your mission stays on this device. Move closer and I wake up; tap the bar below to open anything.`
      );
    }, reduced ? 0 : 3600);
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
          'Enter a valid callsign: 3–16 characters, starting with a letter (letters, numbers, _ or -).';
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

    state.profile = { name, branch, updatedAt: new Date().toISOString() };
    const overlay = $('onboardOverlay');
    if (overlay) overlay.style.display = 'none';
    await save();

    if (!state.tarsIntroCompleted) {
      showTarsOneTimeIntro();
    } else {
      updateHeader();
      deliverTarsReturningGreeting();
    }
  });

  // ==================== ATLAS — 3D PERSISTENT COMPANION ====================
  const SCREEN_LABELS: Record<ScreenId, string> = {
    control: '01 / MISSION CONTROL',
    calendar: '02 / CALENDAR',
    archive: '03 / MISSION ARCHIVE',
    log: '04 / MISSION LOG',
    music: '05 / MUSIC',
    systems: '06 / SYSTEMS & SYNC',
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
    atlas = createStarFigure(stage, { reducedMotion: reduced, origin: BURST_ORIGIN });
    const nameEl = $('homeName');
    if (nameEl) nameEl.textContent = COMPANION_NAME;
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
    if (who) who.textContent = query ? `${COMPANION_NAME} · RE: “${query.length > 38 ? query.slice(0, 38) + '…' : query}”` : COMPANION_NAME;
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
      bannerText.textContent = state.profile ? buildReturningBriefing(state, new Date()) : statusText;
    }
  }

  function deliverTarsReturningGreeting(): void {
    const msg = buildReturningBriefing(state, new Date());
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

  function handleTarsQuery(q: string): void {
    const trimmed = q.trim();
    if (!trimmed) return;
    const nav = detectNavigation(trimmed);
    if (nav) {
      openSheet(nav);
      atlasSay(`Course set: ${SCREEN_LABELS[nav]}. ${buildScreenStatus(nav, state, new Date())}`, trimmed);
      return;
    }
    atlas?.setState('listening', 600);
    const reply = answerTarsQuery(trimmed, state, new Date());
    window.setTimeout(() => atlasSay(reply, trimmed), reduced ? 0 : 480);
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
        : 'UNIDENTIFIED SPECIALIST';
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
    document.querySelectorAll('.nav button').forEach((b) => {
      b.classList.toggle('active', (b as HTMLElement).dataset.page === name);
    });
    document.querySelectorAll('.page').forEach((p) => {
      p.classList.toggle('active', p.id === `page-${name}`);
    });
    savePreferences({ ...prefs, lastActivePage: name });
    if (document.body.classList.contains('sheet-open')) {
      sheetPage = name;
      atlas?.setTopic(name);
    }
    atlas?.setState('moving', 1100);
    updateTarsScreenContext();
  }

  document.querySelectorAll<HTMLButtonElement>('.nav button').forEach((b) => {
    b.addEventListener('click', () => {
      const page = b.dataset.page as ScreenId | undefined;
      if (page) showPage(page);
    });
  });

  $('quickAddTask')?.addEventListener('click', openTaskModal);

  // ==================== HOME: bar, sheet, ask line ====================
  let sheetPage: ScreenId | null = null;
  function openSheet(page: ScreenId): void {
    showPage(page);
    sheetPage = page;
    atlas?.setTopic(page);
    document.body.classList.add('sheet-open');
    const sheet = $('appSheet');
    if (sheet) sheet.scrollTop = 0;
  }
  function closeSheet(): void {
    document.body.classList.remove('sheet-open');
    sheetPage = null;
    atlas?.setTopic(null);
  }
  let topicHoverTimer = 0;
  document.querySelectorAll<HTMLButtonElement>('#homeBar [data-open]').forEach((b) => {
    const topic = b.dataset.open as ScreenId;
    b.addEventListener('click', () => openSheet(topic));
    // hovering (or keyboard focus) previews that topic's animation
    const preview = () => {
      window.clearTimeout(topicHoverTimer);
      atlas?.setTopic(topic);
    };
    const end = () => {
      window.clearTimeout(topicHoverTimer);
      topicHoverTimer = window.setTimeout(() => atlas?.setTopic(sheetPage), 350);
    };
    b.addEventListener('pointerenter', preview);
    b.addEventListener('focus', preview);
    b.addEventListener('pointerleave', end);
    b.addEventListener('blur', end);
  });
  $('sheetClose')?.addEventListener('click', closeSheet);
  document.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || !document.body.classList.contains('sheet-open')) return;
    const blocking = document.querySelector('.modal-back.open') || !$('pdfReaderPanel')?.classList.contains('hide');
    if (!blocking) closeSheet();
  });
  const homeDock = $('homeDock');
  homeDock?.addEventListener('pointerenter', () => atlas?.holdAwake(true));
  homeDock?.addEventListener('pointerleave', () => {
    if (document.activeElement !== $('homeAsk')) atlas?.holdAwake(false);
  });
  $('homeAsk')?.addEventListener('focus', () => atlas?.holdAwake(true));
  $('homeAsk')?.addEventListener('blur', () => atlas?.holdAwake(false));
  $('homeAskForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const inp = $('homeAsk') as HTMLInputElement | null;
    if (!inp || !inp.value.trim()) return;
    handleTarsQuery(inp.value);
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
      cd.textContent = 'NO EXAMS SCHEDULED';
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
        ? `Active study operation${timerState.subject ? ` (${timerState.subject})` : ''}.`
        : elapsedMs > 0
          ? 'Timer paused. Paused time does not count.'
          : 'Timer idle. Elapsed time is timestamp-backed across reloads.';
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
      const dots: string[] = [];
      if (exam) dots.push('<i class="dot exam" title="Exam"></i>');
      if (pending) dots.push('<i class="dot pending" title="Pending"></i>');
      if (doneCount) dots.push('<i class="dot done" title="Done"></i>');
      return `<button type="button" class="day-tile${isSelected ? ' selected' : ''}${exam ? ' has-exam' : ''}${
        iso === today ? ' is-today' : ''
      }" data-date="${iso}">
          <span class="day-wd">${iso === today ? 'TODAY' : fmt(iso, { weekday: 'short' }).toUpperCase()}</span>
          <span class="day-num">${fmt(iso, { day: 'numeric' })}</span>
          <span class="day-note">${exam ? escHtml(exam.name) : dayTasks.length ? `${dayTasks.length} task${dayTasks.length === 1 ? '' : 's'}` : ''}</span>
          <span class="day-dots">${dots.join('')}</span>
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
        : '<p class="small muted">No exams scheduled yet. Select a date above to add one.</p>';

      examList.querySelectorAll<HTMLButtonElement>('[data-del-exam]').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.exams = state.exams.filter((e) => e.date !== btn.dataset.delExam);
          void save();
          showToast('Deployment removed.');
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
      showToast('Add at least one exam date before generating a study route.');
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
    showToast('Study route generated from scheduled exams.');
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
    if (badge) badge.textContent = `PDF TIMER: ${formatMmSs(pdfElapsedSec)}`;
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
    if (countLbl) countLbl.textContent = `${archiveFiles.length} FILE${archiveFiles.length === 1 ? '' : 'S'} STORED`;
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
        showToast('File removed from local archive.');
      });
    });
  }

  $('archiveUploadBtn')?.addEventListener('click', async () => {
    const fileInput = $('archiveFileInput') as HTMLInputElement | null;
    const file = fileInput?.files?.[0];
    if (!file) {
      showToast('Select a file to store in the archive.');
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
    showToast(`Stored ${file.name} locally in IndexedDB.`);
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

  function dossierIcon(hue: string, uid: string): string {
    return `<svg class="dossier-svg" viewBox="0 0 72 56" aria-hidden="true">
      <defs>
        <linearGradient id="dg-${uid}" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="${hue}" stop-opacity=".95"/>
          <stop offset="1" stop-color="${hue}" stop-opacity=".35"/>
        </linearGradient>
        <linearGradient id="ds-${uid}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="#fff" stop-opacity=".55"/>
          <stop offset=".5" stop-color="#fff" stop-opacity="0"/>
        </linearGradient>
      </defs>
      <path d="M6 10a4 4 0 0 1 4-4h16l6 6h30a4 4 0 0 1 4 4v4H6z" fill="${hue}" opacity=".45"/>
      <rect x="4" y="16" width="64" height="36" rx="6" fill="url(#dg-${uid})"/>
      <rect x="4" y="16" width="64" height="36" rx="6" fill="url(#ds-${uid})"/>
      <ellipse cx="36" cy="34" rx="18" ry="6" fill="none" stroke="#fff" stroke-opacity=".7" stroke-width="1.2" transform="rotate(-14 36 34)"/>
      <circle cx="36" cy="34" r="5" fill="#fff" fill-opacity=".9"/>
      <circle cx="52" cy="29" r="1.8" fill="#fff"/>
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
              : 'Pick one folder on this computer. Every subfolder becomes a mission dossier. Files stay exactly where they are; the app only reads them.'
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
          : 'Link your study folder in Mission Archive to open this file.'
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
    if (kicker) kicker.textContent = date === today ? "TODAY'S PACK" : 'DAY PACK';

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

  async function pollSpotify(): Promise<void> {
    if (!isSpotifyConnected() || document.hidden) return;
    const r = await fetchNowPlaying();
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
      showToast('Spotify only allows remote play/pause/skip on Premium accounts. Now-playing still works.');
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
  if (spotifyLoginResult === 'ok') showToast('Spotify linked.');
  else if (spotifyLoginResult) showToast(spotifyLoginResult);
  void pollSpotify();
  void restoreVault();

  // Liquid glass: the light on each surface follows the cursor
  if (!reduced) {
    let glassRaf = 0;
    document.addEventListener(
      'pointermove',
      (ev) => {
        if (glassRaf) return;
        glassRaf = requestAnimationFrame(() => {
          glassRaf = 0;
          const el = (ev.target as Element | null)?.closest?.('.panel, .topbar, .dossier, .day-tile') as HTMLElement | null;
          if (!el) return;
          const r = el.getBoundingClientRect();
          el.style.setProperty('--mx', `${ev.clientX - r.left}px`);
          el.style.setProperty('--my', `${ev.clientY - r.top}px`);
        });
      },
      { passive: true }
    );
  }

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
      showToast('Enter a mission objective.');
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
    showToast('Objective logged.');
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
                  }m · ${escHtml(t.stage)}</div>
                </div>
              </label>
              <div class="task-actions">${attachBtnHtml(t.id, t.resourceIds?.length ?? 0)}<button class="btn ghost" data-del-task="${escHtml(t.id)}" type="button">DELETE</button></div>
              ${t.resourceIds?.length ? `<div class="mat-chips task-mats">${matChipsHtml(t.resourceIds, { owner: t.id })}</div>` : ''}
            </div>`
          )
          .join('')
      : '<p class="small muted">No objectives match this filter.</p>';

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
    if (badge) badge.textContent = `${totalMins} MIN TOTAL`;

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
        : '<p class="small muted">No study sessions recorded yet. Start the Study Timer on Mission Control.</p>';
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
    if (statTotal) statTotal.textContent = `/ ${total} CLEARED`;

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
      cdLabel.textContent = `DAYS TO ${upcoming[0].name.toUpperCase()}`;
    } else if (nextCd && cdLabel) {
      nextCd.textContent = '--';
      cdLabel.textContent = 'NO EXAMS SCHEDULED';
    }

    const todayList = state.tasks.filter((t) => t.date === today);
    const todayCount = $('todayTaskCount');
    if (todayCount) todayCount.textContent = `${todayList.length} OBJECTIVE${todayList.length === 1 ? '' : 'S'}`;

    const packEl = $('todayPack');
    if (packEl) {
      const packRefs = state.dayMaterials?.[today] ?? [];
      packEl.innerHTML = packRefs.length ? `<span class="mc-pack-label">TODAY'S PACK</span><div class="mat-chips">${matChipsHtml(packRefs)}</div>` : '';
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
        : '<p class="small muted mc-empty">Nothing scheduled today.</p>';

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
        ? `${done} of ${total} objectives cleared.`
        : 'Complete your first objective to establish a signal.';
    }
  }

  // ==================== LOCAL MUSIC PLAYER (PERSISTENT ACROSS NAV) ====================
  const audioEl = new Audio();
  audioEl.volume = 0.8;
  const audioQueue: LocalAudioTrack[] = [];
  let audioIndex = -1;

  function renderAudioUi(): void {
    const vinyl = $('vinylDisc');
    const playBtn = $('audioPlayPauseBtn');
    const titleEl = $('trackTitle');
    const metaEl = $('trackMeta');
    const queueEl = $('audioQueueList');

    const isPlaying = !audioEl.paused && audioIndex >= 0;
    vinyl?.classList.toggle('playing', isPlaying);
    if (playBtn) playBtn.textContent = isPlaying ? '⏸ PAUSE' : '▶ PLAY';

    if (audioIndex >= 0 && audioQueue[audioIndex]) {
      if (titleEl) titleEl.textContent = audioQueue[audioIndex].name;
      if (metaEl) metaEl.textContent = isPlaying ? 'PLAYING FROM LOCAL DEVICE' : 'PAUSED';
    }

    if (queueEl) {
      queueEl.innerHTML = audioQueue.length
        ? audioQueue
            .map(
              (t, idx) => `<div class="exam-row">
                <span style="${idx === audioIndex ? 'color:var(--gold);font-weight:600' : ''}">${escHtml(t.name)}</span>
                <button class="btn ghost" data-play-idx="${idx}" type="button">${
                  idx === audioIndex && isPlaying ? 'PLAYING' : 'PLAY'
                }</button>
              </div>`
            )
            .join('')
        : '<p class="small muted">Queue empty. Select local audio files above.</p>';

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
    audioEl.src = audioQueue[idx].url;
    void audioEl.play();
    renderAudioUi();
  }

  audioEl.addEventListener('play', renderAudioUi);
  audioEl.addEventListener('pause', renderAudioUi);
  audioEl.addEventListener('ended', () => {
    if (audioIndex + 1 < audioQueue.length) playTrackAt(audioIndex + 1);
    else renderAudioUi();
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
    if (audioEl.paused) void audioEl.play();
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
      showToast('Enter a valid callsign and branch.');
      return;
    }
    state.profile = { name, branch, updatedAt: new Date().toISOString() };
    void save();
    updateHeader();
    showToast('Specialist profile updated.');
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
    showToast('Mission backup exported.');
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
    if (!window.confirm('Switch specialist? Your exams, tasks, and archive files will remain on this device.')) {
      return;
    }
    showOnboard();
  });

  $('resetAll')?.addEventListener('click', async () => {
    if (!window.confirm('Reset ALL local mission data, exams, tasks, and archive files? This cannot be undone.')) {
      return;
    }
    if (db) await clearAllMissionData(db);
    state = defaultState();
    sessions = [];
    archiveFiles = [];
    renderAll();
    showOnboard();
    showToast('All local mission data cleared.');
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
