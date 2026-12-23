/** Limiti attorno a te in guida libera: tessere da ~2 km di OpenStreetMap, tenute sul telefono per 30 giorni. */
import type { LL } from '../core/types.ts';
import type { Way } from '../core/alerts.ts';
import { decode, move } from '../core/geo.ts';
import { edgeClass, roadName } from '../core/parse.ts';
import { GENERAL, parseMaxspeed } from '../core/limits.ts';
import * as I from './italia.ts';
import { json, load, store } from './net.ts';

const SERVERS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
const LA = 0.02, LO = 0.028;
const DAYS = 864e5;

interface Osm { elements: { type: string; tags?: Record<string, string>; geometry?: { lat: number; lon: number }[] }[] }
type Packed = [name: string, cls: Way['cls'], limit: number | null, guess: 0 | 1, oneway: 0 | 1, pts: number[]];

/** Riquadri dell'Italia inclusa nell'app, divisi in caselle da ~1 km per non scorrere una città intera a ogni secondo. */
const CELL = 0.01;
const italy = new Map<string, Promise<Map<string, Way[]> | null>>();
const ready = new Map<string, Map<string, Way[]>>();
const cell = (la: number, ln: number) => `${Math.floor(la / CELL)}:${Math.floor(ln / CELL)}`;
function loadItaly(p: LL) {
  const i = Math.floor(p.lat / I.LA), j = Math.floor(p.lng / I.LO), k = `${i}_${j}`;
  if (!italy.has(k)) {
    const t = I.roadTile(i, j).then((list) => {
      if (!list) return null;
      const g = new Map<string, Way[]>();
      const ways = unpack(pack({ elements: list.map((w) => ({ type: 'way', tags: w.tags, geometry: w.pts.map((q) => ({ lat: q.lat, lon: q.lng })) })) }));
      for (const w of ways) {
        const seen = new Set<string>();
        for (let n = 1; n < w.pts.length; n++) {
          const a = w.pts[n - 1], b = w.pts[n], steps = Math.ceil(Math.max(Math.abs(a.lat - b.lat), Math.abs(a.lng - b.lng)) / (CELL / 2)) || 1;
          for (let s = 0; s <= steps; s++) seen.add(cell(a.lat + ((b.lat - a.lat) * s) / steps, a.lng + ((b.lng - a.lng) * s) / steps));
        }
        for (const c of seen) g.set(c, [...(g.get(c) ?? []), w]);
      }
      ready.set(k, g);
      return g;
    });
    t.catch(() => italy.delete(k));
    italy.set(k, t);
    if (italy.size > 9) {
      const old = italy.keys().next().value!;
      italy.delete(old);
      ready.delete(old);
    }
  }
  return italy.get(k)!;
}
function cellsNear(g: Map<string, Way[]>, p: LL): Way[] {
  const out = new Set<Way>();
  for (const a of [-0.004, 0.004]) for (const b of [-0.005, 0.005]) for (const w of g.get(cell(p.lat + a, p.lng + b)) ?? []) out.add(w);
  return [...out];
}
/** Strade vicine a un punto, dai dati dell'app. null se lì non ci sono dati. */
export async function italyWays(p: LL): Promise<Way[] | null> {
  const g = await loadItaly(p).catch(() => null);
  return g && cellsNear(g, p);
}

const mem = new Map<string, Way[]>();
const busy = new Set<string>();
let first = 0;
let pauseUntil = 0;

function pack(d: Osm): Packed[] {
  return d.elements.flatMap<Packed>((e) => {
    if (!e.geometry || !e.tags) return [];
    const hw = e.tags.highway;
    const base = hw.replace('_link', '');
    const real = parseMaxspeed(e.tags.maxspeed);
    const cls = edgeClass({ speed_limit: real ?? 0, road_class: base === 'living_street' ? 'residential' : base, begin_shape_index: 0, end_shape_index: 0 });
    const limit = real ?? (base === 'living_street' ? 10 : hw.endsWith('_link') ? null : e.tags.lit === 'yes' || e.tags.sidewalk ? Math.min(50, GENERAL[cls]) : GENERAL[cls]);
    const { road } = roadName([...(e.tags.ref ?? '').split(';'), e.tags.name].map((x) => x?.trim()).filter((x): x is string => !!x));
    const one = e.tags.oneway === 'yes' || base === 'motorway' || e.tags.junction === 'roundabout';
    return [[road, cls, limit, real ? 0 : 1, one ? 1 : 0, e.geometry.flatMap((p) => [Math.round(p.lat * 1e5), Math.round(p.lon * 1e5)])]];
  });
}
const unpack = (p: Packed[]): Way[] =>
  p.map(([name, cls, limit, guess, one, g]) => ({ name: name || undefined, cls, limit, guess: !!guess, oneway: !!one, pts: Array.from({ length: g.length / 2 }, (_, i) => ({ lat: g[i * 2] / 1e5, lng: g[i * 2 + 1] / 1e5 })) }));

const key = (p: LL) => `${Math.floor(p.lat / LA)}:${Math.floor(p.lng / LO)}`;

async function fetchTile(k: string): Promise<void> {
  if (mem.has(k) || busy.has(k)) return;
  busy.add(k);
  try {
    const old = await load<Packed[]>(`r${k}`, 30 * DAYS);
    if (old) return void mem.set(k, unpack(old));
    if (Date.now() < pauseUntil) return;
    const [i, j] = k.split(':').map(Number);
    const box = [i * LA, j * LO, (i + 1) * LA, (j + 1) * LO].map((x) => x.toFixed(4)).join(',');
    const q = `[out:json][timeout:15];way["highway"~"^((motorway|trunk|primary|secondary|tertiary)(_link)?|unclassified|residential|living_street)$"](${box});out tags geom qt;`;
    for (let n = 0; n < SERVERS.length; n++) {
      const at = (first + n) % SERVERS.length;
      try {
        const p = pack(await json<Osm>(SERVERS[at], { body: `data=${encodeURIComponent(q)}`, type: 'application/x-www-form-urlencoded', ms: 9000, gap: 1500 }));
        first = at; // il server che risponde resta il primo
        mem.set(k, unpack(p));
        void store(`r${k}`, p);
        return;
      } catch {
        /* prossimo server */
      }
    }
    pauseUntil = Date.now() + 20_000;
  } finally {
    busy.delete(k);
    if (mem.size > 40) mem.delete(mem.keys().next().value!);
  }
}

/** Strade già pronte attorno a p; quelle che mancano (qui e davanti) si scaricano intanto. */
export function waysAround(p: LL, heading: number | null, speed: number): Way[] {
  const next = heading !== null ? move(p, Math.max(900, speed * 60), heading) : null;
  const id = `${Math.floor(p.lat / I.LA)}_${Math.floor(p.lng / I.LO)}`;
  const here = loadItaly(p);
  if (next) void loadItaly(next).catch(() => {});
  const g = ready.get(id);
  if (g) {
    const out = new Set(cellsNear(g, p));
    if (heading !== null) for (let d = 700; d <= Math.max(900, speed * 60); d += 700) {
      const q = move(p, d, heading), h = ready.get(`${Math.floor(q.lat / I.LA)}_${Math.floor(q.lng / I.LO)}`);
      if (h) for (const w of cellsNear(h, q)) out.add(w);
    }
    return [...out];
  }
  // solo dove l'app non ha dati (estero, o prima che siano pubblicati) si chiede a Overpass
  void here.then((x) => x ?? tiles(p, next), () => tiles(p, next));
  return [p, next].flatMap((q) => (q ? mem.get(key(q)) ?? [] : []));
}
function tiles(p: LL, next: LL | null) {
  const want = [key(p)];
  if (next) want.push(key(next));
  for (const k of want) void fetchTile(k);
}

interface Locate { edges?: { edge_info?: { names?: string[]; shape?: string; speed_limit?: number }; edge?: { classification?: { classification?: string }; access?: unknown } }[] | null }
let lastLocate = 0;
let located: Way[] = [];

/** Riserva quando Overpass non risponde: chiede a Valhalla la strada sotto le ruote. */
export function wayHere(p: LL, heading: number | null): Way[] {
  if (Date.now() - lastLocate > 8000) {
    lastLocate = Date.now();
    const q = { locations: [{ lat: p.lat, lon: p.lng, ...(heading !== null ? { heading: Math.round(heading), heading_tolerance: 45 } : {}) }], costing: 'auto', verbose: true };
    json<Locate[]>(`https://valhalla1.openstreetmap.de/locate?json=${encodeURIComponent(JSON.stringify(q))}`, { gap: 1050, ms: 6000 })
      .then((r) => {
        located = (r[0]?.edges ?? []).flatMap<Way>((e) => {
          if (!e.edge_info?.shape) return [];
          const lim = e.edge_info.speed_limit;
          const cls = edgeClass({ speed_limit: lim, road_class: e.edge?.classification?.classification, begin_shape_index: 0, end_shape_index: 0 });
          return [{ name: roadName(e.edge_info.names).road || undefined, cls, limit: lim && lim < 200 ? lim : GENERAL[cls], guess: !lim, oneway: false, pts: decode(e.edge_info.shape) }];
        });
      })
      .catch(() => {});
  }
  return located;
}
