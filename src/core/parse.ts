import type { Dir, Lane, RoadClass, Route, Span, Step, StepKind } from './types.ts';
import { bearing, cumulative, decode, turn } from './geo.ts';
import { GENERAL, roughSpans } from './limits.ts';

let n = 0;
const uid = (p: string) => `${p}-${++n}-${Date.now().toString(36)}`;

/* ------------------------------ Valhalla ------------------------------ */

interface VSign { text: string }
interface VMan {
  type: number; time: number; length: number; street_names?: string[]; begin_street_names?: string[];
  begin_shape_index: number; end_shape_index: number; toll?: boolean; roundabout_exit_count?: number;
  sign?: { exit_number_elements?: VSign[]; exit_branch_elements?: VSign[]; exit_toward_elements?: VSign[]; exit_name_elements?: VSign[] };
  lanes?: { directions: number; valid?: number; active?: number }[];
}
export interface VTrip {
  legs: { shape: string; maneuvers: VMan[]; summary: { time: number; length: number } }[];
  summary: { time: number; length: number; has_toll?: boolean; has_ferry?: boolean; has_highway?: boolean };
}

const KIND: Record<number, [StepKind, Dir, 0 | 1 | 2]> = {
  1: ['depart', 'straight', 1], 2: ['depart', 'straight', 1], 3: ['depart', 'straight', 1], 4: ['arrive', 'straight', 1], 5: ['arrive', 'right', 1], 6: ['arrive', 'left', 1],
  7: ['cont', 'straight', 1], 8: ['cont', 'straight', 1], 9: ['turn', 'right', 0], 10: ['turn', 'right', 1], 11: ['turn', 'right', 2], 12: ['turn', 'uturn', 1],
  13: ['turn', 'uturn', 1], 14: ['turn', 'left', 2], 15: ['turn', 'left', 1], 16: ['turn', 'left', 0], 17: ['ramp', 'straight', 1], 18: ['ramp', 'right', 1],
  19: ['ramp', 'left', 1], 20: ['exit', 'right', 1], 21: ['exit', 'left', 1], 22: ['keep', 'straight', 1], 23: ['keep', 'right', 1], 24: ['keep', 'left', 1],
  25: ['merge', 'straight', 1], 26: ['round', 'right', 1], 28: ['ferry', 'straight', 1], 29: ['cont', 'straight', 1], 37: ['merge', 'right', 1], 38: ['merge', 'left', 1],
  39: ['lift', 'straight', 1], 40: ['stairs', 'straight', 1], 41: ['escalator', 'straight', 1],
};
const LANE: [number, string][] = [[2, 'through'], [4, 'sharp left'], [8, 'left'], [16, 'slight left'], [32, 'slight right'], [64, 'right'], [128, 'sharp right'], [256, 'uturn']];
const REF = /^(A|SS|SP|SR|RA|T|NSA|SGC|E)\s?\d+/i;

/** Prima il nome che la gente usa: sigla e nome, senza le strade europee. */
export function roadName(names?: string[]): { road: string; ref?: string } {
  const list = (names ?? []).filter((x) => !/^E ?\d/.test(x));
  const ref = list.find((x) => REF.test(x))?.replace(/\s+/g, '');
  const name = list.find((x) => !REF.test(x));
  if (ref && /^A\d/i.test(ref)) return { road: ref, ref };
  return { road: name && ref ? `${name} (${ref})` : name ?? ref ?? '', ref };
}

/** "BOLOGNA" sui cartelli va bene, letto o in una riga no. */
const calm = (s: string) => (s === s.toUpperCase() && s.length > 3 ? s.toLowerCase().replace(/(^|[\s'’.-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase()) : s);

export function parseTrip(trip: VTrip, engine: Route['engine'] = 'valhalla', stops: string[] = []): Route {
  const pts: Route['pts'] = [];
  const steps: Step[] = [];
  const raw: { m: VMan; base: number }[] = [];
  let t = 0;
  const legStart: number[] = [];
  for (const leg of trip.legs) {
    const shape = decode(leg.shape);
    const base = pts.length ? pts.length - 1 : 0;
    pts.push(...(pts.length ? shape.slice(1) : shape));
    legStart.push(raw.length);
    for (const m of leg.maneuvers) raw.push({ m, base });
  }
  const cum = cumulative(pts);
  raw.forEach(({ m, base }, k) => {
    const i = base + m.begin_shape_index;
    const at = t;
    t += m.time;
    const leg = legStart.filter((s) => s <= k).length - 1;
    if (m.type === 27) return; // uscita dalla rotonda: già detta all'ingresso
    let [kind, dir, force] = KIND[m.type] ?? (['cont', 'straight', 1] as [StepKind, Dir, 0 | 1 | 2]);
    if (kind === 'depart' && leg > 0) return;
    const next = raw[k + 1]?.m;
    const src = kind === 'round' && next?.type === 27 ? next : m;
    let { road, ref } = roadName(src.begin_street_names ?? src.street_names);
    const s = m.sign ?? (kind === 'round' ? next?.sign : undefined);
    const branch = s?.exit_branch_elements?.[0]?.text;
    const towards = (s?.exit_toward_elements ?? []).slice(0, 2).map((x) => calm(x.text));
    const names = (s?.exit_name_elements ?? []).slice(0, 1).map((x) => calm(x.text));
    // "tieni la destra verso A1" su un raccordo senza nome: il cartello dice più della mappa
    if (!road && branch) ({ road, ref } = roadName([branch]));
    const toward = towards.length ? towards.join(', ') : names[0];
    if (kind === 'arrive' && leg < trip.legs.length - 1) {
      kind = 'via';
      road = stops[leg] ?? '';
    }
    const stay = !!road && steps[steps.length - 1]?.road === road;
    if (stay && (kind === 'cont' || (kind === 'keep' && dir === 'straight' && !m.lanes))) return;
    const step: Step = { along: cum[Math.min(i, cum.length - 1)], t: at, kind, dir, force, road, ref, toward, stay: stay || undefined };
    if (kind === 'exit') step.ref = s?.exit_number_elements?.[0]?.text ?? ref;
    if (kind === 'round') {
      step.exit = m.roundabout_exit_count;
      const out = next?.type === 27 ? base + next.begin_shape_index : base + m.end_shape_index;
      if (i > 0 && out + 1 < pts.length) step.angle = Math.round(turn(bearing(pts[i - 1], pts[i]), bearing(pts[out], pts[Math.min(out + 2, pts.length - 1)])));
      step.dir = step.angle === undefined ? 'straight' : Math.abs(step.angle) > 155 ? 'uturn' : step.angle > 35 ? 'right' : step.angle < -35 ? 'left' : 'straight';
    }
    if (m.lanes?.length) step.lanes = m.lanes.map<Lane>((l) => ({ dirs: LANE.filter(([b]) => l.directions & b).map(([, d]) => d), on: !!(l.active || l.valid) }));
    steps.push(step);
  });
  const dist = cum[cum.length - 1];
  const r: Route = {
    id: uid(engine), engine, name: '', pts, cum, dist, time: trip.summary.time, delay: null, steps, spans: [], spansReal: false, alerts: [],
    toll: !!trip.summary.has_toll, ferry: !!trip.summary.has_ferry, foot: false, ztl: [],
  };
  r.spans = roughSpans(r);
  r.name = mainRoads(r);
  return r;
}

/** Le due strade su cui si fa più strada, in ordine di marcia. */
export function mainRoads(r: Pick<Route, 'steps' | 'dist'>): string {
  const len = new Map<string, number>();
  r.steps.forEach((s, i) => {
    const e = r.steps[i + 1];
    const k = s.ref && /^(A|SS|SR|SP|RA|SGC)/i.test(s.ref) ? s.ref : s.road;
    if (e && k) len.set(k, (len.get(k) ?? 0) + e.along - s.along);
  });
  const top = [...len].sort((a, b) => b[1] - a[1]).filter(([, m]) => m > r.dist * 0.1).slice(0, 2).map(([k]) => k);
  const order = [...len.keys()];
  return top.sort((a, b) => order.indexOf(a) - order.indexOf(b)).join(', poi ') || 'Strade locali';
}

/* --------------------- attributi della strada (limiti) --------------------- */

export interface VEdge {
  speed_limit?: number; road_class?: string; names?: string[]; tunnel?: boolean; surface?: string; use?: string; density?: number;
  begin_shape_index: number; end_shape_index: number;
}

export function edgeClass(e: VEdge): RoadClass {
  const c = e.road_class;
  if (c === 'motorway' || c === 'trunk') return c;
  const limit = e.speed_limit ?? 0;
  if (limit > 0 && limit <= 50) return 'urban';
  if (c === 'primary') return 'primary';
  if (c === 'residential' || c === 'service_other') return 'urban';
  return !limit && (e.density ?? 0) >= 5 ? 'urban' : 'secondary';
}

/** Tratti con limiti veri. `scale` serve quando la forma agganciata è lunga un filo diversa dal percorso. */
export function parseEdges(edges: VEdge[], cum: number[], offset = 0, scale = 1): Span[] {
  const out: Span[] = [];
  for (const e of edges) {
    const from = offset + (cum[e.begin_shape_index] ?? 0) * scale;
    const to = offset + (cum[e.end_shape_index] ?? cum[cum.length - 1]) * scale;
    if (to <= from) continue;
    const cls = edgeClass(e);
    const real = !!e.speed_limit && e.speed_limit < 200;
    const ramp = e.use === 'ramp' || e.use === 'turn_channel';
    // su una rampa senza cartello in mappa non si inventa un 130
    const limit = real ? e.speed_limit! : ramp ? null : cls === 'primary' && (e.density ?? 0) >= 5 ? 50 : GENERAL[cls];
    const span: Span = {
      from, to, limit, guess: !real, cls, name: roadName(e.names).road || undefined,
      tunnel: e.tunnel || undefined, rough: (e.surface && !/^paved(_smooth)?$/.test(e.surface)) || undefined,
    };
    const p = out[out.length - 1];
    if (p && p.limit === limit && p.guess === span.guess && p.cls === cls && p.tunnel === span.tunnel && p.rough === span.rough && (p.name === span.name || !span.name)) p.to = to;
    else out.push(span);
  }
  return out;
}

/* ------------------------------ OSRM ------------------------------ */

interface OStep {
  distance: number; duration: number; name: string; ref?: string; destinations?: string; exits?: string;
  maneuver: { type: string; modifier?: string; exit?: number };
  intersections?: { lanes?: { indications: string[]; valid: boolean }[] }[];
}
export interface ORoute { distance: number; duration: number; geometry: string; legs: { steps: OStep[] }[] }

export function parseOsrm(o: ORoute, stops: string[] = []): Route {
  const pts = decode(o.geometry);
  const cum = cumulative(pts);
  const k = cum[cum.length - 1] / Math.max(1, o.distance);
  const steps: Step[] = [];
  let along = 0, t = 0;
  o.legs.forEach((leg, li) => {
    for (const s of leg.steps) {
      const { type, modifier = 'straight', exit } = s.maneuver;
      const dir: Dir = modifier === 'uturn' ? 'uturn' : modifier.includes('left') ? 'left' : modifier.includes('right') ? 'right' : 'straight';
      const map: Record<string, StepKind> = {
        depart: 'depart', arrive: 'arrive', turn: 'turn', 'end of road': 'turn', continue: dir === 'straight' ? 'cont' : 'turn', 'new name': 'cont', notification: 'cont',
        merge: 'merge', 'on ramp': 'ramp', 'off ramp': 'exit', fork: 'keep', roundabout: 'round', rotary: 'round', 'roundabout turn': 'turn',
      };
      let kind = map[type];
      const at = along * k, st = t;
      along += s.distance;
      t += s.duration;
      if (!kind || (kind === 'depart' && li > 0)) continue;
      const { road, ref } = roadName([...(s.ref ? s.ref.split(/;\s*/) : []), s.name].filter(Boolean));
      let name = road;
      if (kind === 'arrive' && li < o.legs.length - 1) {
        kind = 'via';
        name = stops[li] ?? '';
      }
      const toward = s.destinations?.split(':').pop()?.split(',').slice(0, 2).map((x) => calm(x.trim())).join(', ');
      const lanes = s.intersections?.[0]?.lanes?.map((l) => ({ dirs: l.indications.map((d) => (d === 'straight' || d === 'none' ? 'through' : d)), on: l.valid }));
      steps.push({ along: at, t: st, kind, dir, force: modifier.startsWith('slight') ? 0 : modifier.startsWith('sharp') ? 2 : 1, road: name, ref: s.exits ?? ref, toward, exit, lanes });
    }
  });
  const dist = cum[cum.length - 1];
  const r: Route = { id: uid('osrm'), engine: 'osrm', name: '', pts, cum, dist, time: o.duration, delay: null, steps, spans: [], spansReal: false, alerts: [], toll: false, ferry: false, foot: false, ztl: [] };
  r.spans = roughSpans(r);
  r.name = mainRoads(r);
  return r;
}

/** Due percorsi quasi identici: si tiene il primo. */
export function similar(a: Route, b: Route): boolean {
  if (Math.abs(a.dist - b.dist) > Math.max(a.dist, b.dist) * 0.04) return false;
  const cells = new Set<string>();
  const key = (p: { lat: number; lng: number }, i = 0, j = 0) => `${Math.floor(p.lat / 0.002) + i}:${Math.floor(p.lng / 0.002) + j}`;
  for (const p of a.pts) for (const i of [-1, 0, 1]) for (const j of [-1, 0, 1]) cells.add(key(p, i, j));
  const out = b.pts.filter((p) => !cells.has(key(p))).length;
  return out / b.pts.length < 0.08;
}
