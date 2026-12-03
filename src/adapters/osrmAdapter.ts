import type { LatLng, RouteStep } from '../types/navigation';
import { bearing, destination, haversine } from '../engine/geoMath';
import { fetchJson } from './http';
import { italianInstruction, normalizeManeuver } from './instructions';
import type { AdapterContext, NavigationDataAdapter, RawRoute } from './types';

interface OsrmStep {
  distance: number;
  duration: number;
  name: string;
  ref?: string;
  maneuver: { type: string; modifier?: string; exit?: number; location: [number, number] };
  intersections?: { lanes?: { indications: string[]; valid: boolean }[] }[];
}
interface OsrmRoute {
  distance: number;
  duration: number;
  geometry: { coordinates: [number, number][] };
  legs: { steps: OsrmStep[]; summary?: string }[];
}
interface OsrmResponse {
  code: string;
  routes?: OsrmRoute[];
}

const ENDPOINTS = ['https://router.project-osrm.org', 'https://routing.openstreetmap.de/routed-car'];

export function parseOsrmRoute(r: OsrmRoute, index: number, provider: 'osrm' = 'osrm'): RawRoute {
  const geometry: LatLng[] = r.geometry.coordinates.map(([lng, lat]) => ({ lat, lng }));
  const steps: RouteStep[] = [];
  const segmentSpeeds: NonNullable<RawRoute['segmentSpeeds']> = [];
  let along = 0;
  for (const [li, leg] of r.legs.entries()) {
    for (const s of leg.steps) {
      // percorso con punto intermedio: niente "arrivato"/"parti" a metà strada
      if ((s.maneuver.type === 'arrive' && li < r.legs.length - 1) || (s.maneuver.type === 'depart' && li > 0)) {
        along += s.distance;
        continue;
      }
      const type = normalizeManeuver(s.maneuver.type);
      const road = s.ref ? `${s.name ? s.name + ' ' : ''}(${s.ref})` : s.name;
      const lanes = s.intersections?.[0]?.lanes;
      steps.push({
        distanceAlongM: along,
        type,
        modifier: s.maneuver.modifier,
        roadName: road,
        instruction: italianInstruction(type, s.maneuver.modifier, road, s.maneuver.exit),
        lanes: lanes?.length ? lanes : undefined,
        exit: s.maneuver.exit,
      });
      if (s.distance > 0) {
        segmentSpeeds.push({
          fromM: along,
          toM: along + s.distance,
          kmh: s.duration > 0 ? (s.distance / s.duration) * 3.6 : 50,
          ref: s.ref,
        });
      }
      along += s.distance;
    }
  }
  const summary = r.legs[0]?.summary;
  return {
    provider,
    name: summary ? `Via ${summary}` : `Alternativa ${index + 1}`,
    geometry,
    distanceM: r.distance,
    durationS: r.duration,
    steps,
    segmentSpeeds,
  };
}

export const osrmAdapter: NavigationDataAdapter = {
  id: 'osrm',
  isAvailable: (s) => s.enabledSources.osrm,
  isLive: () => true,
  async fetchRoutes(from: LatLng, to: LatLng, ctx: AdapterContext) {
    const coords = `${from.lng},${from.lat};${to.lng},${to.lat}`;
    const q = 'alternatives=3&overview=full&geometries=geojson&steps=true';
    const ask = async (extra: string, c: string, single = false) => {
      let lastErr: unknown;
      for (const base of ENDPOINTS) {
        try {
          const data = await fetchJson<OsrmResponse>(`${base}/route/v1/driving/${c}?${single ? q.replace('alternatives=3', 'alternatives=false') : q}${extra}`, {
            source: 'osrm',
            timeoutMs: 15000,
            cacheTtlMs: 5 * 60_000,
            signal: ctx.signal,
          });
          if (data.code !== 'Ok' || !data.routes?.length) throw new Error(`OSRM: ${data.code}`);
          return data.routes;
        } catch (e) {
          lastErr = e;
        }
      }
      throw lastErr;
    };
    const base = await ask('', coords);
    const out = base.map((r, i) => parseOsrmRoute(r, i));
    // il server pubblico dà spesso un solo percorso: si cercano alternative vere
    // facendo passare il percorso per un punto spostato a sinistra e a destra della linea diretta
    const d = haversine(from, to);
    if (out.length < 3 && d > 3000) {
      const mid = { lat: (from.lat + to.lat) / 2, lng: (from.lng + to.lng) / 2 };
      const brg = bearing(from, to);
      const off = Math.min(18_000, Math.max(1200, d * 0.18));
      const vias = [destination(mid, off, brg - 90), destination(mid, off, brg + 90)];
      const extra = await Promise.allSettled(vias.map((v) => ask('', `${from.lng},${from.lat};${v.lng.toFixed(5)},${v.lat.toFixed(5)};${to.lng},${to.lat}`, true)));
      const bestS = base[0].duration;
      for (const [k, e] of extra.entries()) {
        if (e.status !== 'fulfilled') continue;
        const r = e.value[0];
        if (r.duration > bestS * 1.45) continue; // troppo lungo per essere un'alternativa sensata
        const p = parseOsrmRoute(r, out.length);
        const via = r.legs.map((l) => l.summary).filter(Boolean).join(', ');
        out.push({ ...p, name: via ? `Via ${via}` : k === 0 ? 'Alternativa a sinistra' : 'Alternativa a destra' });
      }
    }
    return out;
  },
};

/** Percorso a piedi (server OSRM pedonale di FOSSGIS, gratuito): per tornare all'auto. */
export async function fetchWalkingRoutes(from: LatLng, to: LatLng, ctx: AdapterContext): Promise<RawRoute[]> {
  const coords = `${from.lng},${from.lat};${to.lng},${to.lat}`;
  const data = await fetchJson<OsrmResponse>(
    `https://routing.openstreetmap.de/routed-foot/route/v1/driving/${coords}?alternatives=false&overview=full&geometries=geojson&steps=true`,
    { source: 'osrm', timeoutMs: 15000, cacheTtlMs: 5 * 60_000, signal: ctx.signal },
  );
  if (data.code !== 'Ok' || !data.routes?.length) throw new Error(`OSRM a piedi: ${data.code}`);
  return data.routes.map((r, i) => ({ ...parseOsrmRoute(r, i), name: 'A piedi', travelMode: 'foot' as const, segmentSpeeds: [] }));
}
