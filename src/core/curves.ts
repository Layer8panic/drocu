import type { Route } from './types.ts';
import { bearing, pointAt, turn } from './geo.ts';
import { spanAt } from './limits.ts';

export interface Curve {
  id: string;
  from: number;
  to: number;
  dir: 'left' | 'right';
  /** scala rally: 1 tornante, 6 appena accennata */
  grade: 1 | 2 | 3 | 4 | 5 | 6;
  long: boolean;
  tightens: boolean;
  opens: boolean;
  /** velocità a cui si fa comoda (2,6 m/s² laterali) */
  kmh: number;
  /** fa parte di un tratto tortuoso */
  twisty: boolean;
}

const STEP = 10;

export function findCurves(r: Route): Curve[] {
  if (r.foot || r.dist < 400) return [];
  const h: number[] = [];
  let prev = r.pts[0];
  for (let m = STEP; m <= r.dist; m += STEP) {
    const p = pointAt(r.pts, r.cum, m).at;
    h.push(bearing(prev, p));
    prev = p;
  }
  // gradi al metro, mediati su 40 m
  const rate = h.map((_, i) => {
    const a = Math.max(0, i - 2), b = Math.min(h.length - 1, i + 2);
    return turn(h[a], h[b]) / ((b - a) * STEP || 1);
  });
  const junctions = r.steps.filter((s) => s.kind !== 'cont' && s.kind !== 'depart').map((s) => s.along);
  const out: Curve[] = [];
  for (let i = 0; i < rate.length; ) {
    if (Math.abs(rate[i]) < 0.35) {
      i++;
      continue;
    }
    const sign = Math.sign(rate[i]);
    const start = i;
    let sum = 0;
    const radii: number[] = [];
    while (i < rate.length && Math.sign(rate[i]) === sign && Math.abs(rate[i]) >= 0.25) {
      sum += Math.abs(rate[i]) * STEP;
      radii.push(180 / (Math.PI * Math.abs(rate[i])));
      i++;
    }
    const from = start * STEP, to = i * STEP;
    if (sum < 25 || junctions.some((m) => m > from - 60 && m < to + 60)) continue;
    const span = spanAt(r.spans, from);
    if (!span || span.cls === 'urban') continue;
    const min = Math.min(...radii);
    const third = Math.max(1, Math.floor(radii.length / 3));
    const avg = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
    const a = avg(radii.slice(0, third)), b = avg(radii.slice(-third));
    out.push({
      id: `c${from}`, from, to, dir: sign > 0 ? 'right' : 'left',
      grade: min < 22 ? 1 : min < 40 ? 2 : min < 65 ? 3 : min < 100 ? 4 : min < 160 ? 5 : 6,
      long: to - from > 120 || sum > 120, tightens: b < a * 0.65, opens: b > a * 1.5,
      kmh: Math.max(20, Math.floor((Math.sqrt(2.6 * min) * 3.6) / 10) * 10), twisty: false,
    });
  }
  for (const c of out) c.twisty = out.filter((x) => Math.abs(x.from - c.from) < 500).length >= 4;
  return out;
}

const say = (c: Curve) => `${c.dir === 'right' ? 'destra' : 'sinistra'} ${c.grade}${c.long ? ' lunga' : ''}${c.tightens ? ' stringe' : c.opens ? ' si apre' : ''}`;

/** Nota da copilota, con le curve attaccate lette insieme. */
export function paceNote(list: Curve[], i: number): { text: string; ids: string[] } {
  const parts = [say(list[i])], ids = [list[i].id];
  while (parts.length < 3 && list[i + 1] && list[i + 1].from - list[i].to < 40) {
    i++;
    parts.push(say(list[i]));
    ids.push(list[i].id);
  }
  return { text: parts.join(', e '), ids };
}
