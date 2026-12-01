import type { AppSettings, SourceId } from '../types/navigation';

const KEY = 'drocu.settings.v1';

const ALL_SOURCES: SourceId[] = [
  'osm', 'osrm', 'ors', 'nominatim', 'tomtom', 'here', 'waze', 'google', 'apple',
  'radarbot', 'coyote', 'scdb', 'abrp', 'meteo', 'user', 'demo',
];

export const DEFAULT_SETTINGS: AppSettings = {
  enabledSources: Object.fromEntries(ALL_SOURCES.map((s) => [s, true])) as Record<SourceId, boolean>,
  apiKeys: { tomtom: '', here: '', ors: '' },
  dedupRadiusM: 100,
  maxHeadingDiffDeg: 120,
  announceDistancesM: [800, 400, 150],
  speedToleranceKmh: 5,
  offRouteThresholdM: 45,
  theme: 'night',
  profile: 'car',
  muted: false,
  voiceRate: 1.05,
  alertPenaltyS: 30,
  evBatteryKwh: 64,
  evStartSocPct: 90,
  showSimulated: false,
  mapEngine: 'auto',
  voiceURI: '',
  rallyMode: false,
  newDriver: false,
  rainLimits: true,
  routeGoal: 'fast',
};

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const s = JSON.parse(raw) as Partial<AppSettings> & { uiVersion?: number };
    // interfaccia v2 sempre scura: chi aveva "auto" passa a mappa scura una volta sola
    if ((s.uiVersion ?? 1) < 2) {
      if (s.theme === 'auto') s.theme = 'night';
      s.uiVersion = 2;
    }
    return {
      ...DEFAULT_SETTINGS,
      ...s,
      enabledSources: { ...DEFAULT_SETTINGS.enabledSources, ...(s.enabledSources ?? {}) },
      apiKeys: { ...DEFAULT_SETTINGS.apiKeys, ...(s.apiKeys ?? {}) },
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(s: AppSettings) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...s, uiVersion: 2 }));
  } catch {
    /* modalità privata o storage pieno */
  }
}
