import type { AlertCategory, LatLng, RoadAlert } from '../types/navigation';
import { DEFAULT_TTL_MS } from './sources';
import type { NavigationDataAdapter } from './types';

const KEY = 'drocu.reports.v1';

export function loadReports(): RoadAlert[] {
  try {
    const raw = localStorage.getItem(KEY);
    const list = raw ? (JSON.parse(raw) as RoadAlert[]) : [];
    const now = Date.now();
    const alive = list.filter((r) => !r.expiresAt || r.expiresAt > now);
    if (alive.length !== list.length) saveReports(alive);
    return alive;
  } catch {
    return [];
  }
}

export function saveReports(list: RoadAlert[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    /* storage pieno o disattivato */
  }
}

export function addReport(category: AlertCategory, at: LatLng, headingDeg?: number, speedLimit?: number): RoadAlert {
  const now = Date.now();
  const ttl = DEFAULT_TTL_MS[category];
  const r: RoadAlert = {
    id: `user-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    category,
    coordinates: at,
    headingDeg,
    speedLimitKmh: speedLimit ? { car: speedLimit } : undefined,
    sources: ['user'],
    confidenceScore: 80,
    updatedAt: now,
    expiresAt: ttl ? now + ttl : undefined,
    confirmations: 1,
  };
  saveReports([...loadReports(), r]);
  return r;
}

export function removeReport(id: string) {
  saveReports(loadReports().filter((r) => r.id !== id));
}

export function exportReports(): string {
  return JSON.stringify({ app: 'drocu', version: 1, exportedAt: new Date().toISOString(), reports: loadReports() }, null, 2);
}

/** Importa e valida: scarta tutto ciò che non ha la forma di un RoadAlert. */
export function importReports(json: string): number {
  const data = JSON.parse(json) as { reports?: unknown };
  const list = Array.isArray(data) ? data : Array.isArray(data.reports) ? data.reports : [];
  const valid = (list as RoadAlert[]).filter(
    (r) =>
      r &&
      typeof r.id === 'string' &&
      typeof r.category === 'string' &&
      typeof r.coordinates?.lat === 'number' &&
      typeof r.coordinates?.lng === 'number',
  ).map((r) => ({ ...r, sources: ['user' as const], confidenceScore: Math.min(100, Math.max(0, Number(r.confidenceScore) || 70)) }));
  const existing = loadReports();
  const ids = new Set(existing.map((r) => r.id));
  const merged = [...existing, ...valid.filter((r) => !ids.has(r.id))];
  saveReports(merged);
  return merged.length - existing.length;
}

export const localReportsAdapter: NavigationDataAdapter = {
  id: 'user',
  isAvailable: (s) => s.enabledSources.user,
  isLive: () => true,
  async fetchAreaAlerts() {
    return loadReports();
  },
};
