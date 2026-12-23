import type { Alert, Cat, LL } from '../core/types.ts';
import { TTL } from '../core/alerts.ts';
import { local } from './net.ts';

const KEY = 'drocu2.reports', HIDE = 'drocu2.hidden';
interface Old { id: string; category: Cat; coordinates: LL; headingDeg?: number; speedLimitKmh?: { car: number }; updatedAt: number; expiresAt?: number }

export function reports(): Alert[] {
  const now = Date.now();
  const list = local.get<Alert[] | null>(KEY, null) ?? local.get<Old[]>('drocu.reports.v1', []).filter((o) => o?.coordinates).map<Alert>((o) => ({ id: o.id, cat: o.category, at: o.coordinates, heading: o.headingDeg, limit: o.speedLimitKmh?.car, sources: ['user'], updated: o.updatedAt, expires: o.expiresAt }));
  return list.filter((r) => !r.expires || r.expires > now);
}
export function report(cat: Cat, at: LL, heading?: number | null, limit?: number | null): Alert {
  const now = Date.now(), ttl = TTL[cat];
  const a: Alert = { id: `u${now.toString(36)}`, cat, at: { lat: at.lat, lng: at.lng }, heading: heading ?? undefined, limit: limit ?? undefined, sources: ['user'], updated: now, expires: ttl ? now + ttl : undefined };
  local.set(KEY, [...reports(), a]);
  return a;
}
/** "Non c'è più": le tue si cancellano, le altre si nascondono su questo telefono (30 giorni le fisse, 12 ore le altre). */
export function dismiss(a: Alert) {
  if (a.sources.includes('user')) local.set(KEY, reports().filter((r) => r.id !== a.id));
  const h = local.get<Record<string, number>>(HIDE, {});
  for (const k in h) if (h[k] < Date.now()) delete h[k];
  h[a.id] = Date.now() + (TTL[a.cat] ? 12 : 720) * 36e5;
  local.set(HIDE, h);
}
export function visible(list: Alert[]): Alert[] {
  const h = local.get<Record<string, number>>(HIDE, {});
  return list.filter((a) => !(h[a.id] > Date.now()));
}
export const unhideAll = () => local.set(HIDE, null);
export const exportReports = () => JSON.stringify({ app: 'drocu', version: 2, reports: reports() }, null, 2);
export function importReports(text: string): number {
  const raw = JSON.parse(text) as { reports?: (Partial<Alert> & Partial<Old>)[] };
  const have = reports();
  const add = (raw.reports ?? []).flatMap<Alert>((r) => {
    const at = r.at ?? r.coordinates, cat = r.cat ?? r.category;
    if (typeof r.id !== 'string' || typeof cat !== 'string' || typeof at?.lat !== 'number' || typeof at?.lng !== 'number' || have.some((x) => x.id === r.id)) return [];
    return [{ id: r.id, cat, at, heading: r.heading ?? r.headingDeg, limit: r.limit ?? r.speedLimitKmh?.car, sources: ['user'], updated: r.updated ?? r.updatedAt ?? Date.now(), expires: r.expires ?? r.expiresAt }];
  });
  local.set(KEY, [...have, ...add]);
  return add.length;
}
