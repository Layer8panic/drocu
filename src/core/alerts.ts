import type { Alert, Cat, LL, Route, RouteAlert } from './types.ts';
import { angle, bearing, boxOf, dist, inBox, inside, pointAt, snap } from './geo.ts';

/** Categorie che possono descrivere lo stesso fatto. */
const GROUP: Record<Cat, string> = {
  fixed_camera: 'speed', mobile_camera: 'speed', tutor_start: 'in', tutor_end: 'out', red_light_camera: 'light', police_check: 'police',
  ztl: 'ztl', accident: 'event', hazard: 'event', roadwork: 'work', congestion: 'jam',
};
export const TEMPORARY = new Set<Cat>(['mobile_camera', 'police_check', 'accident', 'hazard', 'roadwork', 'congestion']);

export const TTL: Partial<Record<Cat, number>> = {
  mobile_camera: 2 * 36e5, police_check: 2 * 36e5, hazard: 36e5, accident: 36e5, roadwork: 24 * 36e5, congestion: 18e5,
};

/** Fonde le segnalazioni doppie. Non unisce mai due sensi di marcia diversi. */
export function dedupe(list: Alert[], radius = 90, now = Date.now()): Alert[] {
  const out: Alert[] = [];
  for (const a of list) {
    if (a.expires && a.expires < now) continue;
    const twin = out.find(
      (b) =>
        GROUP[a.cat] === GROUP[b.cat] &&
        a.section === b.section &&
        (a.heading === undefined || b.heading === undefined || angle(a.heading, b.heading) < 90) &&
        dist(a.at, b.at) <= radius,
    );
    if (!twin) {
      out.push({ ...a, sources: [...a.sources] });
      continue;
    }
    twin.sources = [...new Set([...twin.sources, ...a.sources])];
    twin.heading ??= a.heading;
    twin.limit = twin.limit && a.limit ? Math.min(twin.limit, a.limit) : twin.limit ?? a.limit;
    twin.updated = Math.max(twin.updated, a.updated);
    twin.expires = twin.expires && a.expires ? Math.max(twin.expires, a.expires) : undefined;
    twin.note ??= a.note;
  }
  return out;
}

/** Tiene solo gli avvisi sulla strada del percorso e nel tuo senso di marcia. */
export function onRoute(list: Alert[], r: Pick<Route, 'pts' | 'cum'>, corridor = 28): RouteAlert[] {
  const box = boxOf(r.pts, corridor + 20);
  const out: RouteAlert[] = [];
  for (const a of list) {
    if (!inBox(a.at, box)) continue;
    const s = snap(a.at, r.pts, r.cum, undefined, a.heading);
    if (!s || s.off > corridor) continue;
    if (a.heading !== undefined && angle(a.heading, s.heading) > 60) continue;
    out.push({ ...a, along: s.along });
  }
  // un Tutor vale solo se sul percorso ci sono ingresso e uscita, nell'ordine giusto
  const ends = new Map(out.filter((a) => a.cat === 'tutor_end').map((a) => [a.section, a.along]));
  const starts = new Map(out.filter((a) => a.cat === 'tutor_start').map((a) => [a.section, a.along]));
  return out
    .filter((a) => {
      if (a.cat === 'tutor_start') return (ends.get(a.section) ?? -1) > a.along;
      if (a.cat === 'tutor_end') return (starts.get(a.section) ?? Infinity) < a.along;
      return true;
    })
    .sort((x, y) => x.along - y.along);
}

export interface Zone { name: string; hours: string; ring: LL[] }

/** Ingressi nelle ZTL lungo il percorso. */
export function zonesOnRoute(zones: Zone[], r: Pick<Route, 'pts' | 'cum' | 'dist'>): { zone: Zone; along: number; endsInside: boolean }[] {
  const box = boxOf(r.pts);
  const last = r.pts[r.pts.length - 1];
  const out = [];
  for (const z of zones) {
    const zb = boxOf(z.ring);
    if (zb.s > box.n || zb.n < box.s || zb.w > box.e || zb.e < box.w) continue;
    if (inside(r.pts[0], z.ring)) continue; // sei già dentro: niente da segnalare
    let run = 0;
    for (let m = 0; m <= r.dist; m += 25) {
      const { at } = pointAt(r.pts, r.cum, m);
      run = inBox(at, zb) && inside(at, z.ring) ? run + 25 : 0;
      if (run >= 75) { // costeggiare il confine non conta
        out.push({ zone: z, along: Math.max(0, m - 75), endsInside: inside(last, z.ring) });
        break;
      }
    }
  }
  return out.sort((a, b) => a.along - b.along);
}

export interface Section { id: string; from: number; to: number; limit: number }
export function sections(alerts: RouteAlert[]): Section[] {
  return alerts
    .filter((a) => a.cat === 'tutor_start')
    .flatMap((a) => {
      const e = alerts.find((x) => x.cat === 'tutor_end' && x.section === a.section && x.along > a.along);
      return e ? [{ id: a.section ?? a.id, from: a.along, to: e.along, limit: a.limit || e.limit || 130 }] : [];
    });
}

export interface TutorView { id: string; limit: number; avg: number; left: number; pct: number; max: number | null; over: boolean }

/** Media Tutor: distanza sul tracciato e orologio del GPS. */
export class Tutor {
  private s: Section | null = null;
  private t0 = 0;
  private a0 = 0;
  private done = new Set<string>();

  update(list: Section[], along: number, t: number, cap: (n: number) => number): TutorView | null {
    if (!this.s) {
      const s = list.find((x) => !this.done.has(x.id) && along >= x.from && along < x.to);
      if (!s) return null;
      this.s = s;
      this.t0 = t;
      this.a0 = along;
      // entrato a metà tratto: la media parte da qui, il limite resta quello
    }
    const s = this.s;
    if (along >= s.to || along < s.from - 300) {
      this.done.add(s.id);
      this.s = null;
      return null;
    }
    const limit = cap(s.limit);
    const sec = Math.max(0.001, (t - this.t0) / 1000);
    const run = along - this.a0;
    const avg = sec < 4 ? 0 : (run / sec) * 3.6;
    const total = s.to - this.a0;
    const leftS = total / (limit / 3.6) - sec;
    return { id: s.id, limit, avg, left: s.to - along, pct: run / total, max: leftS > 0 ? ((s.to - along) / leftS) * 3.6 : null, over: Math.round(avg) > limit };
  }
}

export interface Way { name?: string; cls: import('./types.ts').RoadClass; limit: number | null; guess: boolean; oneway: boolean; pts: LL[] }
export interface Match { way: Way; heading: number; off: number }

/** Strada su cui ti trovi, senza percorso: la più vicina che va nella tua direzione. */
export function matchWay(p: LL, heading: number | null, ways: Way[], prev?: Way | null): Match | null {
  let best: (Match & { cost: number }) | null = null;
  for (const w of ways) {
    for (let i = 0; i < w.pts.length - 1; i++) {
      const a = w.pts[i], b = w.pts[i + 1];
      if (Math.min(a.lat, b.lat) - p.lat > 4e-4 || p.lat - Math.max(a.lat, b.lat) > 4e-4 || Math.min(a.lng, b.lng) - p.lng > 5e-4 || p.lng - Math.max(a.lng, b.lng) > 5e-4) continue;
      const { d } = q(p, a, b);
      if (d > 32) continue;
      let h = bearing(a, b);
      if (heading !== null) {
        const off = angle(h, heading);
        if (off > 140 && !w.oneway) h = (h + 180) % 360;
        else if (off > 45) continue;
      }
      // restare sulla stessa strada costa meno che saltare su una parallela
      const cost = d - (prev && (w === prev || (w.name && w.name === prev.name)) ? 9 : 0);
      if (!best || cost < best.cost) best = { way: w, heading: h, off: d, cost };
    }
  }
  return best;
}
function q(p: LL, a: LL, b: LL) {
  const k = Math.cos((p.lat * Math.PI) / 180) * 111320, m = 111320;
  const bx = (b.lng - a.lng) * k, by = (b.lat - a.lat) * m, px = (p.lng - a.lng) * k, py = (p.lat - a.lat) * m;
  const l = bx * bx + by * by;
  const t = l ? Math.max(0, Math.min(1, (px * bx + py * by) / l)) : 0;
  return { d: Math.hypot(px - bx * t, py - by * t) };
}

/** Avvisi davanti a te in guida libera: stessa strada, stesso senso. */
export function aheadFree(p: LL, heading: number | null, list: Alert[], here: Match | null, ways: Way[], max = 1500): RouteAlert[] {
  if (heading === null) return [];
  const out: RouteAlert[] = [];
  for (const a of list) {
    const d = dist(p, a.at);
    if (d > max || d < 8) continue;
    const off = angle(bearing(p, a.at), heading);
    if (off > (d < 150 ? 40 : d < 500 ? 28 : 20)) continue;
    if (a.heading !== undefined && angle(a.heading, heading) > 60) continue;
    if (here && ways.length) {
      const m = matchWay(a.at, a.heading ?? null, ways);
      const same = m && ((m.way.name && m.way.name === here.way.name) || (m.way.cls === 'motorway' && here.way.cls === 'motorway'));
      if (m && !same && !(d < 350 && off < 9)) continue;
    }
    out.push({ ...a, along: d });
  }
  return out.sort((x, y) => x.along - y.along);
}
