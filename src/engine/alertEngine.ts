import type {
  AlertCategory,
  LatLng,
  NavRoute,
  RoadAlert,
  RouteAlert,
  SourceId,
  TutorSession,
  VehicleProfile,
  SpeedLimitByVehicle,
} from '../types/navigation';
import { angleDiff, bboxOf, haversine, snapToRoute } from './geoMath';

/* ------------------------------------------------------------------ */
/* Deduplicazione multi-fonte                                          */
/* ------------------------------------------------------------------ */

/** Categorie che possono descrivere lo stesso evento reale. */
const GROUP: Record<AlertCategory, string> = {
  fixed_camera: 'fixed',
  tutor_start: 'tutor_start',
  tutor_end: 'tutor_end',
  mobile_camera: 'mobile',
  police_check: 'mobile',
  red_light_camera: 'redlight',
  ztl: 'ztl',
  accident: 'incident',
  hazard: 'incident',
  roadwork: 'roadwork',
  congestion: 'congestion',
};

/** Se due categorie dello stesso gruppo si fondono, vince la più specifica. */
const CATEGORY_PRIORITY: AlertCategory[] = ['mobile_camera', 'police_check', 'accident', 'hazard'];

export interface DedupOptions {
  radiusM: number;
  /** Oltre questa differenza di direzione gli eventi non si fondono (default 120°) */
  maxHeadingDiffDeg: number;
}

/** Confidenza combinata: probabilità che almeno una fonte abbia ragione. */
export function combineConfidence(scores: number[]): number {
  const p = scores.reduce((acc, s) => acc * (1 - Math.max(0, Math.min(100, s)) / 100), 1);
  return Math.min(99, Math.round((1 - p) * 100));
}

export function headingsCompatible(a: number | undefined, b: number | undefined, maxDiff: number): boolean {
  if (a === undefined || b === undefined) return true;
  return angleDiff(a, b) <= maxDiff;
}

function mergeLimit(a?: SpeedLimitByVehicle, b?: SpeedLimitByVehicle): SpeedLimitByVehicle | undefined {
  if (!a) return b;
  if (!b) return a;
  // In caso di disaccordo tieni il limite più basso: avviso prudente
  return {
    car: Math.min(a.car, b.car),
    truck: a.truck !== undefined && b.truck !== undefined ? Math.min(a.truck, b.truck) : a.truck ?? b.truck,
    moto: a.moto ?? b.moto,
  };
}

interface Cluster {
  alert: RoadAlert;
  members: RoadAlert[];
}

/**
 * Fonde le segnalazioni compatibili entro radiusM (Haversine).
 * Non fonde mai eventi con direzione di marcia opposta (es. autovelox sull'altra carreggiata).
 */
export function dedupeAlerts(alerts: RoadAlert[], opts: DedupOptions): RoadAlert[] {
  const now = Date.now();
  const live = alerts.filter((a) => !a.expiresAt || a.expiresAt > now);
  const sorted = [...live].sort((a, b) => b.confidenceScore - a.confidenceScore);
  const clusters: Cluster[] = [];

  for (const a of sorted) {
    const g = GROUP[a.category];
    let target: Cluster | undefined;
    let bestD = Infinity;
    for (const c of clusters) {
      if (GROUP[c.alert.category] !== g) continue;
      if (a.tutorSectionId && c.alert.tutorSectionId && a.tutorSectionId !== c.alert.tutorSectionId) continue;
      if (!headingsCompatible(a.headingDeg, c.alert.headingDeg, opts.maxHeadingDiffDeg)) continue;
      const d = haversine(a.coordinates, c.alert.coordinates);
      if (d <= opts.radiusM && d < bestD) {
        bestD = d;
        target = c;
      }
    }
    if (!target) {
      clusters.push({ alert: { ...a, sources: [...a.sources] }, members: [a] });
      continue;
    }
    target.members.push(a);
    const m = target.members;
    const base = target.alert;
    // centroide pesato sulla confidenza
    const w = m.reduce((s, x) => s + Math.max(1, x.confidenceScore), 0);
    const coordinates: LatLng = {
      lat: m.reduce((s, x) => s + x.coordinates.lat * Math.max(1, x.confidenceScore), 0) / w,
      lng: m.reduce((s, x) => s + x.coordinates.lng * Math.max(1, x.confidenceScore), 0) / w,
    };
    const sources = Array.from(new Set<SourceId>(m.flatMap((x) => x.sources)));
    const category =
      CATEGORY_PRIORITY.find((c) => m.some((x) => x.category === c)) ?? base.category;
    target.alert = {
      ...base,
      category,
      coordinates,
      headingDeg: base.headingDeg ?? a.headingDeg,
      speedLimitKmh: mergeLimit(base.speedLimitKmh, a.speedLimitKmh),
      sources,
      confidenceScore: combineConfidence(m.map((x) => x.confidenceScore)),
      updatedAt: Math.max(base.updatedAt, a.updatedAt),
      expiresAt:
        base.expiresAt === undefined || a.expiresAt === undefined
          ? undefined
          : Math.max(base.expiresAt, a.expiresAt),
      confirmations: (base.confirmations ?? 0) + (a.confirmations ?? 0),
      tutorSectionId: base.tutorSectionId ?? a.tutorSectionId,
      description: base.description ?? a.description,
    };
  }
  return clusters.map((c) => c.alert);
}

/** Segnalazioni che cambiano di continuo: valgono solo se recenti. */
const TEMPORARY = new Set(['mobile_camera', 'police_check', 'accident', 'hazard', 'congestion']);
export const FRESH_MS = 30 * 60_000;

/** Tiene solo le segnalazioni temporanee dell'ultima mezz'ora (le tue restano fino alla scadenza). */
export function onlyFresh<T extends RoadAlert>(alerts: T[], now = Date.now()): T[] {
  return alerts.filter((a) => !TEMPORARY.has(a.category) || a.sources.includes('user') || now - a.updatedAt <= FRESH_MS);
}

/* ------------------------------------------------------------------ */
/* Proiezione degli avvisi sul percorso                                */
/* ------------------------------------------------------------------ */

export interface ProjectOptions {
  corridorM: number;
  /** Un avviso direzionale vale solo se la sua direzione è entro questo angolo dalla rotta */
  maxHeadingToRouteDeg: number;
}

export function projectAlertsOnRoute(
  alerts: RoadAlert[],
  route: Pick<NavRoute, 'geometry' | 'cumulative'>,
  opts: ProjectOptions = { corridorM: 25, maxHeadingToRouteDeg: 60 },
): RouteAlert[] {
  const bb = bboxOf(route.geometry, opts.corridorM + 50);
  const out: RouteAlert[] = [];
  for (const a of alerts) {
    const { lat, lng } = a.coordinates;
    if (lat < bb.south || lat > bb.north || lng < bb.west || lng > bb.east) continue;
    const snap = snapToRoute(a.coordinates, route.geometry, route.cumulative);
    if (!snap || snap.offRouteM > opts.corridorM) continue;
    if (a.headingDeg !== undefined && angleDiff(a.headingDeg, snap.routeBearingDeg) > opts.maxHeadingToRouteDeg) {
      continue; // carreggiata opposta
    }
    out.push({ ...a, distanceAlongM: snap.distanceAlongM, offsetM: snap.offRouteM });
  }
  return out.sort((x, y) => x.distanceAlongM - y.distanceAlongM);
}

export function alertsAhead(alerts: RouteAlert[], alongM: number, lookaheadM: number): RouteAlert[] {
  return alerts.filter((a) => a.distanceAlongM >= alongM - 5 && a.distanceAlongM - alongM <= lookaheadM);
}

/* ------------------------------------------------------------------ */
/* Limiti di velocità                                                   */
/* ------------------------------------------------------------------ */

export function limitFor(limit: SpeedLimitByVehicle | undefined, profile: VehicleProfile): number | null {
  if (!limit) return null;
  if (profile === 'truck') return limit.truck ?? Math.min(limit.car, 80);
  if (profile === 'moto') return limit.moto ?? limit.car;
  return limit.car;
}

export function speedLimitAt(route: NavRoute, alongM: number, profile: VehicleProfile): number | null {
  const span = route.speedLimits.find((s) => alongM >= s.fromM && alongM < s.toM);
  return span ? limitFor(span.limit, profile) : null;
}

/* ------------------------------------------------------------------ */
/* Tutor / velocità media                                               */
/* ------------------------------------------------------------------ */

export interface TutorSection {
  id: string;
  startAlongM: number;
  endAlongM: number;
  limit: SpeedLimitByVehicle;
}

/** Accoppia ogni tutor_start al primo tutor_end successivo (stessa sezione se dichiarata). */
export function findTutorSections(alerts: RouteAlert[]): TutorSection[] {
  const sections: TutorSection[] = [];
  const starts = alerts.filter((a) => a.category === 'tutor_start');
  for (const s of starts) {
    const end = alerts.find(
      (e) =>
        e.category === 'tutor_end' &&
        e.distanceAlongM > s.distanceAlongM &&
        (!s.tutorSectionId || !e.tutorSectionId || s.tutorSectionId === e.tutorSectionId),
    );
    if (!end) continue;
    sections.push({
      id: s.tutorSectionId ?? s.id,
      startAlongM: s.distanceAlongM,
      endAlongM: end.distanceAlongM,
      limit: s.speedLimitKmh ?? end.speedLimitKmh ?? { car: 130, truck: 80 },
    });
  }
  return sections;
}

/**
 * Traccia la sessione Tutor. Usa la distanza percorsa lungo il tracciato
 * (non la distanza in linea d'aria) e il tempo reale o simulato.
 */
export class TutorTracker {
  private session: { section: TutorSection; startTime: number } | null = null;
  private done = new Set<string>();

  reset() {
    this.session = null;
    this.done.clear();
  }

  update(sections: TutorSection[], alongM: number, nowMs: number, profile: VehicleProfile): TutorSession | null {
    if (!this.session) {
      const s = sections.find(
        (x) => !this.done.has(x.id) && alongM >= x.startAlongM && alongM < x.endAlongM,
      );
      if (s) this.session = { section: s, startTime: nowMs };
    }
    if (!this.session) return null;

    const { section, startTime } = this.session;
    if (alongM >= section.endAlongM || alongM < section.startAlongM - 200) {
      this.done.add(section.id);
      this.session = null;
      return null;
    }
    const limitKmh = limitFor(section.limit, profile) ?? 130;
    const traveledM = Math.max(0, alongM - section.startAlongM);
    const elapsedS = Math.max(0.001, (nowMs - startTime) / 1000);
    const averageKmh = traveledM / elapsedS * 3.6;
    const totalM = section.endAlongM - section.startAlongM;
    const remainingM = totalM - traveledM;
    const allowedTotalS = totalM / (limitKmh / 3.6);
    const remainingS = allowedTotalS - elapsedS;
    const requiredKmh = remainingS > 0 ? (remainingM / remainingS) * 3.6 : null;
    return {
      sectionId: section.id,
      startAlongM: section.startAlongM,
      endAlongM: section.endAlongM,
      startTime,
      limitKmh,
      traveledM,
      elapsedS,
      averageKmh: elapsedS < 3 ? 0 : averageKmh,
      remainingM,
      requiredKmh,
      overLimit: elapsedS >= 3 && averageKmh > limitKmh,
    };
  }
}

/* ------------------------------------------------------------------ */
/* Pianificatore annunci                                                */
/* ------------------------------------------------------------------ */

export interface Announcement {
  alert: RouteAlert;
  thresholdM: number;
  distanceM: number;
}

/**
 * Decide quali annunci fare: ogni avviso viene annunciato una sola volta
 * per ciascuna soglia (es. 800, 400, 150 m). Le soglie già superate
 * quando l'avviso compare non vengono recuperate (niente raffiche).
 */
export class AnnouncementPlanner {
  private said = new Set<string>();

  reset() {
    this.said.clear();
  }

  next(alerts: RouteAlert[], alongM: number, thresholds: number[]): Announcement[] {
    const sortedT = [...thresholds].sort((a, b) => b - a);
    const out: Announcement[] = [];
    for (const a of alerts) {
      const d = a.distanceAlongM - alongM;
      if (d < 0 || d > sortedT[0] + 50) continue;
      // soglia più vicina già raggiunta
      const reached = sortedT.filter((t) => d <= t);
      if (!reached.length) continue;
      const t = reached[reached.length - 1];
      const key = `${a.id}:${t}`;
      if (this.said.has(key)) continue;
      // segna anche le soglie più alte, così non vengono recuperate dopo
      for (const r of reached) this.said.add(`${a.id}:${r}`);
      out.push({ alert: a, thresholdM: t, distanceM: d });
    }
    return out;
  }
}
