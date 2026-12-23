import type { LL } from './types.ts';

const R = 6371008.8;
const rad = Math.PI / 180;

export function dist(a: LL, b: LL): number {
  const s = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

export function bearing(a: LL, b: LL): number {
  const dl = (b.lng - a.lng) * rad;
  const y = Math.sin(dl) * Math.cos(b.lat * rad);
  const x = Math.cos(a.lat * rad) * Math.sin(b.lat * rad) - Math.sin(a.lat * rad) * Math.cos(b.lat * rad) * Math.cos(dl);
  return (Math.atan2(y, x) / rad + 360) % 360;
}

/** Da a verso b, tra -180 e 180: positivo = a destra. */
export const turn = (a: number, b: number) => ((((b - a) % 360) + 540) % 360) - 180;
export const angle = (a: number, b: number) => Math.abs(turn(a, b));

export function move(p: LL, m: number, deg: number): LL {
  const dLat = (m * Math.cos(deg * rad)) / R / rad;
  return { lat: p.lat + dLat, lng: p.lng + (m * Math.sin(deg * rad)) / (R * Math.cos(p.lat * rad)) / rad };
}

export function cumulative(pts: LL[]): number[] {
  const out = [0];
  for (let i = 1; i < pts.length; i++) out.push(out[i - 1] + dist(pts[i - 1], pts[i]));
  return out;
}

/** Proiezione di p sul segmento ab (piano locale, preciso a scala stradale). */
export function project(p: LL, a: LL, b: LL): { t: number; at: LL; d: number } {
  const k = Math.cos(a.lat * rad) * R * rad;
  const m = R * rad;
  const bx = (b.lng - a.lng) * k, by = (b.lat - a.lat) * m;
  const px = (p.lng - a.lng) * k, py = (p.lat - a.lat) * m;
  const l = bx * bx + by * by;
  const t = l ? Math.max(0, Math.min(1, (px * bx + py * by) / l)) : 0;
  return { t, at: { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t }, d: Math.hypot(px - bx * t, py - by * t) };
}

/** Indice del segmento che contiene la distanza m. */
export function segAt(cum: number[], m: number): number {
  let lo = 0, hi = cum.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= m) lo = mid;
    else hi = mid;
  }
  return lo;
}

export function pointAt(pts: LL[], cum: number[], m: number): { at: LL; heading: number; i: number } {
  const d = Math.max(0, Math.min(cum[cum.length - 1], m));
  const i = segAt(cum, d);
  const a = pts[i], b = pts[Math.min(i + 1, pts.length - 1)];
  const l = (cum[i + 1] ?? cum[i]) - cum[i];
  const t = l > 0 ? (d - cum[i]) / l : 0;
  return { at: { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t }, heading: bearing(a, b), i };
}

export interface Snap { along: number; off: number; at: LL; heading: number; i: number }

/**
 * Aggancio alla linea. Con `near` cerca prima attorno al punto già raggiunto, e la direzione di marcia
 * pesa sulla scelta: così non si salta sulla carreggiata opposta o sotto un cavalcavia.
 */
export function snap(p: LL, pts: LL[], cum: number[], near?: number, heading?: number | null): Snap | null {
  if (pts.length < 2) return null;
  const scan = (from: number, to: number) => {
    let best: (Snap & { cost: number }) | null = null;
    for (let i = Math.max(0, from); i < Math.min(pts.length - 1, to); i++) {
      const q = project(p, pts[i], pts[i + 1]);
      if (best && q.d >= best.cost) continue;
      const h = bearing(pts[i], pts[i + 1]);
      const cost = q.d + (heading != null && angle(h, heading) > 70 ? 45 : 0);
      if (!best || cost < best.cost) best = { along: cum[i] + (cum[i + 1] - cum[i]) * q.t, off: q.d, at: q.at, heading: h, i, cost };
    }
    return best;
  };
  if (near !== undefined) {
    const b = scan(segAt(cum, Math.max(0, near - 150)), segAt(cum, near + 900) + 2);
    if (b && b.cost < 40) return b;
  }
  return scan(0, pts.length);
}

export function decode(s: string, precision = 6): LL[] {
  const f = 10 ** precision;
  const out: LL[] = [];
  let i = 0, lat = 0, lng = 0;
  const next = () => {
    let r = 0, sh = 0, b: number;
    do {
      b = s.charCodeAt(i++) - 63;
      r |= (b & 31) << sh;
      sh += 5;
    } while (b >= 32);
    return r & 1 ? ~(r >> 1) : r >> 1;
  };
  while (i < s.length) {
    lat += next();
    lng += next();
    out.push({ lat: lat / f, lng: lng / f });
  }
  return out;
}

export function encode(pts: LL[], precision = 6): string {
  const f = 10 ** precision;
  let out = '', pa = 0, pb = 0;
  const put = (d: number) => {
    let v = d < 0 ? ~(d << 1) : d << 1;
    while (v >= 32) {
      out += String.fromCharCode((32 | (v & 31)) + 63);
      v >>= 5;
    }
    out += String.fromCharCode(v + 63);
  };
  for (const p of pts) {
    const a = Math.round(p.lat * f), b = Math.round(p.lng * f);
    put(a - pa);
    put(b - pb);
    [pa, pb] = [a, b];
  }
  return out;
}

export interface Box { s: number; w: number; n: number; e: number }
export function boxOf(pts: LL[], pad = 0): Box {
  const b = { s: 90, w: 180, n: -90, e: -180 };
  for (const p of pts) {
    if (p.lat < b.s) b.s = p.lat;
    if (p.lat > b.n) b.n = p.lat;
    if (p.lng < b.w) b.w = p.lng;
    if (p.lng > b.e) b.e = p.lng;
  }
  const la = pad / 111320, lo = la / Math.cos(((b.s + b.n) / 2) * rad);
  return { s: b.s - la, w: b.w - lo, n: b.n + la, e: b.e + lo };
}
export const inBox = (p: LL, b: Box) => p.lat >= b.s && p.lat <= b.n && p.lng >= b.w && p.lng <= b.e;

export function inside(p: LL, ring: LL[]): boolean {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if (a.lat > p.lat !== b.lat > p.lat && p.lng < ((b.lng - a.lng) * (p.lat - a.lat)) / (b.lat - a.lat) + a.lng) c = !c;
  }
  return c;
}

/** Griglia per "cosa c'è vicino a questa linea" su decine di migliaia di punti. */
export class Grid<T> {
  private cells = new Map<string, T[]>();
  private size: number;
  constructor(size = 0.01) {
    this.size = size;
  }
  add(p: LL, v: T) {
    const k = `${Math.floor(p.lat / this.size)}:${Math.floor(p.lng / this.size)}`;
    const c = this.cells.get(k);
    if (c) c.push(v);
    else this.cells.set(k, [v]);
  }
  near(p: LL, r = 1): T[] {
    const i = Math.floor(p.lat / this.size), j = Math.floor(p.lng / this.size);
    const out: T[] = [];
    for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) out.push(...(this.cells.get(`${i + a}:${j + b}`) ?? []));
    return out;
  }
  /** Elementi nelle celle toccate dalla linea (con le otto attorno). */
  along(pts: LL[], cum: number[]): Set<T> {
    const out = new Set<T>();
    const seen = new Set<string>();
    for (let m = 0; m <= cum[cum.length - 1]; m += 400) {
      const { at } = pointAt(pts, cum, m);
      const k = `${Math.floor(at.lat / this.size)}:${Math.floor(at.lng / this.size)}`;
      if (seen.has(k)) continue;
      seen.add(k);
      for (const v of this.near(at)) out.add(v);
    }
    return out;
  }
}

export const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
export const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
