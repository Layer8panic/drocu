import type { AlertCategory, SourceId, SourceInfo } from '../types/navigation';

/**
 * Registro delle fonti.
 * - live: interrogata davvero dal browser, gratis e senza chiave (OSM/Overpass, OSRM, Nominatim)
 * - live-key: interrogata davvero se l'utente inserisce una chiave (TomTom, HERE, OpenRouteService)
 * - model: nessuna API pubblica utilizzabile da browser. Il dato è un modello realistico
 *   (stessa forma, stessa specializzazione) generato in locale e marcato come simulato in UI.
 * - local: segnalazioni dell'utente in localStorage
 */
export const SOURCES: Record<SourceId, SourceInfo> = {
  osm: { id: 'osm', label: 'OpenStreetMap', kind: 'live', specialty: 'Limiti, autovelox mappati, semafori, varchi ZTL (Overpass)', color: '#7ebc6f' },
  osrm: { id: 'osrm', label: 'OSRM', kind: 'live', specialty: 'Routing con alternative e corsie', color: '#5b8def' },
  nominatim: { id: 'nominatim', label: 'Nominatim', kind: 'live', specialty: 'Ricerca indirizzi', color: '#94a3b8' },
  ors: { id: 'ors', label: 'OpenRouteService', kind: 'live-key', specialty: 'Routing alternativo (chiave gratuita)', color: '#e2803a' },
  tomtom: { id: 'tomtom', label: 'TomTom', kind: 'live-key', specialty: 'Traffico reale e incidenti (con chiave), limiti verificati', color: '#df1b12' },
  here: { id: 'here', label: 'HERE', kind: 'live-key', specialty: 'Incidenti e lavori in tempo reale (con chiave)', color: '#48dad0' },
  waze: { id: 'waze', label: 'Waze', kind: 'model', specialty: 'Segnalazioni community: mobili, pattuglie, pericoli, code', color: '#33ccff' },
  google: { id: 'google', label: 'Google Maps', kind: 'model', specialty: 'Tempi di percorrenza e densità traffico', color: '#4285f4' },
  apple: { id: 'apple', label: 'Apple Mappe', kind: 'model', specialty: 'Semafori, stop, svincoli complessi', color: '#a3a3a3' },
  radarbot: { id: 'radarbot', label: 'Radarbot', kind: 'model', specialty: 'Database globale fissi/mobili, Tutor, limiti per veicolo', color: '#f59e0b' },
  coyote: { id: 'coyote', label: 'Coyote', kind: 'model', specialty: 'Avvisi con indice di affidabilità da conferme utenti', color: '#e11d48' },
  scdb: { id: 'scdb', label: 'Sygic + SCDB', kind: 'model', specialty: 'Postazioni fisse verificate e telecamere semaforiche', color: '#22c55e' },
  abrp: { id: 'abrp', label: 'ABRP', kind: 'model', specialty: 'Consumo EV, dislivello, colonnine', color: '#10b981' },
  meteo: { id: 'meteo', label: 'Open-Meteo', kind: 'live', specialty: 'Meteo reale lungo il percorso all\'ora di passaggio', color: '#64D2FF' },
  user: { id: 'user', label: 'Tu', kind: 'local', specialty: 'Le tue segnalazioni (scadono da sole)', color: '#facc15' },
  demo: { id: 'demo', label: 'Demo', kind: 'model', specialty: 'Tracciato dimostrativo', color: '#c084fc' },
};

export const SOURCE_ORDER: SourceId[] = [
  'osm', 'osrm', 'nominatim', 'ors', 'tomtom', 'here', 'waze', 'google', 'apple',
  'radarbot', 'coyote', 'scdb', 'abrp', 'meteo', 'user',
];

export const CATEGORY_LABEL: Record<AlertCategory, string> = {
  fixed_camera: 'Autovelox fisso',
  tutor_start: 'Inizio Tutor',
  tutor_end: 'Fine Tutor',
  mobile_camera: 'Autovelox mobile',
  police_check: 'Pattuglia',
  red_light_camera: 'Telecamera semaforo',
  ztl: 'Varco ZTL',
  accident: 'Incidente',
  hazard: 'Pericolo',
  roadwork: 'Lavori',
  congestion: 'Coda',
};

/** Simbolo breve per i marker mappa e le card (niente asset esterni). */
export const CATEGORY_GLYPH: Record<AlertCategory, string> = {
  fixed_camera: '📷',
  tutor_start: 'T▶',
  tutor_end: '▶T',
  mobile_camera: '📸',
  police_check: '👮',
  red_light_camera: '🚦',
  ztl: 'ZTL',
  accident: '💥',
  hazard: '⚠️',
  roadwork: '🚧',
  congestion: '🐢',
};

export const CATEGORY_COLOR: Record<AlertCategory, string> = {
  fixed_camera: '#ef4444',
  tutor_start: '#f97316',
  tutor_end: '#f97316',
  mobile_camera: '#dc2626',
  police_check: '#2563eb',
  red_light_camera: '#eab308',
  ztl: '#a855f7',
  accident: '#e11d48',
  hazard: '#f59e0b',
  roadwork: '#fb923c',
  congestion: '#b91c1c',
};

/** Durata di default delle segnalazioni temporanee (ms). */
export const DEFAULT_TTL_MS: Partial<Record<AlertCategory, number>> = {
  mobile_camera: 2 * 3600_000,
  police_check: 2 * 3600_000,
  hazard: 3600_000,
  accident: 3600_000,
  congestion: 30 * 60_000,
};

export function sourcesLabel(ids: SourceId[]): string {
  const names = ids.filter((s) => s !== 'demo').map((s) => SOURCES[s].label);
  if (names.length <= 1) return names[0] ?? 'Demo';
  return `${names.slice(0, -1).join(', ')} e ${names[names.length - 1]}`;
}
