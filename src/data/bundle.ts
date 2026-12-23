/** Dati preparati ogni notte da scripts/build-data.mjs e pubblicati insieme all'app. */
import type { Alert, LL, Route, Settings } from '../core/types.ts';
import { boxOf, dist, Grid, inside, pointAt, snap } from '../core/geo.ts';
import { spanAt } from '../core/limits.ts';
import type { Zone } from '../core/alerts.ts';

const file = async <T>(name: string): Promise<T> => {
  const r = await fetch(`./data/${name}`);
  if (!r.ok) throw new Error(`${name}: ${r.status}`);
  return r.json() as Promise<T>;
};
const forget: (() => void)[] = [];
/** Butta via ciò che è in memoria: alla prossima richiesta si rilegge dalla rete. */
export const reloadData = () => forget.forEach((f) => f());
function once<T>(f: () => Promise<T>): () => Promise<T> {
  let p: Promise<T> | null = null;
  forget.push(() => (p = null));
  return () => (p ??= f().catch((e) => {
    p = null; // al prossimo giro si riprova
    throw e;
  }));
}
const ll = (a: number, b: number): LL => ({ lat: a / 1e5, lng: b / 1e5 });
const CATS = ['fixed_camera', 'tutor_start', 'tutor_end', 'red_light_camera'] as const;

export const loadCameras = once(async () => {
  const f = await file<{ at: string; c: number[][] }>('cameras.json');
  const grid = new Grid<Alert>(0.02);
  const t = Date.parse(f.at);
  for (const [c, la, ln, h, lim, sec] of f.c) {
    const at = ll(la, ln);
    grid.add(at, { id: `o${c}${la}${ln}${h}`, cat: CATS[c], at, heading: h >= 0 ? h : undefined, limit: lim || undefined, sources: ['osm'], updated: t, section: sec ? `t${sec}` : undefined });
  }
  return { at: f.at, n: f.c.length, grid };
});

export const loadZones = once(async () =>
  (await file<{ z: [string, string, number[]][] }>('ztl.json')).z.map<Zone>(([name, hours, r]) => ({
    name: /ztl|limitat/i.test(name) ? name : `ZTL ${name}`, hours, ring: Array.from({ length: r.length / 2 }, (_, i) => ll(r[i * 2], r[i * 2 + 1])),
  })),
);

export interface Poi { id: string; kind: 'fuel' | 'ev' | 'area'; at: LL; title: string; sub: string; /** euro/litro o kW */ value: number; motorway?: boolean; along: number; off: number }

const areaGrid = once(async () => {
  const g = new Grid<Poi>(0.02);
  for (const [la, ln, s, name] of (await file<{ a: [number, number, number, string][] }>('areas.json')).a) {
    const at = ll(la, ln);
    g.add(at, { id: `a${la}${ln}`, kind: 'area', at, title: `${s ? 'Area di servizio' : 'Area di sosta'}${name ? ` ${name}` : ''}`, sub: '', value: s, along: 0, off: 0 });
  }
  return g;
});
const evGrid = once(async () => {
  const g = new Grid<Poi>(0.02);
  for (const [la, ln, kw, name] of (await file<{ a: [number, number, number, string][] }>('ev.json')).a) {
    const at = ll(la, ln);
    g.add(at, { id: `e${la}${ln}`, kind: 'ev', at, title: name || 'Colonnina', sub: kw ? `${kw} kW` : 'potenza non indicata', value: kw, along: 0, off: 0 });
  }
  return g;
});

type FuelRow = [number, number, string, string, number, number, number, number, number];
const cells = new Map<string, Promise<FuelRow[]>>();
forget.push(() => cells.clear());
export const fuelMeta = once(() => file<{ at: string; cells: string[] }>('fuel.json'));
const COL = { benzina: 5, gasolio: 6, gpl: 7, metano: 8 } as const;

async function fuelIn(keys: string[], fuel: Settings['fuel']): Promise<Poi[]> {
  const have = new Set((await fuelMeta()).cells);
  const rows = await Promise.all([...new Set(keys)].filter((k) => have.has(k)).map((k) => {
    if (!cells.has(k)) cells.set(k, file<FuelRow[]>(`fuel/${k}.json`).catch((e) => {
      cells.delete(k);
      throw e; // meglio dire "non ho i prezzi" che "qui non c'è niente"
    }));
    return cells.get(k)!;
  }));
  return rows.flat().filter((r) => r[COL[fuel]]).map((r) => ({
    id: `f${r[0]}${r[1]}`, kind: 'fuel' as const, at: ll(r[0], r[1]), title: r[2] === 'Pompe Bianche' ? 'Pompa bianca' : r[2] || 'Distributore', sub: r[3], value: r[COL[fuel]] / 1000, motorway: !!r[4], along: 0, off: 0,
  }));
}
const cellOf = (p: LL) => `${Math.floor(p.lat)}_${Math.floor(p.lng)}`;

/** Distributori, colonnine o aree di sosta vicino al percorso, in ordine di marcia. */
export async function poisOnRoute(kind: Poi['kind'], r: Route, s: Settings): Promise<Poi[]> {
  let list: Iterable<Poi>;
  if (kind === 'fuel') {
    const g = new Grid<Poi>(0.02);
    for (const p of await fuelIn(r.pts.map(cellOf), s.fuel)) g.add(p.at, p);
    list = g.along(r.pts, r.cum);
  } else list = (await (kind === 'ev' ? evGrid() : areaGrid())).along(r.pts, r.cum);
  const max = kind === 'area' ? 250 : 900;
  const out: Poi[] = [];
  for (const p of list) {
    const x = snap(p.at, r.pts, r.cum);
    if (!x || x.off > (p.motorway ? 200 : max)) continue;
    // dall'autostrada non si raggiunge il distributore del paese accanto, e viceversa
    if (kind === 'fuel' && r.engine !== 'demo') {
      const on = spanAt(r.spans, x.along)?.cls === 'motorway';
      if (on !== !!p.motorway) continue;
    }
    out.push({ ...p, along: x.along, off: x.off });
  }
  return out.sort((a, b) => a.along - b.along);
}

/** Lo stesso, attorno a un punto. */
export async function poisNear(kind: 'fuel' | 'ev', p: LL, s: Settings, km = 8): Promise<Poi[]> {
  const b = boxOf([p], km * 1000);
  const list = kind === 'fuel' ? await fuelIn([cellOf(p), ...[[b.s, b.w], [b.s, b.e], [b.n, b.w], [b.n, b.e]].map(([lat, lng]) => cellOf({ lat, lng }))], s.fuel) : (await evGrid()).near(p, Math.ceil(km / 1.5));
  return list.map((x) => ({ ...x, off: dist(p, x.at) })).filter((x) => x.off < km * 1000);
}

/** Prezzo di riferimento per i conti: la mediana dei distributori in zona. */
export async function typicalPrice(p: LL, s: Settings): Promise<number | null> {
  try {
    const v = (await poisNear('fuel', p, s, 15)).map((x) => x.value).sort((a, b) => a - b);
    return v.length ? v[v.length >> 1] : null;
  } catch {
    return null;
  }
}

export interface Warning { level: 1 | 2 | 3; risk: string; zone: string }
type WarnFile = { at: string; days: Record<string, [Warning['level'], string, string, number[]][]> };
const loadWarnings = once(() => file<WarnFile>('allerte.json'));
/** Zone in allerta in un giorno, per la mappa. */
export const warnings = async (day: string) => (await loadWarnings()).days[day]?.map(([level, risk, zone, n]) => ({ level, risk, zone, ring: Array.from({ length: n.length / 2 }, (_, i) => ll(n[i * 2], n[i * 2 + 1])) })) ?? null;
/** L'allerta più alta della Protezione Civile per oggi lungo il percorso. Se il bollettino non copre oggi, niente. */
export async function warningOn(r: Route, day = new Date().toLocaleDateString('sv')): Promise<Warning | null> {
  const list = (await loadWarnings()).days[day] ?? [];
  const pts = Array.from({ length: Math.ceil(r.dist / 2000) + 1 }, (_, i) => pointAt(r.pts, r.cum, Math.min(r.dist, i * 2000)).at);
  const hit = list.filter(([, , , n]) => {
    const ring = Array.from({ length: n.length / 2 }, (_, i) => ll(n[i * 2], n[i * 2 + 1]));
    return pts.some((p) => inside(p, ring));
  }).sort((a, b) => b[0] - a[0])[0];
  return hit ? { level: hit[0], risk: hit[1], zone: hit[2] } : null;
}
