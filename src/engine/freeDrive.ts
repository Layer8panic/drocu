/**
 * Guida libera: senza destinazione, come Radarbot o Waze aperti "a vuoto".
 * Limite dalla strada che stai percorrendo, autovelox e Tutor davanti a te nella tua direzione.
 */
import type { LatLng, RoadAlert, VehicleProfile } from '../types/navigation';
import type { LimitSegment } from '../adapters/overpassAdapter';
import { angleDiff, bearing, haversine, projectOnSegment } from './geoMath';
import { limitFor } from './alertEngine';

/** Filtro veloce: il punto è dentro il riquadro del segmento (più un margine)? */
function near(s: LimitSegment, p: LatLng, m: number): boolean {
  return (
    p.lat >= Math.min(s.a.lat, s.b.lat) - m &&
    p.lat <= Math.max(s.a.lat, s.b.lat) + m &&
    p.lng >= Math.min(s.a.lng, s.b.lng) - m * 1.4 &&
    p.lng <= Math.max(s.a.lng, s.b.lng) + m * 1.4
  );
}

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
    if (!near(s, p, 0.004)) continue;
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

/** Il segmento di strada più vicino a un punto (entro maxM). */
function nearestSegment(p: LatLng, segments: LimitSegment[], maxM: number): LimitSegment | null {
  let best: LimitSegment | null = null;
  let bestD = maxM;
  for (const s of segments) {
    if (!near(s, p, 0.004)) continue;
    const d = projectOnSegment(p, s.a, s.b).distanceM;
    if (d < bestD) {
      bestD = d;
      best = s;
    }
  }
  return best;
}

/**
 * Avvisi davanti a te. Un avviso vale solo se:
 * - è nel tuo senso di marcia (cono stretto),
 * - sta sulla stessa strada che stai percorrendo (stesso nome o stessa autostrada),
 *   oppure, se la strada non ha nome, è quasi dritto davanti a te e vicino;
 * - se ha una direzione, è quella in cui vai tu.
 * Così non suonano gli autovelox delle strade parallele, delle laterali o dell'altra carreggiata.
 */
export function alertsAhead(
  p: LatLng,
  headingDeg: number | null,
  alerts: RoadAlert[],
  segments: LimitSegment[],
  current: FreeMatch,
  maxM = 1500,
): AheadAlert[] {
  if (headingDeg === null) return [];
  const now = Date.now();
  const out: AheadAlert[] = [];
  for (const a of alerts) {
    if (a.expiresAt && a.expiresAt < now) continue;
    const d = haversine(p, a.coordinates);
    if (d > maxM || d < 5) continue;
    const cone = d < 150 ? 35 : d < 500 ? 20 : 12;
    if (angleDiff(bearing(p, a.coordinates), headingDeg) > cone) continue;
    if (a.headingDeg !== undefined && angleDiff(a.headingDeg, headingDeg) > 60) continue;
    const seg = nearestSegment(a.coordinates, segments, 35);
    if (segments.length && !seg) continue; // non è su una strada che conosciamo
    if (seg) {
      const segDir = bearing(seg.a, seg.b);
      const diff = angleDiff(segDir, headingDeg);
      const parallel = seg.oneway ? diff < 45 : diff < 45 || diff > 135;
      if (!parallel) continue; // è su una strada che incrocia la tua
      const sameName = !!current.roadName && !!seg.name && seg.name === current.roadName;
      const sameMotorway = current.roadClass === 'motorway' && seg.roadClass === 'motorway';
      if (!sameName && !sameMotorway && !(d < 400 && angleDiff(bearing(p, a.coordinates), headingDeg) < 10)) continue;
    }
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
