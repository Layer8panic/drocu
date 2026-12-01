import type { LatLng, RouteStep } from '../types/navigation';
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
  for (const leg of r.legs) {
    for (const s of leg.steps) {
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
    let lastErr: unknown;
    for (const base of ENDPOINTS) {
      try {
        const data = await fetchJson<OsrmResponse>(`${base}/route/v1/driving/${coords}?${q}`, {
          source: 'osrm',
          timeoutMs: 15000,
          cacheTtlMs: 5 * 60_000,
          signal: ctx.signal,
        });
        if (data.code !== 'Ok' || !data.routes?.length) throw new Error(`OSRM: ${data.code}`);
        return data.routes.map((r, i) => parseOsrmRoute(r, i));
      } catch (e) {
        lastErr = e;
      }
    }
    throw lastErr;
  },
};
