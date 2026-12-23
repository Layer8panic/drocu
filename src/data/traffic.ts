/** Traffico vero: solo con una chiave gratuita di TomTom o HERE. */
import type { Alert, Cat, LL, Route, Settings, Step } from '../core/types.ts';
import { bearing, boxOf, cumulative, pointAt } from '../core/geo.ts';
import type { Box } from '../core/geo.ts';
import { roughSpans } from '../core/limits.ts';
import { mainRoads } from '../core/parse.ts';
import { json } from './net.ts';
import type { Ask } from './routing.ts';

const env = (import.meta as { env?: Record<string, string | undefined> }).env ?? {};
export const tomtomKey = (s: Settings) => s.keys.tomtom.trim() || env.VITE_TOMTOM_KEY || '';
export const hereKey = (s: Settings) => s.keys.here.trim() || env.VITE_HERE_KEY || '';

interface TRoute {
  summary: { travelTimeInSeconds: number; trafficDelayInSeconds: number };
  legs: { points: { latitude: number; longitude: number }[] }[];
  guidance?: { instructions: { routeOffsetInMeters: number; travelTimeInSeconds: number; maneuver: string; street?: string; roadNumbers?: string[]; signpostText?: string; roundaboutExitNumber?: number }[] };
  sections?: { sectionType: string }[];
}

function maneuver(m: string): Pick<Step, 'kind' | 'dir' | 'force'> {
  const dir = m.includes('LEFT') ? 'left' : m.includes('RIGHT') ? 'right' : m.includes('UTURN') || m.includes('U_TURN') ? 'uturn' : 'straight';
  const force = m.startsWith('BEAR') ? 0 : m.startsWith('SHARP') ? 2 : 1;
  const kind = m.startsWith('ARRIVE') ? 'arrive' : m === 'DEPART' ? 'depart' : m.startsWith('WAYPOINT') ? 'via' : m.startsWith('ROUNDABOUT') ? 'round' : m.startsWith('KEEP') ? 'keep'
    : /EXIT/.test(m) ? 'exit' : /^(ENTER|ENTRANCE)/.test(m) ? 'ramp' : m.includes('FERRY') ? 'ferry' : dir === 'straight' ? 'cont' : 'turn';
  return { kind, dir, force };
}

export async function tomtomRoutes(a: Ask, s: Settings, signal: AbortSignal): Promise<Route[]> {
  const key = tomtomKey(s);
  if (!key) return [];
  const pts = [a.from, ...a.stops.map((x) => x.at), a.to.at].map((p) => `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`).join(':');
  const avoid = [s.avoid.tolls && 'tollRoads', s.avoid.highways && 'motorways', s.avoid.ferries && 'ferries'].filter(Boolean).map((x) => `&avoid=${x}`).join('');
  const mode = s.vehicle === 'truck' ? 'truck' : s.vehicle === 'moto' ? 'motorcycle' : 'car';
  const r = await json<{ routes: TRoute[] }>(
    `https://api.tomtom.com/routing/1/calculateRoute/${pts}/json?key=${encodeURIComponent(key)}&traffic=true&maxAlternatives=${a.stops.length ? 0 : 1}&instructionsType=coded&language=it-IT&sectionType=tollRoad&travelMode=${mode}${avoid}${a.heading != null ? `&vehicleHeading=${Math.round(a.heading)}` : ''}`,
    { signal },
  );
  return r.routes.map((x, i) => {
    const line = x.legs.flatMap((l) => l.points.map<LL>((p) => ({ lat: p.latitude, lng: p.longitude }))).filter((p, j, all) => !j || p.lat !== all[j - 1].lat || p.lng !== all[j - 1].lng);
    const cum = cumulative(line);
    const total = x.summary.travelTimeInSeconds, delay = x.summary.trafficDelayInSeconds;
    const k = (total - delay) / Math.max(1, total);
    const steps = (x.guidance?.instructions ?? []).map<Step>((m) => ({
      along: Math.min(m.routeOffsetInMeters, cum[cum.length - 1]), t: m.travelTimeInSeconds * k, ...maneuver(m.maneuver),
      road: m.street ?? m.roadNumbers?.[0] ?? '', ref: m.roadNumbers?.[0], toward: m.signpostText, exit: m.roundaboutExitNumber,
    }));
    const out: Route = {
      id: `tomtom-${Date.now().toString(36)}-${i}`, engine: 'tomtom', name: '', pts: line, cum, dist: cum[cum.length - 1], time: total - delay, delay, steps, spans: [], spansReal: false, alerts: [],
      toll: !!x.sections?.some((z) => z.sectionType === 'TOLL_ROAD'), ferry: false, foot: false, ztl: [],
    };
    out.spans = roughSpans(out);
    out.name = mainRoads(out);
    return out;
  });
}

/** Riquadri da ~35 km lungo il percorso: le API limitano l'area per richiesta. */
export function boxes(r: Pick<Route, 'pts' | 'cum' | 'dist'>, from: number, max = 6): Box[] {
  const out: Box[] = [];
  for (let a = from; a < r.dist && out.length < max; a += 35_000) {
    const pts: LL[] = [];
    for (let m = a; m <= Math.min(r.dist, a + 35_000); m += 1000) pts.push(pointAt(r.pts, r.cum, m).at);
    pts.push(pointAt(r.pts, r.cum, Math.min(r.dist, a + 35_000)).at);
    out.push(boxOf(pts, 600));
  }
  return out;
}
const bb = (b: Box) => [b.w, b.s, b.e, b.n].map((x) => x.toFixed(5)).join(',');

interface TInc { geometry: { type: string; coordinates: number[] | number[][] }; properties: { id: string; iconCategory: number; events?: { description: string }[]; endTime?: string | null } }
const TT: Record<number, Cat | undefined> = { 1: 'accident', 2: 'hazard', 3: 'hazard', 4: 'hazard', 5: 'hazard', 6: 'congestion', 7: 'roadwork', 8: 'roadwork', 9: 'roadwork', 10: 'hazard', 11: 'hazard', 14: 'hazard' };
interface HInc { location: { shape?: { links: { points: LL[] }[] } }; incidentDetails: { id: string; type: string; description?: { value: string }; endTime?: string } }
const HT: Record<string, Cat> = { accident: 'accident', construction: 'roadwork', laneRestriction: 'roadwork', roadClosure: 'roadwork', congestion: 'congestion' };

/** Incidenti, lavori e code da qui in avanti. */
export async function incidents(r: Pick<Route, 'pts' | 'cum' | 'dist'>, from: number, s: Settings, signal?: AbortSignal, max = 6): Promise<Alert[]> {
  const tk = tomtomKey(s), hk = hereKey(s);
  if (!tk && !hk) return [];
  const now = Date.now();
  const fields = encodeURIComponent('{incidents{geometry{type,coordinates},properties{id,iconCategory,events{description},endTime}}}');
  const jobs = boxes(r, from, max).flatMap<Promise<Alert[]>>((b) => [
    ...(tk ? [json<{ incidents?: TInc[] }>(`https://api.tomtom.com/traffic/services/5/incidentDetails?key=${encodeURIComponent(tk)}&bbox=${bb(b)}&fields=${fields}&language=it-IT&timeValidityFilter=present`, { signal }).then((d) =>
      (d.incidents ?? []).flatMap<Alert>((x) => {
        const cat = TT[x.properties.iconCategory];
        const c = (x.geometry.type === 'Point' ? [x.geometry.coordinates] : x.geometry.coordinates) as number[][];
        if (!cat || !c[0]) return [];
        const p = c.slice(0, 2).map(([lng, lat]) => ({ lat, lng }));
        return [{ id: `tt${x.properties.id}`, cat, at: p[0], heading: p[1] ? bearing(p[0], p[1]) : undefined, sources: ['tomtom'], updated: now, expires: x.properties.endTime ? Date.parse(x.properties.endTime) : now + 36e5, note: x.properties.events?.[0]?.description }];
      }))] : []),
    ...(hk ? [json<{ results?: HInc[] }>(`https://data.traffic.hereapi.com/v7/incidents?in=bbox:${bb(b)}&locationReferencing=shape&lang=it-IT&apiKey=${encodeURIComponent(hk)}`, { signal }).then((d) =>
      (d.results ?? []).flatMap<Alert>((x) => {
        const p = x.location.shape?.links?.[0]?.points;
        if (!p?.length) return [];
        return [{ id: `he${x.incidentDetails.id}`, cat: HT[x.incidentDetails.type] ?? 'hazard', at: p[0], heading: p[1] ? bearing(p[0], p[1]) : undefined, sources: ['here'], updated: now, expires: x.incidentDetails.endTime ? Date.parse(x.incidentDetails.endTime) : now + 36e5, note: x.incidentDetails.description?.value }];
      }))] : []),
  ]);
  const res = await Promise.allSettled(jobs);
  const bad = res.find((x) => x.status === 'rejected');
  if (bad && res.every((x) => x.status === 'rejected')) throw bad.reason;
  return res.flatMap((x) => (x.status === 'fulfilled' ? x.value : []));
}
