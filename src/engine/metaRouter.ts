import type { NavRoute, RoadClass, RouteAlert, SpeedLimitSpan, SpeedLimitByVehicle } from '../types/navigation';
import type { RawRoute } from '../adapters/types';
import { cumulativeDistances, densify, haversine } from './geoMath';

/** Limiti generali del Codice della Strada (auto / mezzi pesanti > 3,5 t). */
export const DEFAULT_LIMITS: Record<RoadClass, SpeedLimitByVehicle> = {
  motorway: { car: 130, truck: 80 },
  trunk: { car: 110, truck: 70 },
  primary: { car: 90, truck: 70 },
  secondary: { car: 90, truck: 70 },
  urban: { car: 50, truck: 50 },
  other: { car: 50, truck: 50 },
};

export function classifyBySpeed(kmh: number, ref?: string): RoadClass {
  if (ref && /^A\d/i.test(ref.trim())) return 'motorway';
  if (kmh >= 95) return 'motorway';
  if (kmh >= 75) return 'trunk';
  if (kmh >= 55) return 'primary';
  if (kmh >= 38) return 'secondary';
  return 'urban';
}

/** Stima dei limiti dalla velocità media del motore di routing (fallback se OSM non risponde). */
export function estimateSpeedLimits(raw: RawRoute, totalM: number): SpeedLimitSpan[] {
  const segs = raw.segmentSpeeds?.length
    ? raw.segmentSpeeds
    : [{ fromM: 0, toM: totalM, kmh: raw.durationS > 0 ? (raw.distanceM / raw.durationS) * 3.6 : 50 }];
  const spans: SpeedLimitSpan[] = [];
  for (const s of segs) {
    const roadClass = classifyBySpeed(s.kmh, s.ref);
    const last = spans[spans.length - 1];
    if (last && last.roadClass === roadClass && Math.abs(last.toM - s.fromM) < 1) {
      last.toM = s.toM;
    } else {
      spans.push({ fromM: s.fromM, toM: s.toM, roadClass, limit: DEFAULT_LIMITS[roadClass], source: raw.provider });
    }
  }
  if (spans.length) spans[spans.length - 1].toM = Math.max(spans[spans.length - 1].toM, totalM + 1);
  return spans;
}

/** Sovrappone i limiti puntuali di OSM alle stime: OSM vince dove esiste. */
export function mergeSpeedLimits(base: SpeedLimitSpan[], overlay: SpeedLimitSpan[]): SpeedLimitSpan[] {
  if (!overlay.length) return base;
  const out: SpeedLimitSpan[] = [];
  const cuts = new Set<number>();
  for (const s of [...base, ...overlay]) {
    cuts.add(s.fromM);
    cuts.add(s.toM);
  }
  const points = [...cuts].sort((a, b) => a - b);
  for (let i = 0; i < points.length - 1; i++) {
    const from = points[i];
    const to = points[i + 1];
    const mid = (from + to) / 2;
    const o = overlay.find((s) => mid >= s.fromM && mid < s.toM);
    const b = base.find((s) => mid >= s.fromM && mid < s.toM);
    const pick = o ?? b;
    if (!pick) continue;
    const last = out[out.length - 1];
    if (last && last.limit.car === pick.limit.car && last.limit.truck === pick.limit.truck && last.source === pick.source) {
      last.toM = to;
    } else {
      out.push({ ...pick, fromM: from, toM: to });
    }
  }
  return out;
}

let routeCounter = 0;

export function buildNavRoute(raw: RawRoute): NavRoute {
  // vertici ogni ~25 m: snap e simulatore più fluidi
  const geometry = densify(raw.geometry, 25);
  const cumulative = cumulativeDistances(geometry);
  const total = cumulative[cumulative.length - 1] ?? 0;
  routeCounter += 1;
  return {
    id: `${raw.provider}-${routeCounter}`,
    name: raw.name,
    provider: raw.provider,
    geometry,
    cumulative,
    distanceM: raw.distanceM || total,
    durationS: raw.durationS,
    trafficDelayS: raw.trafficDelayS ?? 0,
    trafficSources: raw.trafficDelayS !== undefined ? [raw.provider] : [],
    steps: raw.steps,
    speedLimits: estimateSpeedLimits(raw, total),
    alerts: [],
    isDemo: raw.isDemo,
    travelMode: raw.travelMode ?? 'car',
  };
}

/** Due percorsi sono "uguali" se condividono quasi tutta la geometria. */
export function similarRoutes(a: NavRoute, b: NavRoute): boolean {
  if (Math.abs(a.distanceM - b.distanceM) / Math.max(a.distanceM, b.distanceM) > 0.03) return false;
  const step = Math.max(1, Math.floor(a.geometry.length / 20));
  let far = 0;
  let n = 0;
  for (let i = 0; i < a.geometry.length; i += step) {
    n++;
    const p = a.geometry[i];
    let min = Infinity;
    for (let j = 0; j < b.geometry.length; j += 4) {
      const d = haversine(p, b.geometry[j]);
      if (d < min) min = d;
      if (min < 120) break;
    }
    if (min > 200) far++;
  }
  return far / n < 0.1;
}

/** Peso di ogni categoria nel punteggio del percorso (secondi equivalenti per avviso). */
const ALERT_WEIGHT: Record<RouteAlert['category'], number> = {
  fixed_camera: 0.6,
  tutor_start: 0.8,
  tutor_end: 0,
  mobile_camera: 0.8,
  police_check: 0.5,
  red_light_camera: 0.4,
  ztl: 6, // una ZTL sul percorso è quasi sempre da evitare
  accident: 3,
  hazard: 1.5,
  roadwork: 1.2,
  congestion: 1,
};

export interface ScoreWeights {
  alertPenaltyS: number;
}

export interface ScoreBreakdown {
  totalS: number;
  alertsWeighted: number;
}

export function scoreRoute(route: NavRoute, w: ScoreWeights): ScoreBreakdown {
  const alertsWeighted = route.alerts.reduce((s, a) => s + ALERT_WEIGHT[a.category] * (0.5 + a.confidenceScore / 200), 0);
  const totalS = route.durationS + route.trafficDelayS + alertsWeighted * w.alertPenaltyS;
  return { totalS, alertsWeighted };
}

/** Ordina e marca il "Percorso Unificato Ottimale". */
export function rankRoutes(routes: NavRoute[], w: ScoreWeights): NavRoute[] {
  const scored = routes.map((r) => ({ ...r, score: scoreRoute(r, w).totalS, isUnifiedBest: false }));
  scored.sort((a, b) => (a.score ?? 0) - (b.score ?? 0));
  if (scored[0]) scored[0].isUnifiedBest = true;
  return scored;
}
