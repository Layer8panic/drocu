import type { RoadClass, Route, Settings, Span, Vehicle } from './types.ts';

/** Limiti generali (art. 142 CdS) per quando la mappa non dice niente. */
export const GENERAL: Record<RoadClass, number> = { motorway: 130, trunk: 110, primary: 90, secondary: 90, urban: 50 };
/** Tetto per i mezzi oltre 12 t. */
const TRUCK: Record<RoadClass, number> = { motorway: 80, trunk: 70, primary: 70, secondary: 70, urban: 50 };

export type LimitRules = Pick<Settings, 'vehicle' | 'newDriver' | 'rainLimits'>;

/** Il limite che vale per te: veicolo, neopatentato e pioggia compresi. */
export function effective(limit: number | null, cls: RoadClass, r: LimitRules, rain = false): number | null {
  if (limit === null) return null;
  if (r.vehicle === 'truck') return Math.min(limit, TRUCK[cls]);
  let l = limit;
  if (cls === 'motorway' || cls === 'trunk') {
    if (rain && r.rainLimits) l = Math.min(l, cls === 'motorway' ? 110 : 90);
    if (r.newDriver) l = Math.min(l, cls === 'motorway' ? 100 : 90);
  }
  return l;
}

/** Con una lista ordinata di tratti basta la ricerca binaria. */
export function spanAt(spans: Span[], m: number): Span | null {
  let lo = 0, hi = spans.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const s = spans[mid];
    if (m < s.from) hi = mid - 1;
    else if (m >= s.to) lo = mid + 1;
    else return s;
  }
  return null;
}

/** Interpreta maxspeed di OpenStreetMap, valori impliciti italiani compresi. */
export function parseMaxspeed(v?: string): number | null {
  if (!v) return null;
  const implicit: Record<string, number> = { 'IT:urban': 50, 'IT:rural': 90, 'IT:trunk': 110, 'IT:motorway': 130, walk: 10 };
  if (implicit[v]) return implicit[v];
  const m = /^(\d+)(\s*mph)?/.exec(v);
  return m ? Math.round(+m[1] * (m[2] ? 1.609 : 1)) : null;
}

/** Classe da nome strada e velocità media: serve solo finché non arrivano i dati veri. */
export function roughSpans(r: Pick<Route, 'steps' | 'dist'>): Span[] {
  const out: Span[] = [];
  r.steps.forEach((s, i) => {
    const n = r.steps[i + 1];
    if (!n || n.along <= s.along) return;
    const kmh = ((n.along - s.along) / Math.max(1, n.t - s.t)) * 3.6;
    const cls: RoadClass = /^A ?\d/.test(s.ref ?? '') ? 'motorway' : kmh > 95 ? 'motorway' : kmh > 78 ? 'trunk' : kmh > 58 ? 'primary' : kmh > 45 ? 'secondary' : 'urban';
    out.push({ from: s.along, to: n.along, limit: GENERAL[cls], guess: true, cls, name: s.road || undefined });
  });
  if (out.length) out[out.length - 1].to = Math.max(r.dist, out[out.length - 1].to) + 1;
  return out;
}

export const isElectric = (v: Vehicle) => v === 'ev';
