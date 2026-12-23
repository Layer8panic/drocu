import type { Route } from './types.ts';
import { bearing, pointAt, turn } from './geo.ts';
import { sayDist } from './format.ts';
import { spanAt } from './limits.ts';

export interface Curve {
  id: string;
  from: number;
  to: number;
  dir: 'left' | 'right';
  /** 1 tornante, 6 appena accennata */
  grade: 1 | 2 | 3 | 4 | 5 | 6;
  long: boolean;
  tightens: boolean;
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
    // i bordi sono sporcati dalla media: si confrontano inizio e fine del tratto centrale
    const mid = radii.slice(2, -2), third = Math.max(1, Math.floor(mid.length / 3));
    const avg = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
    const a = avg(mid.slice(0, third)), b = avg(mid.slice(-third));
    out.push({
      id: `c${from}`, from, to, dir: sign > 0 ? 'right' : 'left',
      grade: min < 22 ? 1 : min < 40 ? 2 : min < 65 ? 3 : min < 100 ? 4 : min < 160 ? 5 : 6,
      long: to - from > 120 || sum > 120, tightens: mid.length >= 4 && b < a * 0.65,
      kmh: Math.max(20, Math.floor((Math.sqrt(2.6 * min) * 3.6) / 10) * 10), twisty: false,
    });
  }
  for (const c of out) c.twisty = out.filter((x) => Math.abs(x.from - c.from) < 500).length >= 4;
  return out;
}

/**
 * Parole per chi guida tutti i giorni, sempre nello stesso ordine:
 * che curva è, da che parte, com'è fatta, a quanto scendere.
 */
export const curveName = (c: Curve) =>
  `${c.grade === 1 ? 'tornante' : c.grade <= 3 ? 'curva stretta' : c.grade === 4 ? 'curva' : 'curva ampia'} a ${c.dir === 'right' ? 'destra' : 'sinistra'}`;
export const curveShape = (c: Curve) => (c.grade === 1 ? '' : [c.long && 'lunga', c.tightens && 'poi si stringe'].filter(Boolean).join(', '));

/** Metri di anticipo: il tempo di sentire la frase più una frenata dolce. */
export const noticeAt = (c: Curve, v: number) => Math.min(500, Math.max(110, v * 5 + Math.max(0, v * v - (c.kmh / 3.6) ** 2) / 4));

/** Se per farla comoda bisogna rallentare. */
export const mustSlow = (c: Curve, kmh: number) => kmh > c.kmh + 8;

/** La curva `i` a voce; se la successiva è attaccata le dice insieme. */
export function curveNote(list: Curve[], i: number, d: number, kmh: number): { text: string; ids: string[] } {
  const a = list[i], b = list[i + 1];
  const two = b && b.grade <= 4 && b.from - a.to < 40 ? b : null;
  const slow = two && two.kmh < a.kmh ? two : a;
  const full = (c: Curve) => [curveName(c), curveShape(c)].filter(Boolean).join(', ');
  let text = (d >= 120 ? `tra ${sayDist(d)} ` : '') + full(a) + (two ? `, subito dopo ${full(two)}` : '');
  if (mustSlow(slow, kmh)) text += `, scendi a ${slow.kmh}`;
  return { text: text[0].toUpperCase() + text.slice(1), ids: two ? [a.id, two.id] : [a.id] };
}
