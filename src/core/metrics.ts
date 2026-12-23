import type { Goal, RoadClass, Route, Settings } from './types.ts';
import { findCurves } from './curves.ts';

export interface Metrics { time: number; km: number; /** litri, kg o kWh */ use: number; cost: number; turns: number; curves: number; city: number; major: number; risk: number }

const RISK: Record<RoadClass, number> = { motorway: 0.5, trunk: 1, primary: 1.6, secondary: 2.2, urban: 1.3 };
/** Consumo rispetto alla media dichiarata, per tipo di strada. */
const USE: Record<RoadClass, number> = { motorway: 1.12, trunk: 0.95, primary: 0.88, secondary: 0.92, urban: 1.35 };
const USE_EV: Record<RoadClass, number> = { motorway: 1.3, trunk: 1.05, primary: 0.88, secondary: 0.85, urban: 0.85 };

export const PRICE_KWH = 0.45;

export function metrics(r: Route, s: Pick<Settings, 'vehicle' | 'consumption' | 'fuel'>, price: number): Metrics {
  const ev = s.vehicle === 'ev';
  let use = 0, city = 0, major = 0, risk = 0;
  for (const x of r.spans) {
    const km = Math.max(0, Math.min(x.to, r.dist) - x.from) / 1000;
    use += (km * s.consumption * (ev ? USE_EV : USE)[x.cls]) / 100;
    if (x.cls === 'urban') city += km;
    if (x.cls === 'motorway' || x.cls === 'trunk' || x.cls === 'primary') major += km;
    risk += km * RISK[x.cls] * (x.rough ? 1.5 : 1);
  }
  // salita: energia potenziale su 1,6 t (2 t elettrica), in discesa si recupera una parte
  if (r.climb) use += ev ? (r.climb * 2000 * 9.81 * 0.65) / 3.6e6 / 0.9 : (r.climb * 1600 * 9.81 * 0.5) / (s.fuel === 'gpl' ? 24e6 : 33e6) / 0.3;
  const turns = r.steps.filter((x) => !['cont', 'depart', 'arrive', 'via'].includes(x.kind)).length;
  const curves = findCurves(r).filter((c) => c.grade <= 3).length;
  const bad = r.alerts.filter((a) => a.cat === 'accident' || a.cat === 'hazard').length;
  const km = r.dist / 1000;
  return { time: r.time + (r.delay ?? 0), km, use, cost: use * (ev ? PRICE_KWH : price), turns, curves, city, major: major / Math.max(0.1, km), risk: risk + curves * 1.5 + bad * 4 };
}

function score(m: Metrics, g: Goal, r: Route): number {
  const ztl = r.ztl.length ? 3600 : 0; // una ZTL sul percorso va evitata qualunque sia il criterio
  switch (g) {
    case 'fast': return m.time + ztl;
    case 'short': return m.km + ztl;
    case 'eco': return m.cost + (r.toll ? m.km * 0.07 : 0) + ztl; // pedaggio stimato a 7 cent/km
    case 'easy': return m.turns * 2 + m.city * 0.6 + m.curves * 0.5 + ztl;
    case 'safe': return m.risk + ztl;
    case 'smooth': return (1 - m.major) * 100 + m.city * 2 + ztl;
  }
}

export function best(routes: Route[], g: Goal, s: Pick<Settings, 'vehicle' | 'consumption' | 'fuel'>, price: number): Route | null {
  let out: Route | null = null, v = Infinity;
  for (const r of routes) {
    const x = score(metrics(r, s, price), g, r);
    if (x < v) [out, v] = [r, x];
  }
  return out;
}
