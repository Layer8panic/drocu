/**
 * Criteri di scelta del percorso oltre al "più veloce".
 * Tutto calcolato dai dati reali del percorso: tipo di strada (limiti OSM), svolte, curve, avvisi.
 */
import type { NavRoute, RoadClass, VehicleProfile } from '../types/navigation';
import { findCurves } from './insights';

export type RouteGoal = 'fast' | 'short' | 'eco' | 'easy' | 'safe' | 'smooth';

export const GOAL_LABEL: Record<RouteGoal, string> = {
  fast: 'Più veloce',
  short: 'Più corto',
  eco: 'Risparmio',
  easy: 'Più semplice',
  safe: 'Più sicuro',
  smooth: 'Strade migliori',
};

export const GOAL_HINT: Record<RouteGoal, string> = {
  fast: 'Tempo totale con traffico',
  short: 'Meno chilometri',
  eco: 'Meno carburante: velocità regolari, poche ripartenze',
  easy: 'Meno svolte, rotonde e centro città',
  safe: 'Meno strade extraurbane secondarie, curve pericolose e incidenti',
  smooth: 'Più strade principali, meglio tenute: meno buche',
};

export interface RouteMetrics {
  timeS: number;
  km: number;
  fuelL: number;
  energyKwh: number;
  costEur: number;
  maneuvers: number;
  curves: number;
  urbanKm: number;
  majorShare: number;
  risk: number;
}

const CLASS_SPEED: Record<RoadClass, number> = { motorway: 115, trunk: 95, primary: 70, secondary: 60, urban: 32, other: 45 };
// rischio per km (più alto sulle extraurbane secondarie: è lì che in Italia avviene la maggior parte degli incidenti mortali)
const CLASS_RISK: Record<RoadClass, number> = { motorway: 0.5, trunk: 1, primary: 1.6, secondary: 2.2, urban: 1.3, other: 1.8 };

/** Consumo auto in l/100 km in funzione della velocità media (curva tipica di un'utilitaria a benzina). */
function litersPer100(v: number): number {
  if (v < 40) return 8; // città: soste e ripartenze
  return 4.6 + 0.00035 * (v - 65) ** 2;
}

export function routeMetrics(r: NavRoute, profile: VehicleProfile, fuelPrice = 1.8): RouteMetrics {
  let fuelL = 0;
  let urbanKm = 0;
  let majorKm = 0;
  let risk = 0;
  for (const s of r.speedLimits) {
    const km = Math.max(0, Math.min(s.toM, r.distanceM) - s.fromM) / 1000;
    if (km <= 0) continue;
    fuelL += (km * litersPer100(CLASS_SPEED[s.roadClass])) / 100;
    if (s.roadClass === 'urban') urbanKm += km;
    if (s.roadClass === 'motorway' || s.roadClass === 'trunk' || s.roadClass === 'primary') majorKm += km;
    risk += km * CLASS_RISK[s.roadClass];
  }
  const maneuvers = r.steps.filter((s) => s.type !== 'continue' && s.type !== 'depart' && s.type !== 'arrive').length;
  const roundabouts = r.steps.filter((s) => s.type === 'roundabout').length;
  fuelL += maneuvers * 0.012 + roundabouts * 0.01; // ogni ripartenza costa
  const curves = findCurves(r).length;
  const dangerous = r.alerts.filter((a) => a.category === 'accident' || a.category === 'hazard').length;
  risk += curves * 1.5 + dangerous * 4;
  const km = r.distanceM / 1000;
  const energyKwh = r.ev?.consumptionKwh ?? km * 0.16;
  const factor = profile === 'truck' ? 2.8 : profile === 'moto' ? 0.55 : 1;
  return {
    timeS: r.durationS + r.trafficDelayS,
    km,
    fuelL: fuelL * factor,
    energyKwh,
    costEur: profile === 'ev' ? energyKwh * 0.45 : fuelL * factor * fuelPrice,
    maneuvers: maneuvers + roundabouts,
    curves,
    urbanKm,
    majorShare: km > 0 ? majorKm / km : 0,
    risk,
  };
}

function score(m: RouteMetrics, goal: RouteGoal): number {
  switch (goal) {
    case 'fast':
      return m.timeS;
    case 'short':
      return m.km;
    case 'eco':
      return m.costEur;
    case 'easy':
      return m.maneuvers * 2 + m.urbanKm * 0.6 + m.curves * 0.5;
    case 'safe':
      return m.risk;
    case 'smooth':
      return (1 - m.majorShare) * 100 + m.urbanKm * 2;
  }
}

/** Il percorso migliore per ciascun criterio. */
export function bestByGoal(routes: NavRoute[], profile: VehicleProfile): Record<RouteGoal, string | null> {
  const goals = Object.keys(GOAL_LABEL) as RouteGoal[];
  const metrics = routes.map((r) => ({ id: r.id, m: routeMetrics(r, profile) }));
  const out = {} as Record<RouteGoal, string | null>;
  for (const g of goals) {
    const best = metrics.reduce<{ id: string; v: number } | null>((b, x) => {
      const v = score(x.m, g);
      return !b || v < b.v ? { id: x.id, v } : b;
    }, null);
    out[g] = best?.id ?? null;
  }
  return out;
}
