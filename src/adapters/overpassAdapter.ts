import type { LatLng, NavRoute, RoadAlert, RoadClass, SpeedLimitSpan, SpeedLimitByVehicle } from '../types/navigation';
import { GridIndex, angleDiff, bearing, haversine, pointAlong } from '../engine/geoMath';
import { DEFAULT_LIMITS } from '../engine/metaRouter';
import { fetchJson } from './http';
import type { AdapterContext, NavigationDataAdapter } from './types';

/** Più endpoint pubblici: se uno è lento o risponde 429 si passa al successivo. */
const ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];

interface OsmElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  tags?: Record<string, string>;
  geometry?: { lat: number; lon: number }[];
  members?: { type: string; ref: number; role: string }[];
}
interface OverpassResponse {
  elements: OsmElement[];
}

async function overpass(query: string, ctx: AdapterContext): Promise<OverpassResponse> {
  // tutti gli endpoint in parallelo: vince il primo che risponde, gli altri vengono annullati
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  ctx.signal?.addEventListener('abort', onAbort);
  const attempts = ENDPOINTS.map((url) =>
    fetchJson<OverpassResponse>(url, {
      source: 'osm',
      init: { method: 'POST', body: `data=${encodeURIComponent(query)}`, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } },
      timeoutMs: 20000,
      cacheTtlMs: 30 * 60_000,
      signal: ctrl.signal,
    }),
  );
  try {
    return await new Promise<OverpassResponse>((resolve, reject) => {
      let failed = 0;
      let lastErr: unknown;
      for (const a of attempts) {
        a.then(resolve, (e) => {
          lastErr = e;
          if (++failed === attempts.length) reject(lastErr);
        });
      }
    });
  } finally {
    ctrl.abort();
    ctx.signal?.removeEventListener('abort', onAbort);
  }
}

/** Polilinea semplificata per il filtro (around:r, lat,lon, lat,lon, ...). */
function aroundPolyline(routes: Pick<NavRoute, 'geometry' | 'cumulative'>[], stepM: number): string {
  const parts: string[] = [];
  for (const r of routes) {
    const total = r.cumulative[r.cumulative.length - 1];
    for (let d = 0; d <= total; d += stepM) {
      const { point } = pointAlong(r.geometry, r.cumulative, d);
      parts.push(`${point.lat.toFixed(5)},${point.lng.toFixed(5)}`);
    }
    const last = r.geometry[r.geometry.length - 1];
    parts.push(`${last.lat.toFixed(5)},${last.lng.toFixed(5)}`);
  }
  return parts.join(',');
}

/** Interpreta maxspeed OSM, compresi i valori impliciti italiani. */
export function parseMaxspeed(v: string | undefined): number | null {
  if (!v) return null;
  const implicit: Record<string, number> = {
    'IT:urban': 50,
    'IT:rural': 90,
    'IT:trunk': 110,
    'IT:motorway': 130,
    walk: 10,
  };
  if (implicit[v] !== undefined) return implicit[v];
  const m = /^(\d+)(\s*mph)?/.exec(v.trim());
  if (!m) return null;
  const n = Number(m[1]);
  return m[2] ? Math.round(n * 1.609) : n;
}

function parseDirection(v: string | undefined): number | undefined {
  if (!v) return undefined;
  const n = Number(v);
  if (Number.isFinite(n)) return ((n % 360) + 360) % 360;
  const card: Record<string, number> = { N: 0, NE: 45, E: 90, SE: 135, S: 180, SW: 225, W: 270, NW: 315 };
  return card[v.toUpperCase()];
}

function roadClassOf(highway: string | undefined, limit: number): RoadClass {
  if (highway === 'motorway' || highway === 'motorway_link') return 'motorway';
  if (highway === 'trunk' || highway === 'trunk_link') return 'trunk';
  if (highway === 'primary') return limit <= 50 ? 'urban' : 'primary';
  if (highway === 'secondary' || highway === 'tertiary') return limit <= 50 ? 'urban' : 'secondary';
  return limit <= 50 ? 'urban' : 'other';
}

const now = () => Date.now();

function alertsFromElements(elements: OsmElement[]): RoadAlert[] {
  const nodes = new Map<number, OsmElement>();
  // "out skel" ripete i nodi membri senza tag: non sovrascrivere la versione completa
  for (const e of elements) if (e.type === 'node' && !nodes.get(e.id)?.tags) nodes.set(e.id, e);
  const out: RoadAlert[] = [];
  const usedNodes = new Set<number>();

  // 1) Relazioni type=enforcement (incluse average_speed per i Tutor)
  for (const rel of elements.filter((e) => e.type === 'relation' && e.tags?.type === 'enforcement')) {
    const tags = rel.tags ?? {};
    const limit = parseMaxspeed(tags.maxspeed);
    const lim: SpeedLimitByVehicle | undefined = limit ? { car: limit, truck: parseMaxspeed(tags['maxspeed:hgv']) ?? undefined } : undefined;
    const member = (role: string) => rel.members?.find((m) => m.type === 'node' && m.role === role && nodes.has(m.ref));
    const toAlert = (id: string, category: RoadAlert['category'], nodeRef: number, extra: Partial<RoadAlert> = {}) => {
      const n = nodes.get(nodeRef);
      if (!n || n.lat === undefined || n.lon === undefined) return;
      usedNodes.add(nodeRef);
      out.push({
        id,
        category,
        coordinates: { lat: n.lat, lng: n.lon },
        headingDeg: parseDirection(n.tags?.direction ?? n.tags?.['camera:direction']),
        speedLimitKmh: lim,
        sources: ['osm'],
        confidenceScore: 75,
        updatedAt: now(),
        ...extra,
      });
    };
    const kind = tags.enforcement;
    if (kind === 'average_speed') {
      const from = member('from') ?? member('device');
      const to = member('to');
      if (from && to) {
        const sectionId = `osm-tutor-${rel.id}`;
        toAlert(`${sectionId}-s`, 'tutor_start', from.ref, { tutorSectionId: sectionId });
        toAlert(`${sectionId}-e`, 'tutor_end', to.ref, { tutorSectionId: sectionId });
      }
      continue;
    }
    const device = member('device') ?? member('from');
    if (!device) continue;
    const category =
      kind === 'traffic_signals' ? 'red_light_camera' : kind === 'access' ? 'ztl' : kind === 'maxspeed' ? 'fixed_camera' : null;
    if (category) toAlert(`osm-enf-${rel.id}`, category, device.ref);
  }

  // 2) Nodi singoli
  for (const n of nodes.values()) {
    if (usedNodes.has(n.id) || n.lat === undefined || n.lon === undefined) continue;
    const t = n.tags ?? {};
    let category: RoadAlert['category'] | null = null;
    if (t.highway === 'speed_camera') category = 'fixed_camera';
    else if (t.enforcement === 'traffic_signals' || (t.highway === 'traffic_signals' && t['camera'] === 'yes')) category = 'red_light_camera';
    else if (t.man_made === 'surveillance' && /ALPR/i.test(t['surveillance:type'] ?? '')) category = 'ztl';
    if (!category) continue;
    const limit = parseMaxspeed(t.maxspeed);
    out.push({
      id: `osm-node-${n.id}`,
      category,
      coordinates: { lat: n.lat, lng: n.lon },
      headingDeg: parseDirection(t.direction ?? t['camera:direction']),
      speedLimitKmh: limit ? { car: limit } : undefined,
      sources: ['osm'],
      confidenceScore: 70,
      updatedAt: now(),
      description: t.name ?? t.description,
    });
  }
  return out;
}

interface LimitPoint extends LatLng {
  limit: SpeedLimitByVehicle;
  roadClass: RoadClass;
  bearing: number;
  oneway: boolean;
}

export const overpassAdapter: NavigationDataAdapter = {
  id: 'osm',
  isAvailable: (s) => s.enabledSources.osm,
  isLive: () => true,

  async fetchAreaAlerts(routes, ctx) {
    if (!routes.length) return [];
    const totalKm = routes.reduce((s, r) => s + r.distanceM, 0) / 1000;
    const step = totalKm > 300 ? 1500 : totalKm > 80 ? 700 : 300;
    const poly = aroundPolyline(routes, step);
    const r = step / 2 + 80;
    const q = `[out:json][timeout:25];
(
  node["highway"="speed_camera"](around:${r},${poly});
  node["enforcement"](around:${r},${poly});
  node["man_made"="surveillance"]["surveillance:type"~"ALPR",i](around:${r},${poly});
  relation["type"="enforcement"](around:${r},${poly});
);
out body;
>;
out skel qt;`;
    const data = await overpass(q, ctx);
    return alertsFromElements(data.elements);
  },

  async fetchSpeedLimits(route, ctx) {
    // Le way con maxspeed lungo percorsi molto lunghi pesano troppo: oltre 150 km si resta sulle stime.
    if (route.distanceM > 150_000) return [];
    const poly = aroundPolyline([route], 200);
    const q = `[out:json][timeout:25];
way["highway"]["maxspeed"](around:120,${poly});
out tags geom;`;
    const data = await overpass(q, ctx);
    const grid = new GridIndex<LimitPoint>(0.003);
    for (const w of data.elements) {
      if (w.type !== 'way' || !w.geometry || !w.tags) continue;
      const car = parseMaxspeed(w.tags.maxspeed);
      if (!car) continue;
      const truck = parseMaxspeed(w.tags['maxspeed:hgv']) ?? undefined;
      const roadClass = roadClassOf(w.tags.highway, car);
      const limit: SpeedLimitByVehicle = {
        car,
        truck: truck ?? Math.min(car, DEFAULT_LIMITS[roadClass].truck ?? car),
      };
      const oneway = w.tags.oneway === 'yes' || w.tags.highway === 'motorway';
      for (let i = 0; i < w.geometry.length; i++) {
        const a = w.geometry[i];
        const b = w.geometry[Math.min(i + 1, w.geometry.length - 1)];
        const pa = { lat: a.lat, lng: a.lon };
        const pb = { lat: b.lat, lng: b.lon };
        const brg = i < w.geometry.length - 1 ? bearing(pa, pb) : bearing({ lat: w.geometry[i - 1]?.lat ?? a.lat, lng: w.geometry[i - 1]?.lon ?? a.lon }, pa);
        // campiona anche i segmenti lunghi
        const d = haversine(pa, pb);
        const n = Math.max(1, Math.ceil(d / 40));
        for (let k = 0; k < n; k++) {
          const t = k / n;
          grid.insert({ lat: pa.lat + (pb.lat - pa.lat) * t, lng: pa.lng + (pb.lng - pa.lng) * t, limit, roadClass, bearing: brg, oneway });
        }
      }
    }
    // campiona il percorso ogni 60 m e cerca la way parallela più vicina
    const spans: SpeedLimitSpan[] = [];
    const total = route.cumulative[route.cumulative.length - 1];
    for (let d = 0; d < total; d += 60) {
      const { point, bearingDeg } = pointAlong(route.geometry, route.cumulative, d);
      let best: LimitPoint | null = null;
      let bestD = 22;
      for (const c of grid.nearby(point)) {
        const diff = angleDiff(c.bearing, bearingDeg);
        const parallel = c.oneway ? diff < 40 : diff < 40 || diff > 140;
        if (!parallel) continue;
        const dd = haversine(point, c);
        if (dd < bestD) {
          bestD = dd;
          best = c;
        }
      }
      if (!best) continue;
      const last = spans[spans.length - 1];
      if (last && last.limit.car === best.limit.car && last.limit.truck === best.limit.truck && d - last.toM <= 61) {
        last.toM = d + 60;
      } else {
        spans.push({ fromM: d, toM: d + 60, limit: best.limit, roadClass: best.roadClass, source: 'osm' });
      }
    }
    return spans;
  },
};

/** Colonnine di ricarica reali lungo il percorso (profilo Elettrico). */
export async function fetchChargers(route: NavRoute, ctx: AdapterContext) {
  const poly = aroundPolyline([route], route.distanceM > 200_000 ? 3000 : 1500);
  const q = `[out:json][timeout:25];
node["amenity"="charging_station"](around:1500,${poly});
out body 300;`;
  const data = await overpass(q, ctx);
  return data.elements
    .filter((e) => e.lat !== undefined && e.lon !== undefined)
    .map((e) => {
      const kw = Object.entries(e.tags ?? {})
        .filter(([k]) => /socket:.*:output/.test(k))
        .map(([, v]) => parseFloat(v))
        .filter((n) => Number.isFinite(n));
      return {
        coordinates: { lat: e.lat as number, lng: e.lon as number },
        name: e.tags?.name ?? e.tags?.operator ?? 'Colonnina',
        powerKw: kw.length ? Math.max(...kw) : undefined,
      };
    });
}

/** Aree di servizio e di sosta reali lungo il percorso (per il consiglio di pausa). */
export async function fetchServiceAreas(route: NavRoute, ctx: AdapterContext): Promise<{ coordinates: LatLng; name: string }[]> {
  const poly = aroundPolyline([route], route.distanceM > 200_000 ? 2000 : 800);
  const q = `[out:json][timeout:20];
(
  node["highway"~"^(services|rest_area)$"](around:400,${poly});
  way["highway"~"^(services|rest_area)$"](around:400,${poly});
);
out center tags 80;`;
  const data = await overpass(q, ctx);
  return data.elements
    .map((e) => {
      const c = e.type === 'way' ? (e as OsmElement & { center?: { lat: number; lon: number } }).center : e.lat !== undefined ? { lat: e.lat, lon: e.lon as number } : undefined;
      if (!c) return null;
      const kind = e.tags?.highway === 'services' ? 'Area di servizio' : 'Area di sosta';
      return { coordinates: { lat: c.lat, lng: c.lon }, name: e.tags?.name ? `${kind} ${e.tags.name}` : kind };
    })
    .filter((x): x is { coordinates: LatLng; name: string } => !!x);
}

/* ------------------------------------------------------------------ */
/* Guida libera: dati attorno a te, senza percorso                      */
/* ------------------------------------------------------------------ */

export interface LimitSegment {
  a: LatLng;
  b: LatLng;
  limit: SpeedLimitByVehicle;
  roadClass: RoadClass;
  oneway: boolean;
  name?: string;
}

export interface AroundData {
  center: LatLng;
  fetchedAt: number;
  alerts: RoadAlert[];
  segments: LimitSegment[];
}

/** Autovelox, Tutor, T-Red, varchi e limiti nel raggio indicato (una richiesta sola). */
export async function fetchAround(center: LatLng, radiusM: number, ctx: AdapterContext): Promise<AroundData> {
  const c = `${center.lat.toFixed(5)},${center.lng.toFixed(5)}`;
  const q = `[out:json][timeout:20];
(
  node["highway"="speed_camera"](around:${radiusM},${c});
  node["enforcement"](around:${radiusM},${c});
  node["man_made"="surveillance"]["surveillance:type"~"ALPR",i](around:${radiusM},${c});
  relation["type"="enforcement"](around:${radiusM},${c});
)->.cams;
.cams out body;
.cams >;
out skel qt;
way["highway"~"^(motorway|motorway_link|trunk|trunk_link|primary|primary_link|secondary|tertiary|unclassified|residential|living_street)$"](around:${Math.min(radiusM, 1500)},${c});
out tags geom;`;
  const data = await overpass(q, ctx);
  const alerts = alertsFromElements(data.elements.filter((e) => e.type !== 'way'));
  const segments: LimitSegment[] = [];
  for (const w of data.elements) {
    if (w.type !== 'way' || !w.geometry || !w.tags) continue;
    const hw = w.tags.highway;
    let car = parseMaxspeed(w.tags.maxspeed);
    // senza maxspeed: limite generale per tipo di strada (urbana se residenziale)
    const implicitClass: RoadClass =
      hw.startsWith('motorway') ? 'motorway' : hw.startsWith('trunk') ? 'trunk' : hw === 'residential' || hw === 'living_street' ? 'urban' : hw.startsWith('primary') ? 'primary' : 'secondary';
    if (!car) car = hw === 'living_street' ? 10 : DEFAULT_LIMITS[implicitClass].car;
    const roadClass = roadClassOf(hw, car);
    const limit: SpeedLimitByVehicle = { car, truck: parseMaxspeed(w.tags['maxspeed:hgv']) ?? Math.min(car, DEFAULT_LIMITS[roadClass].truck ?? car) };
    const oneway = w.tags.oneway === 'yes' || hw === 'motorway';
    for (let i = 0; i < w.geometry.length - 1; i++) {
      segments.push({
        a: { lat: w.geometry[i].lat, lng: w.geometry[i].lon },
        b: { lat: w.geometry[i + 1].lat, lng: w.geometry[i + 1].lon },
        limit,
        roadClass,
        oneway,
        name: w.tags.name ?? w.tags.ref,
      });
    }
  }
  return { center, fetchedAt: Date.now(), alerts, segments };
}
