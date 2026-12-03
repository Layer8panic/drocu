import type { AlertCategory, LatLng, NavRoute, RoadAlert, RouteStep, ManeuverType } from '../types/navigation';
import { bboxOf, bearing, pointAlong, type BBox } from '../engine/geoMath';
import { fetchJson } from './http';
import { maneuverArrow } from './instructions';
import type { AdapterContext, NavigationDataAdapter, RawRoute } from './types';

/* Chiavi: prima quelle inserite dall'utente (localStorage), poi i secrets di build */
const envKey = (name: 'VITE_TOMTOM_KEY' | 'VITE_HERE_KEY' | 'VITE_ORS_KEY') =>
  ((import.meta.env?.[name] as string | undefined) ?? '').trim();

export const keyFor = {
  tomtom: (user: string) => user.trim() || envKey('VITE_TOMTOM_KEY'),
  here: (user: string) => user.trim() || envKey('VITE_HERE_KEY'),
  ors: (user: string) => user.trim() || envKey('VITE_ORS_KEY'),
};

/** Divide i percorsi in riquadri piccoli: le API traffico limitano l'area per richiesta. */
export function routeChunksBBoxes(routes: NavRoute[], chunkM = 40_000, max = 8): BBox[] {
  const out: BBox[] = [];
  for (const r of routes) {
    const total = r.cumulative[r.cumulative.length - 1];
    for (let from = 0; from < total && out.length < max; from += chunkM) {
      const pts: LatLng[] = [];
      for (let d = from; d <= Math.min(total, from + chunkM); d += 2000) pts.push(pointAlong(r.geometry, r.cumulative, d).point);
      pts.push(pointAlong(r.geometry, r.cumulative, Math.min(total, from + chunkM)).point);
      out.push(bboxOf(pts, 800));
    }
  }
  return out;
}

const bboxStr = (b: BBox) => `${b.west.toFixed(5)},${b.south.toFixed(5)},${b.east.toFixed(5)},${b.north.toFixed(5)}`;

/* ------------------------------ TomTom ------------------------------ */

interface TomTomRouteResp {
  routes: {
    summary: { lengthInMeters: number; travelTimeInSeconds: number; trafficDelayInSeconds: number };
    legs: { points: { latitude: number; longitude: number }[] }[];
    guidance?: { instructions: { routeOffsetInMeters: number; message?: string; maneuver: string; street?: string; roundaboutExitNumber?: number }[] };
  }[];
}

function tomtomManeuver(m: string): { type: ManeuverType; modifier?: string } {
  if (m === 'ARRIVE' || m === 'ARRIVE_LEFT' || m === 'ARRIVE_RIGHT') return { type: 'arrive' };
  if (m === 'DEPART') return { type: 'depart' };
  if (m.startsWith('ROUNDABOUT')) return { type: 'roundabout' };
  if (m.startsWith('MOTORWAY_EXIT')) return { type: 'off ramp', modifier: m.endsWith('LEFT') ? 'slight left' : 'slight right' };
  if (m.startsWith('ENTER')) return { type: 'on ramp' };
  if (m.startsWith('KEEP')) return { type: 'fork', modifier: m.endsWith('LEFT') ? 'slight left' : 'slight right' };
  if (m === 'TURN_LEFT') return { type: 'turn', modifier: 'left' };
  if (m === 'TURN_RIGHT') return { type: 'turn', modifier: 'right' };
  if (m === 'BEAR_LEFT') return { type: 'turn', modifier: 'slight left' };
  if (m === 'BEAR_RIGHT') return { type: 'turn', modifier: 'slight right' };
  if (m === 'SHARP_LEFT') return { type: 'turn', modifier: 'sharp left' };
  if (m === 'SHARP_RIGHT') return { type: 'turn', modifier: 'sharp right' };
  if (m.includes('U_TURN') || m === 'MAKE_UTURN') return { type: 'turn', modifier: 'uturn' };
  return { type: 'continue', modifier: 'straight' };
}

const TOMTOM_ICON: Record<number, AlertCategory> = {
  1: 'accident', 6: 'congestion', 7: 'roadwork', 8: 'roadwork', 9: 'roadwork',
};

interface TomTomIncidentsResp {
  incidents: {
    type: string;
    geometry: { type: 'Point' | 'LineString'; coordinates: number[] | number[][] };
    properties: { id: string; iconCategory: number; magnitudeOfDelay?: number; events?: { description: string }[]; startTime?: string | null; endTime?: string | null };
  }[];
}

function firstPointAndHeading(geom: { type: string; coordinates: number[] | number[][] }): { p: LatLng; h?: number } {
  if (geom.type === 'Point') {
    const [lng, lat] = geom.coordinates as number[];
    return { p: { lat, lng } };
  }
  const c = geom.coordinates as number[][];
  const p = { lat: c[0][1], lng: c[0][0] };
  const q = c[1] ? { lat: c[1][1], lng: c[1][0] } : undefined;
  return { p, h: q ? bearing(p, q) : undefined };
}

export const tomtomLiveAdapter: NavigationDataAdapter = {
  id: 'tomtom',
  isAvailable: (s) => s.enabledSources.tomtom && !!keyFor.tomtom(s.apiKeys.tomtom),
  isLive: (s) => !!keyFor.tomtom(s.apiKeys.tomtom),

  async fetchRoutes(from, to, ctx: AdapterContext) {
    const key = keyFor.tomtom(ctx.settings.apiKeys.tomtom);
    const mode = ctx.settings.profile === 'truck' ? 'truck' : ctx.settings.profile === 'moto' ? 'motorcycle' : 'car';
    const url =
      `https://api.tomtom.com/routing/1/calculateRoute/${from.lat},${from.lng}:${to.lat},${to.lng}/json` +
      `?key=${encodeURIComponent(key)}&traffic=true&maxAlternatives=2&instructionsType=text&language=it-IT&travelMode=${mode}`;
    const data = await fetchJson<TomTomRouteResp>(url, { source: 'tomtom', signal: ctx.signal, cacheTtlMs: 2 * 60_000 });
    return data.routes.map<RawRoute>((r, i) => {
      const steps: RouteStep[] = (r.guidance?.instructions ?? []).map((ins) => {
        const { type, modifier } = tomtomManeuver(ins.maneuver);
        return {
          distanceAlongM: ins.routeOffsetInMeters,
          type,
          modifier,
          roadName: ins.street ?? '',
          instruction: ins.message ?? `${maneuverArrow(type, modifier)} ${ins.street ?? ''}`,
          exit: ins.roundaboutExitNumber,
        };
      });
      return {
        provider: 'tomtom',
        name: i === 0 ? 'TomTom più veloce' : `TomTom alternativa ${i}`,
        geometry: r.legs.flatMap((l) => l.points.map((p) => ({ lat: p.latitude, lng: p.longitude }))),
        distanceM: r.summary.lengthInMeters,
        durationS: r.summary.travelTimeInSeconds - r.summary.trafficDelayInSeconds,
        trafficDelayS: r.summary.trafficDelayInSeconds,
        steps,
      };
    });
  },

  async fetchAreaAlerts(routes, ctx) {
    const key = keyFor.tomtom(ctx.settings.apiKeys.tomtom);
    const fields = '{incidents{type,geometry{type,coordinates},properties{id,iconCategory,magnitudeOfDelay,events{description},startTime,endTime}}}';
    const results = await Promise.allSettled(
      routeChunksBBoxes(routes).map((b) =>
        fetchJson<TomTomIncidentsResp>(
          `https://api.tomtom.com/traffic/services/5/incidentDetails?key=${encodeURIComponent(key)}&bbox=${bboxStr(b)}` +
            `&fields=${encodeURIComponent(fields)}&language=it-IT&timeValidityFilter=present`,
          { source: 'tomtom', signal: ctx.signal, cacheTtlMs: 3 * 60_000 },
        ),
      ),
    );
    const out: RoadAlert[] = [];
    for (const r of results) {
      if (r.status !== 'fulfilled') continue;
      for (const inc of r.value.incidents ?? []) {
        const { p, h } = firstPointAndHeading(inc.geometry);
        out.push({
          id: `tomtom-${inc.properties.id}`,
          category: TOMTOM_ICON[inc.properties.iconCategory] ?? 'hazard',
          coordinates: p,
          headingDeg: h,
          sources: ['tomtom'],
          confidenceScore: 85,
          // incidenti e code: contano dall'inizio dell'evento, i più vecchi di 30 minuti vengono scartati
          updatedAt: inc.properties.startTime ? Math.max(Date.parse(inc.properties.startTime), Date.now() - 25 * 60_000) : Date.now(),
          expiresAt: inc.properties.endTime ? Date.parse(inc.properties.endTime) : Date.now() + 3600_000,
          description: inc.properties.events?.[0]?.description,
        });
      }
    }
    if (results.every((r) => r.status === 'rejected') && results.length) {
      throw (results[0] as PromiseRejectedResult).reason;
    }
    return out;
  },
};

/* ------------------------------ HERE ------------------------------ */

interface HereIncidentsResp {
  results: {
    location: { shape?: { links: { points: { lat: number; lng: number }[] }[] } };
    incidentDetails: { id: string; type: string; description?: { value: string }; endTime?: string };
  }[];
}

const HERE_TYPE: Record<string, AlertCategory> = {
  accident: 'accident',
  construction: 'roadwork',
  laneRestriction: 'roadwork',
  roadClosure: 'roadwork',
  congestion: 'congestion',
  disabledVehicle: 'hazard',
  roadHazard: 'hazard',
};

export const hereLiveAdapter: NavigationDataAdapter = {
  id: 'here',
  isAvailable: (s) => s.enabledSources.here && !!keyFor.here(s.apiKeys.here),
  isLive: (s) => !!keyFor.here(s.apiKeys.here),
  async fetchAreaAlerts(routes, ctx) {
    const key = keyFor.here(ctx.settings.apiKeys.here);
    const results = await Promise.allSettled(
      routeChunksBBoxes(routes, 35_000).map((b) =>
        fetchJson<HereIncidentsResp>(
          `https://data.traffic.hereapi.com/v7/incidents?in=bbox:${bboxStr(b)}&locationReferencing=shape&apiKey=${encodeURIComponent(key)}`,
          { source: 'here', signal: ctx.signal, cacheTtlMs: 3 * 60_000 },
        ),
      ),
    );
    const out: RoadAlert[] = [];
    for (const r of results) {
      if (r.status !== 'fulfilled') continue;
      for (const it of r.value.results ?? []) {
        const pts = it.location.shape?.links?.[0]?.points;
        if (!pts?.length) continue;
        out.push({
          id: `here-${it.incidentDetails.id}`,
          category: HERE_TYPE[it.incidentDetails.type] ?? 'hazard',
          coordinates: { lat: pts[0].lat, lng: pts[0].lng },
          headingDeg: pts[1] ? bearing(pts[0], pts[1]) : undefined,
          sources: ['here'],
          confidenceScore: 85,
          updatedAt: Date.now(),
          expiresAt: it.incidentDetails.endTime ? Date.parse(it.incidentDetails.endTime) : undefined,
          description: it.incidentDetails.description?.value,
        });
      }
    }
    if (results.every((r) => r.status === 'rejected') && results.length) {
      throw (results[0] as PromiseRejectedResult).reason;
    }
    return out;
  },
};

/* --------------------------- OpenRouteService --------------------------- */

interface OrsResp {
  features: {
    geometry: { coordinates: [number, number][] };
    properties: {
      summary: { distance: number; duration: number };
      segments: { steps: { distance: number; duration: number; type: number; instruction: string; name: string; exit_number?: number }[] }[];
    };
  }[];
}

const ORS_TYPE: Record<number, { type: ManeuverType; modifier?: string }> = {
  0: { type: 'turn', modifier: 'left' },
  1: { type: 'turn', modifier: 'right' },
  2: { type: 'turn', modifier: 'sharp left' },
  3: { type: 'turn', modifier: 'sharp right' },
  4: { type: 'turn', modifier: 'slight left' },
  5: { type: 'turn', modifier: 'slight right' },
  6: { type: 'continue', modifier: 'straight' },
  7: { type: 'roundabout' },
  8: { type: 'roundabout' },
  9: { type: 'turn', modifier: 'uturn' },
  10: { type: 'arrive' },
  11: { type: 'depart' },
  12: { type: 'fork', modifier: 'slight left' },
  13: { type: 'fork', modifier: 'slight right' },
};

export const orsAdapter: NavigationDataAdapter = {
  id: 'ors',
  isAvailable: (s) => s.enabledSources.ors && !!keyFor.ors(s.apiKeys.ors),
  isLive: (s) => !!keyFor.ors(s.apiKeys.ors),
  async fetchRoutes(from, to, ctx) {
    const key = keyFor.ors(ctx.settings.apiKeys.ors);
    const profile = ctx.settings.profile === 'truck' ? 'driving-hgv' : 'driving-car';
    const body = {
      coordinates: [
        [from.lng, from.lat],
        [to.lng, to.lat],
      ],
      instructions: true,
      language: 'it',
      // ORS calcola alternative solo sotto i ~100 km
      alternative_routes: { target_count: 2, share_factor: 0.6, weight_factor: 1.4 },
    };
    const data = await fetchJson<OrsResp>(`https://api.openrouteservice.org/v2/directions/${profile}/geojson`, {
      source: 'ors',
      signal: ctx.signal,
      cacheTtlMs: 5 * 60_000,
      init: { method: 'POST', headers: { Authorization: key, 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
    });
    return data.features.map<RawRoute>((f, i) => {
      const steps: RouteStep[] = [];
      const segmentSpeeds: NonNullable<RawRoute['segmentSpeeds']> = [];
      let along = 0;
      for (const seg of f.properties.segments)
        for (const s of seg.steps) {
          const m = ORS_TYPE[s.type] ?? { type: 'other' as ManeuverType };
          steps.push({ distanceAlongM: along, type: m.type, modifier: m.modifier, roadName: s.name === '-' ? '' : s.name, instruction: s.instruction, exit: s.exit_number });
          if (s.distance > 0) segmentSpeeds.push({ fromM: along, toM: along + s.distance, kmh: s.duration > 0 ? (s.distance / s.duration) * 3.6 : 50 });
          along += s.distance;
        }
      return {
        provider: 'ors',
        name: `OpenRouteService ${i + 1}`,
        geometry: f.geometry.coordinates.map(([lng, lat]) => ({ lat, lng })),
        distanceM: f.properties.summary.distance,
        durationS: f.properties.summary.duration,
        steps,
        segmentSpeeds,
      };
    });
  },
};
