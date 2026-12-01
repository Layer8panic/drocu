/**
 * Guida libera: senza destinazione, come Radarbot o Waze aperti "a vuoto".
 * Limite dalla strada che stai percorrendo, autovelox e Tutor davanti a te nella tua direzione.
 */
import type { LatLng, RoadAlert, VehicleProfile } from '../types/navigation';
import type { LimitSegment } from '../adapters/overpassAdapter';
import { angleDiff, bearing, haversine, projectOnSegment } from './geoMath';
import { limitFor } from './alertEngine';

export interface FreeMatch {
  limitKmh: number | null;
  roadName?: string;
  roadClass?: LimitSegment['roadClass'];
}

/** Strada su cui sei: il segmento più vicino che va nella tua stessa direzione. */
export function matchRoad(p: LatLng, headingDeg: number | null, segments: LimitSegment[], profile: VehicleProfile): FreeMatch {
  let best: LimitSegment | null = null;
  let bestD = 30;
  for (const s of segments) {
    // filtro veloce: scarta i segmenti lontani prima della proiezione
    if (Math.abs(s.a.lat - p.lat) > 0.01 || Math.abs(s.a.lng - p.lng) > 0.014) continue;
    const proj = projectOnSegment(p, s.a, s.b);
    if (proj.distanceM >= bestD) continue;
    if (headingDeg !== null) {
      const diff = angleDiff(bearing(s.a, s.b), headingDeg);
      const ok = s.oneway ? diff < 40 : diff < 40 || diff > 140;
      if (!ok) continue;
    }
    bestD = proj.distanceM;
    best = s;
  }
  return best ? { limitKmh: limitFor(best.limit, profile), roadName: best.name, roadClass: best.roadClass } : { limitKmh: null };
}

export interface AheadAlert {
  alert: RoadAlert;
  distanceM: number;
}

/** Avvisi davanti a te (entro 2 km, nel cono della tua direzione, nel tuo senso di marcia). */
export function alertsAhead(p: LatLng, headingDeg: number | null, alerts: RoadAlert[], maxM = 2000): AheadAlert[] {
  if (headingDeg === null) return [];
  const now = Date.now();
  const out: AheadAlert[] = [];
  for (const a of alerts) {
    if (a.expiresAt && a.expiresAt < now) continue;
    const d = haversine(p, a.coordinates);
    if (d > maxM || d < 5) continue;
    const cone = d < 200 ? 50 : d < 600 ? 30 : 20;
    if (angleDiff(bearing(p, a.coordinates), headingDeg) > cone) continue;
    if (a.headingDeg !== undefined && angleDiff(a.headingDeg, headingDeg) > 75) continue; // carreggiata opposta
    out.push({ alert: a, distanceM: d });
  }
  return out.sort((x, y) => x.distanceM - y.distanceM);
}

/** Tutor in guida libera: distanza percorsa (odometro GPS) e tempo dal portale d'ingresso. */
export interface FreeTutor {
  sectionId: string;
  startTime: number;
  startOdo: number;
  limitKmh: number;
  end?: LatLng;
}
