const PREFS_KEY = 'hail-mary-prefs-v1';

export interface LightweightPreferences {
  reducedMotionOverride?: boolean;
  lastActivePage?: string;
}

export function loadPreferences(): LightweightPreferences {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    return raw ? (JSON.parse(raw) as LightweightPreferences) : {};
  } catch {
    return {};
  }
}

export function savePreferences(prefs: LightweightPreferences): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore quota errors on lightweight preferences
  }
}
