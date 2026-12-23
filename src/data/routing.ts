import type { LL, Route, Settings, Span } from '../core/types.ts';
import { cumulative, decode, encode, pointAt } from '../core/geo.ts';
import type { ORoute, VEdge, VTrip } from '../core/parse.ts';
import { parseEdges, parseOsrm, parseTrip, similar } from '../core/parse.ts';
import { matchWay, zonesOnRoute } from '../core/alerts.ts';
import type { Way, Zone } from '../core/alerts.ts';
import { json, NetError } from './net.ts';
import { loadZones } from './bundle.ts';
import { italyWays } from './roads.ts';
import { tomtomRoutes } from './traffic.ts';

const VALHALLA = 'https://valhalla1.openstreetmap.de';
const OSRM = ['https://routing.openstreetmap.de/routed-car', 'https://router.project-osrm.org'];
/** I server FOSSGIS chiedono al massimo una richiesta al secondo. */
const GAP = 1050;

export interface Place { title: string; sub: string; at: LL }
export interface Ask { from: LL; heading?: number | null; stops: Place[]; to: Place; foot?: boolean }

const enc = (o: unknown) => encodeURIComponent(JSON.stringify(o));

const dark = (h = new Date().getHours()) => h >= 20 || h < 6;
function costing(s: Settings, foot: boolean, extra: Record<string, unknown> = {}) {
  const c = foot ? 'pedestrian' : s.vehicle === 'truck' ? 'truck' : s.vehicle === 'moto' ? 'motorcycle' : 'auto';
  // a piedi di notte si preferiscono le strade illuminate; le scale pesano quanto dieci minuti se non le vuoi
  const o = foot ? { walking_speed: s.pace, step_penalty: s.noStairs ? 600 : 10, use_lit: dark() ? 0.8 : 0, ...(s.noStairs ? { elevator_penalty: 0 } : {}) } : { use_tolls: s.avoid.tolls ? 0 : 0.5, use_highways: s.avoid.highways ? 0 : 1, use_ferry: s.avoid.ferries ? 0 : 0.5, ...extra };
  return { costing: c, costing_options: { [c]: o } };
}

async function valhalla(a: Ask, s: Settings, signal: AbortSignal, o: { alternates?: number; extra?: Record<string, unknown>; exclude?: Zone[] } = {}): Promise<Route[]> {
  const pts = [a.from, ...a.stops.map((x) => x.at), a.to.at];
  const q = {
    locations: pts.map((p, i) => ({
      lat: +p.lat.toFixed(6), lon: +p.lng.toFixed(6), type: 'break',
      ...(i === 0 && a.heading != null ? { heading: Math.round(a.heading), heading_tolerance: 50 } : {}),
    })),
    ...costing(s, !!a.foot, o.extra),
    ...(o.exclude?.length ? { exclude_polygons: o.exclude.map((z) => z.ring.map((p) => [p.lng, p.lat])) } : {}),
    // le alternative esistono solo senza tappe
    ...(o.alternates && pts.length === 2 ? { alternates: o.alternates } : {}),
    directions_type: 'maneuvers', turn_lanes: true, units: 'kilometers',
  };
  const url = `${VALHALLA}/route?json=${enc(q)}`;
  const r = await (url.length < 7000 ? json<Reply>(url, { signal, gap: GAP, ms: 15_000 }) : json<Reply>(`${VALHALLA}/route`, { signal, gap: GAP, ms: 15_000, body: JSON.stringify(q) }));
  return [r.trip, ...(r.alternates ?? []).map((x) => x.trip)].map((t) => ({ ...parseTrip(t, 'valhalla', a.stops.map((x) => x.title)), foot: !!a.foot }));
}
interface Reply { trip: VTrip; alternates?: { trip: VTrip }[] }

async function osrm(a: Ask, signal: AbortSignal): Promise<Route[]> {
  const pts = [a.from, ...a.stops.map((x) => x.at), a.to.at].map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`).join(';');
  let err: unknown;
  for (const base of a.foot ? ['https://routing.openstreetmap.de/routed-foot'] : OSRM) {
    try {
      const r = await json<{ code: string; routes: ORoute[] }>(`${base}/route/v1/driving/${pts}?alternatives=${a.stops.length ? 'false' : '2'}&overview=full&geometries=polyline6&steps=true`, { signal, gap: GAP });
      if (r.code !== 'Ok') throw new NetError('http', r.code);
      return r.routes.map((x) => ({ ...parseOsrm(x, a.stops.map((p) => p.title)), foot: !!a.foot }));
    } catch (e) {
      err = e;
    }
  }
  throw err;
}

const tagZones = (r: Route, zones: Zone[]): Route => {
  if (r.foot) return r;
  const z = zonesOnRoute(zones, r);
  return { ...r, ztl: [...new Set(z.map((x) => x.zone.name))] };
};

/**
 * Percorsi in ordine d'arrivo: il primo si vede subito, le alternative si aggiungono mentre guardi.
 * Se nessun server risponde lancia un errore: meglio niente che una linea dritta spacciata per strada.
 */
export async function plan(a: Ask, s: Settings, signal: AbortSignal, onRoutes: (r: Route[]) => void): Promise<Route[]> {
  const zones = a.foot ? [] : await loadZones().catch(() => []);
  let list: Route[] = [];
  const add = (rs: Route[]) => {
    signal.throwIfAborted();
    for (const r of rs) if (!list.some((x) => similar(x, r))) list = [...list, tagZones(r, zones)];
    list = list.slice(0, 5);
    onRoutes(list);
  };
  let err: unknown;
  const tt = a.foot ? null : tomtomRoutes(a, s, signal).then(add, (e) => void (err ??= e));
  try {
    add(await valhalla(a, s, signal, { alternates: a.foot ? 0 : 2 }));
  } catch (e) {
    if (signal.aborted) throw e;
    err = e;
    // con la direzione di marcia imposta a volte non c'è percorso: si riprova senza
    if (a.heading != null) await valhalla({ ...a, heading: null }, s, signal).then(add, () => {});
    if (!list.length) await osrm(a, signal).then(add, (x) => void (err = x));
  }
  await tt;
  if (!list.length) throw err ?? new NetError('http', 'Nessun percorso trovato');
  if (a.foot) return list;

  // ZTL sul percorso ma non all'arrivo: si cerca una strada che ci gira attorno
  const hit = zonesOnRoute(zones, list[0]).filter((z) => !z.endsInside).map((z) => z.zone);
  if (s.avoid.ztl && hit.length) {
    const alt = await valhalla(a, s, signal, { exclude: [...new Set(hit)].slice(0, 4) }).catch(() => []);
    const good = alt.map((r) => tagZones(r, zones)).filter((r) => r.ztl.length < list[0].ztl.length);
    if (good.length) {
      list = [...good, ...list.filter((x) => !good.some((g) => similar(g, x)))].slice(0, 5);
      onRoutes(list);
    }
  }
  if (!s.avoid.tolls && list.every((r) => r.toll)) await valhalla(a, s, signal, { extra: { use_tolls: 0 } }).then(add, () => {});
  if (list.length < 3 && !a.stops.length) await valhalla(a, s, signal, { extra: { shortest: true } }).then((rs) => add(rs.filter((r) => r.time < list[0].time * 1.5)), () => {});
  return list;
}

/** Ricalcolo in marcia: un solo percorso, il più in fretta possibile. */
export async function replan(a: Ask, s: Settings, signal: AbortSignal): Promise<Route> {
  const zones = await loadZones().catch(() => []);
  const r = await valhalla(a, s, signal).catch(() => valhalla({ ...a, heading: null }, s, signal)).catch(() => osrm(a, signal));
  return tagZones(r[0], zones);
}

let small = false;

/** Se Valhalla non risponde i limiti si leggono dai dati dentro l'app, un punto ogni 30 metri. */
export async function italySpans(r: Pick<Route, 'pts' | 'cum'>, from: number, to: number): Promise<Span[] | null> {
  const out: Span[] = [];
  let hit = 0, n = 0, prev: Way | null = null;
  for (let m = from; m < to; m += 30, n++) {
    const p = pointAt(r.pts, r.cum, m), ways = await italyWays(p.at);
    if (!ways) return null;
    const w: Way | null = matchWay(p.at, p.heading, ways, prev)?.way ?? null;
    if (w) hit++;
    const x: Way | null = w ?? prev;
    prev = x;
    if (!x) continue;
    const last = out[out.length - 1];
    if (last && last.limit === x.limit && last.cls === x.cls && last.name === x.name) last.to = m + 30;
    else out.push({ from: last ? last.to : from, to: m + 30, limit: x.limit, guess: x.guess, cls: x.cls, name: x.name });
  }
  if (!out.length || hit < n * 0.8) return null;
  out[out.length - 1].to = to;
  return out;
}

/** Limiti e tipo di strada veri per tutto il percorso, a pezzi. */
export async function loadSpans(r: Route, s: Settings, signal: AbortSignal): Promise<Span[]> {
  const out: Span[] = [];
  for (let from = 0, to = 0; from < r.dist - 1; from = to) {
    to = Math.min(r.dist, from + (small ? 18_000 : 90_000));
    const pts = [pointAt(r.pts, r.cum, from).at, ...r.pts.filter((_, i) => r.cum[i] > from + 1 && r.cum[i] < to - 1), pointAt(r.pts, r.cum, to).at];
    const q = {
      encoded_polyline: encode(pts), costing: s.vehicle === 'truck' ? 'truck' : 'auto', shape_match: 'walk_or_snap',
      filters: {
        attributes: ['edge.speed_limit', 'edge.road_class', 'edge.names', 'edge.begin_shape_index', 'edge.end_shape_index', 'edge.tunnel', 'edge.surface', 'edge.use', 'edge.density', 'shape'],
        action: 'include',
      },
    };
    try {
      const v = await json<{ edges: VEdge[]; shape: string }>(`${VALHALLA}/trace_attributes${small ? `?json=${enc(q)}` : ''}`, { body: small ? undefined : JSON.stringify(q), signal, gap: GAP, ms: 20_000 });
      const cum = cumulative(decode(v.shape));
      const len = cum[cum.length - 1];
      // aggancio riuscito solo se la lunghezza torna
      if (Math.abs(len - (to - from)) > (to - from) * 0.05 + 60) throw new Error('aggancio impreciso');
      out.push(...parseEdges(v.edges, cum, from, (to - from) / len));
    } catch (e) {
      if (signal.aborted) throw e;
      if (!small && e instanceof NetError && e.kind === 'offline' && navigator.onLine) {
        // qualche rete blocca le richieste grandi: si passa a pezzi piccoli, che stanno in un indirizzo
        small = true;
        to = from;
        continue;
      }
      const mine = await italySpans(r, from, to);
      if (mine) {
        out.push(...mine);
        continue;
      }
      out.push(...r.spans.filter((x) => x.to > from && x.from < to).map((x) => ({ ...x, from: Math.max(x.from, from), to: Math.min(x.to, to) })));
    }
  }
  if (out.length) out[out.length - 1].to = r.dist + 1;
  return out;
}

/** Metri di salita totali. */
export async function loadClimb(r: Route, signal: AbortSignal): Promise<number> {
  const n = Math.min(150, Math.max(10, Math.round(r.dist / 400)));
  const pts = Array.from({ length: n }, (_, i) => pointAt(r.pts, r.cum, (r.dist * i) / (n - 1)).at);
  const v = await json<{ height: (number | null)[] }>(`${VALHALLA}/height?json=${enc({ encoded_polyline: encode(pts), shape_format: 'polyline6' })}`, { signal, gap: GAP });
  let up = 0, low = v.height[0] ?? 0;
  for (const h of v.height) {
    if (h === null) continue;
    if (h > low + 4) {
      up += h - low;
      low = h;
    } else if (h < low) low = h;
  }
  return Math.round(up);
}

