import type { LatLng, SnapResult } from '../types/navigation';

export const EARTH_RADIUS_M = 6371008.8;
const toRad = (d: number) => (d * Math.PI) / 180;
const toDeg = (r: number) => (r * 180) / Math.PI;

/** Distanza ortodromica in metri (formula di Haversine). */
export function haversine(a: LatLng, b: LatLng): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const s =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** Rotta iniziale da a verso b, 0-360. */
export function bearing(a: LatLng, b: LatLng): number {
  const φ1 = toRad(a.lat);
  const φ2 = toRad(b.lat);
  const Δλ = toRad(b.lng - a.lng);
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

/** Differenza angolare minima tra due direzioni, 0-180. */
export function angleDiff(a: number, b: number): number {
  const d = Math.abs((((a - b) % 360) + 540) % 360 - 180);
  return d;
}

export function normalizeDeg(d: number): number {
  return ((d % 360) + 360) % 360;
}

/** Punto a distanza e rotta date. */
export function destination(p: LatLng, distM: number, bearingDeg: number): LatLng {
  const δ = distM / EARTH_RADIUS_M;
  const θ = toRad(bearingDeg);
  const φ1 = toRad(p.lat);
  const λ1 = toRad(p.lng);
  const φ2 = Math.asin(Math.sin(φ1) * Math.cos(δ) + Math.cos(φ1) * Math.sin(δ) * Math.cos(θ));
  const λ2 = λ1 + Math.atan2(Math.sin(θ) * Math.sin(δ) * Math.cos(φ1), Math.cos(δ) - Math.sin(φ1) * Math.sin(φ2));
  return { lat: toDeg(φ2), lng: ((toDeg(λ2) + 540) % 360) - 180 };
}

export function cumulativeDistances(line: LatLng[]): number[] {
  const out = new Array<number>(line.length);
  let acc = 0;
  for (let i = 0; i < line.length; i++) {
    if (i > 0) acc += haversine(line[i - 1], line[i]);
    out[i] = acc;
  }
  return out;
}

/** Aggiunge vertici intermedi in modo che nessun segmento superi maxStepM. */
export function densify(line: LatLng[], maxStepM: number): LatLng[] {
  if (line.length < 2) return line.slice();
  const out: LatLng[] = [line[0]];
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1];
    const b = line[i];
    const d = haversine(a, b);
    const n = Math.max(1, Math.ceil(d / maxStepM));
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      out.push({ lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t });
    }
  }
  return out;
}

/** Proiezione locale equirettangolare, precisa entro pochi km: va benissimo per lo snap. */
function toLocal(origin: LatLng, p: LatLng): [number, number] {
  const x = toRad(p.lng - origin.lng) * Math.cos(toRad(origin.lat)) * EARTH_RADIUS_M;
  const y = toRad(p.lat - origin.lat) * EARTH_RADIUS_M;
  return [x, y];
}

export interface SegmentProjection {
  t: number;
  point: LatLng;
  distanceM: number;
}

export function projectOnSegment(p: LatLng, a: LatLng, b: LatLng): SegmentProjection {
  const [bx, by] = toLocal(a, b);
  const [px, py] = toLocal(a, p);
  const len2 = bx * bx + by * by;
  let t = len2 === 0 ? 0 : (px * bx + py * by) / len2;
  t = Math.max(0, Math.min(1, t));
  const point = { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t };
  const dx = px - bx * t;
  const dy = py - by * t;
  return { t, point, distanceM: Math.sqrt(dx * dx + dy * dy) };
}

/**
 * Snap-to-road sul percorso attivo.
 * Se hintIndex è dato cerca prima in una finestra attorno all'ultimo segmento noto:
 * evita salti sul tratto parallelo o sul ritorno di un cavalcavia.
 */
export function snapToRoute(
  p: LatLng,
  line: LatLng[],
  cumulative: number[],
  hintIndex?: number,
  windowSize = 60,
): SnapResult | null {
  if (line.length < 2) return null;
  const search = (from: number, to: number) => {
    let best: { i: number; proj: SegmentProjection } | null = null;
    for (let i = Math.max(0, from); i < Math.min(line.length - 1, to); i++) {
      const proj = projectOnSegment(p, line[i], line[i + 1]);
      if (!best || proj.distanceM < best.proj.distanceM) best = { i, proj };
    }
    return best;
  };

  let best =
    hintIndex !== undefined ? search(hintIndex - 5, hintIndex + windowSize) : null;
  if (!best || best.proj.distanceM > 60) {
    const global = search(0, line.length - 1);
    if (global && (!best || global.proj.distanceM < best.proj.distanceM)) best = global;
  }
  if (!best) return null;
  const { i, proj } = best;
  const segLen = cumulative[i + 1] - cumulative[i];
  return {
    point: proj.point,
    segmentIndex: i,
    distanceAlongM: cumulative[i] + segLen * proj.t,
    offRouteM: proj.distanceM,
    routeBearingDeg: bearing(line[i], line[i + 1]),
  };
}

/** Punto (e rotta) a una certa distanza lungo la polilinea. */
export function pointAlong(
  line: LatLng[],
  cumulative: number[],
  distM: number,
): { point: LatLng; bearingDeg: number; segmentIndex: number } {
  const total = cumulative[cumulative.length - 1];
  const d = Math.max(0, Math.min(total, distM));
  // ricerca binaria del segmento
  let lo = 0;
  let hi = cumulative.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cumulative[mid] <= d) lo = mid;
    else hi = mid;
  }
  const a = line[lo];
  const b = line[Math.min(lo + 1, line.length - 1)];
  const seg = cumulative[Math.min(lo + 1, cumulative.length - 1)] - cumulative[lo];
  const t = seg > 0 ? (d - cumulative[lo]) / seg : 0;
  return {
    point: { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t },
    bearingDeg: bearing(a, b),
    segmentIndex: lo,
  };
}

export interface BBox {
  south: number;
  west: number;
  north: number;
  east: number;
}

export function bboxOf(points: LatLng[], padM = 0): BBox {
  let south = 90, north = -90, west = 180, east = -180;
  for (const p of points) {
    if (p.lat < south) south = p.lat;
    if (p.lat > north) north = p.lat;
    if (p.lng < west) west = p.lng;
    if (p.lng > east) east = p.lng;
  }
  const dLat = padM / 111320;
  const dLng = padM / (111320 * Math.cos(toRad((south + north) / 2)));
  return { south: south - dLat, north: north + dLat, west: west - dLng, east: east + dLng };
}

/** Griglia spaziale semplice per ricerche "vicino a" su migliaia di punti. */
export class GridIndex<T extends LatLng> {
  private cells = new Map<string, T[]>();
  constructor(private cellDeg = 0.005) {}
  private key(lat: number, lng: number) {
    return `${Math.floor(lat / this.cellDeg)}:${Math.floor(lng / this.cellDeg)}`;
  }
  insert(item: T) {
    const k = this.key(item.lat, item.lng);
    const arr = this.cells.get(k);
    if (arr) arr.push(item);
    else this.cells.set(k, [item]);
  }
  nearby(p: LatLng): T[] {
    const ci = Math.floor(p.lat / this.cellDeg);
    const cj = Math.floor(p.lng / this.cellDeg);
    const out: T[] = [];
    for (let di = -1; di <= 1; di++)
      for (let dj = -1; dj <= 1; dj++) {
        const arr = this.cells.get(`${ci + di}:${cj + dj}`);
        if (arr) out.push(...arr);
      }
    return out;
  }
}

/** Decodifica polyline Google/OSRM (precisione 5) – usata da ORS/TomTom fallback. */
export function decodePolyline(str: string, precision = 5): LatLng[] {
  const factor = 10 ** precision;
  const out: LatLng[] = [];
  let index = 0, lat = 0, lng = 0;
  while (index < str.length) {
    let result = 0, shift = 0, b: number;
    do {
      b = str.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    lat += result & 1 ? ~(result >> 1) : result >> 1;
    result = 0;
    shift = 0;
    do {
      b = str.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    lng += result & 1 ? ~(result >> 1) : result >> 1;
    out.push({ lat: lat / factor, lng: lng / factor });
  }
  return out;
}

export function formatDistance(m: number): string {
  if (m < 1000) return `${Math.max(0, Math.round(m / 10) * 10)} m`;
  return `${(m / 1000).toFixed(m < 10000 ? 1 : 0).replace('.', ',')} km`;
}

export function formatDuration(s: number): string {
  const min = Math.round(s / 60);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  return `${h} h ${String(min % 60).padStart(2, '0')}`;
}
