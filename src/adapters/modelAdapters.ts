/**
 * Adapter "modello" per le app che non espongono un'API pubblica utilizzabile dal browser
 * (Waze, Google Maps, Apple Mappe, Radarbot, Coyote, Sygic/SCDB, ABRP) e per TomTom/HERE
 * quando non c'è una chiave.
 *
 * Non fanno scraping e non chiamano servizi non autorizzati: generano in locale dati
 * realistici con la stessa forma e la stessa "specializzazione" di ciascuna fonte,
 * partendo da un unico insieme di eventi veri-simulati (ground truth) lungo il percorso.
 * Così più fonti vedono lo stesso evento con piccole differenze di posizione e confidenza,
 * e il motore di deduplicazione lavora come farebbe con dati reali.
 *
 * Per collegare un feed reale (es. Waze for Cities / partner feed) basta sostituire
 * fetchRouteAlerts di quella fonte: lo schema RoadAlert resta identico.
 */
import type { AlertCategory, NavRoute, RoadAlert, SourceId, RoadClass } from '../types/navigation';
import { destination, pointAlong } from '../engine/geoMath';
import { DEMO_EVENTS, type TruthEvent } from '../data/demoRoute';
import { DEFAULT_TTL_MS } from './sources';
import { seedFrom, seededRng } from './http';
import type { NavigationDataAdapter } from './types';
import { keyFor } from './liveKeyAdapters';

type ModelSource = 'waze' | 'google' | 'apple' | 'radarbot' | 'coyote' | 'scdb' | 'tomtom' | 'here' | 'osm';

interface SourceModel {
  /** probabilità di "vedere" ogni categoria di evento */
  p: Partial<Record<AlertCategory, number>>;
  conf: [number, number];
  jitterM: number;
  /** TTL tipico delle segnalazioni della fonte */
  community?: boolean;
}

const MODELS: Record<ModelSource, SourceModel> = {
  waze: { p: { mobile_camera: 0.8, police_check: 0.85, hazard: 0.8, accident: 0.9, congestion: 0.9, roadwork: 0.5, fixed_camera: 0.55, tutor_start: 0.5, tutor_end: 0.5, red_light_camera: 0.2 }, conf: [55, 85], jitterM: 45, community: true },
  coyote: { p: { mobile_camera: 0.7, police_check: 0.6, fixed_camera: 0.9, tutor_start: 0.95, tutor_end: 0.95, hazard: 0.4, accident: 0.6, congestion: 0.3, red_light_camera: 0.5 }, conf: [50, 95], jitterM: 35, community: true },
  radarbot: { p: { fixed_camera: 0.95, tutor_start: 0.95, tutor_end: 0.95, mobile_camera: 0.5, red_light_camera: 0.7, police_check: 0.3 }, conf: [70, 92], jitterM: 20 },
  scdb: { p: { fixed_camera: 0.98, tutor_start: 0.9, tutor_end: 0.9, red_light_camera: 0.9, ztl: 0.6 }, conf: [85, 97], jitterM: 10 },
  tomtom: { p: { fixed_camera: 0.9, tutor_start: 0.9, tutor_end: 0.9, accident: 0.7, congestion: 0.8, roadwork: 0.7, mobile_camera: 0.35 }, conf: [75, 92], jitterM: 15 },
  here: { p: { roadwork: 0.85, accident: 0.6, congestion: 0.7, hazard: 0.3 }, conf: [70, 90], jitterM: 25 },
  google: { p: { congestion: 0.95, accident: 0.7, roadwork: 0.6, hazard: 0.3 }, conf: [70, 90], jitterM: 30 },
  apple: { p: { ztl: 0.5, roadwork: 0.5, accident: 0.5, red_light_camera: 0.3 }, conf: [60, 85], jitterM: 25 },
  osm: { p: {}, conf: [65, 80], jitterM: 8 },
};

/* ---------------- ground truth lungo un percorso qualsiasi ---------------- */

function classAt(route: NavRoute, along: number): RoadClass {
  return route.speedLimits.find((s) => along >= s.fromM && along < s.toM)?.roadClass ?? 'other';
}

const truthCache = new Map<string, TruthEvent[]>();

function routeSeed(route: NavRoute): number {
  const a = route.geometry[0];
  const b = route.geometry[route.geometry.length - 1];
  // seme stabile per 15 minuti: le segnalazioni "community" cambiano nel tempo
  const slot = Math.floor(Date.now() / (15 * 60_000));
  return seedFrom(a.lat.toFixed(3), a.lng.toFixed(3), b.lat.toFixed(3), b.lng.toFixed(3), Math.round(route.distanceM / 500), slot);
}

export function groundTruth(route: NavRoute): TruthEvent[] {
  if (route.isDemo) return DEMO_EVENTS;
  const cacheKey = `${route.id}:${routeSeed(route)}`;
  const hit = truthCache.get(cacheKey);
  if (hit) return hit;
  const rnd = seededRng(routeSeed(route));
  const total = route.distanceM;
  const per10km = (rate: number) => {
    const expected = (total / 10_000) * rate;
    let n = Math.floor(expected);
    if (rnd() < expected - n) n++;
    return n;
  };
  const at = (pred?: (c: RoadClass) => boolean): number | null => {
    for (let i = 0; i < 12; i++) {
      const d = 300 + rnd() * Math.max(0, total - 600);
      if (!pred || pred(classAt(route, d))) return d;
    }
    return null;
  };
  const ev: TruthEvent[] = [];
  const add = (category: AlertCategory, rate: number, pred?: (c: RoadClass) => boolean, extra: Partial<TruthEvent> = {}) => {
    for (let i = per10km(rate); i > 0; i--) {
      const d = at(pred);
      if (d !== null) ev.push({ key: `${category}-${ev.length}`, category, alongM: d, ...extra });
    }
  };
  const fast = (c: RoadClass) => c === 'motorway' || c === 'trunk' || c === 'primary' || c === 'secondary';
  const urban = (c: RoadClass) => c === 'urban' || c === 'other';
  add('fixed_camera', 0.45, fast);
  add('fixed_camera', 0.15, fast, { headingOffset: 180 }); // altra carreggiata
  add('mobile_camera', 0.35);
  add('police_check', 0.3);
  add('hazard', 0.4);
  add('accident', 0.12);
  add('roadwork', 0.25);
  add('congestion', 0.3);
  add('red_light_camera', 0.9, urban);
  if (rnd() < 0.5) add('ztl', 1.5, urban);

  // Tutor: un tratto ogni ~40 km di autostrada continua
  const mwSpans = route.speedLimits.filter((s) => s.roadClass === 'motorway' && s.toM - s.fromM > 12_000);
  for (const s of mwSpans) {
    for (let start = s.fromM + 2000; start + 9000 < s.toM; start += 40_000) {
      if (rnd() < 0.7) {
        const len = 8000 + rnd() * Math.min(12000, s.toM - start - 9000);
        const id = `tutor-${Math.round(start)}`;
        ev.push({ key: `${id}-s`, category: 'tutor_start', alongM: start, tutorId: id, limit: { car: 130, truck: 80 } });
        ev.push({ key: `${id}-e`, category: 'tutor_end', alongM: start + len, tutorId: id, limit: { car: 130, truck: 80 } });
      }
    }
  }
  // limiti agli eventi di controllo velocità
  for (const e of ev) {
    if (!e.limit && (e.category === 'fixed_camera' || e.category === 'mobile_camera' || e.category === 'red_light_camera')) {
      const span = route.speedLimits.find((s) => e.alongM >= s.fromM && e.alongM < s.toM);
      e.limit = span?.limit;
    }
  }
  truthCache.set(cacheKey, ev);
  return ev;
}

/** Ciò che una fonte "vede" della ground truth. */
export function observe(source: ModelSource, route: NavRoute): RoadAlert[] {
  const model = MODELS[source];
  const rnd = seededRng(routeSeed(route) ^ seedFrom(source));
  const out: RoadAlert[] = [];
  const now = Date.now();
  for (const e of groundTruth(route)) {
    const sees = e.sources ? e.sources.includes(source) : rnd() < (model.p[e.category] ?? 0);
    if (!sees) continue;
    const jitterAlong = (rnd() - 0.5) * 2 * model.jitterM;
    const { point, bearingDeg } = pointAlong(route.geometry, route.cumulative, e.alongM + jitterAlong);
    const lateral = (rnd() - 0.5) * 2 * Math.min(8, model.jitterM / 3);
    const coordinates = destination(point, Math.abs(lateral), bearingDeg + (lateral > 0 ? 90 : -90));
    const confirmations = model.community ? 1 + Math.floor(rnd() * 30) : undefined;
    let confidence = model.conf[0] + rnd() * (model.conf[1] - model.conf[0]);
    if (source === 'coyote' && confirmations) confidence = Math.min(98, 40 + confirmations * 2);
    const ttl = model.community ? DEFAULT_TTL_MS[e.category] : undefined;
    out.push({
      id: `${source}-${route.isDemo ? 'demo' : route.id}-${e.key}`,
      category: e.category,
      coordinates,
      headingDeg: e.bidirectional ? undefined : (bearingDeg + (e.headingOffset ?? 0) + (rnd() - 0.5) * 10 + 360) % 360,
      speedLimitKmh: e.limit,
      sources: [source],
      confidenceScore: Math.round(confidence),
      updatedAt: now - Math.floor(rnd() * 20 * 60_000),
      expiresAt: ttl ? now + ttl : undefined,
      tutorSectionId: e.tutorId,
      confirmations,
      description: e.description,
    });
  }
  return out;
}

function modelAdapter(id: ModelSource & SourceId, extra: Partial<NavigationDataAdapter> = {}): NavigationDataAdapter {
  return {
    id,
    isAvailable: (s) => s.enabledSources[id],
    isLive: () => false,
    async fetchRouteAlerts(route, ctx) {
      // sui percorsi reali i dati simulati restano spenti, salvo scelta esplicita
      if (!route.isDemo && !ctx.settings.showSimulated) return [];
      return observe(id, route);
    },
    ...extra,
  };
}

/** Densità traffico stile Google: più alta nelle ore di punta. */
function googleTrafficDelay(route: NavRoute): number {
  const h = new Date().getHours() + new Date().getMinutes() / 60;
  const rush = (h >= 7 && h <= 9.5) || (h >= 17 && h <= 19.5) ? 1 : 0;
  const rnd = seededRng(routeSeed(route) ^ 0x9e37);
  const factor = 0.04 + rush * 0.16 + rnd() * 0.08;
  return Math.round(route.durationS * factor);
}

export const wazeModel = modelAdapter('waze');
export const coyoteModel = modelAdapter('coyote');
export const radarbotModel = modelAdapter('radarbot');
export const scdbModel = modelAdapter('scdb');
export const appleModel = modelAdapter('apple', {
  async enrichRoute(route, ctx) {
    if (!route.isDemo && !ctx.settings.showSimulated) return {};
    // Apple: dettaglio corsie dove il motore di routing non le fornisce
    const steps = route.steps.map((s) => {
      if (s.lanes || !(s.type === 'off ramp' || s.type === 'fork' || s.type === 'on ramp')) return s;
      const right = (s.modifier ?? '').includes('right');
      return {
        ...s,
        lanes: right
          ? [{ indications: ['straight'], valid: false }, { indications: ['straight'], valid: false }, { indications: ['slight right'], valid: true }]
          : [{ indications: ['slight left'], valid: true }, { indications: ['straight'], valid: false }, { indications: ['straight'], valid: false }],
      };
    });
    return { steps };
  },
});
export const googleModel = modelAdapter('google', {
  async enrichRoute(route, ctx) {
    if (!route.isDemo && !ctx.settings.showSimulated) return {};
    if (route.trafficSources.includes('tomtom')) return {}; // c'è già traffico reale
    return { trafficDelayS: googleTrafficDelay(route), trafficSources: ['google'] };
  },
});
/** TomTom e HERE senza chiave: modello. Con la chiave subentrano gli adapter live. */
export const tomtomModel = modelAdapter('tomtom', {
  isAvailable: (s) => s.enabledSources.tomtom && !keyFor.tomtom(s.apiKeys.tomtom),
});
export const hereModel = modelAdapter('here', {
  isAvailable: (s) => s.enabledSources.here && !keyFor.here(s.apiKeys.here),
});
/** OSM nel demo offline: copie degli eventi mappati, così il demo funziona anche senza rete. */
export const osmDemoModel: NavigationDataAdapter = {
  id: 'osm',
  isAvailable: (s) => s.enabledSources.osm,
  isLive: () => false,
  async fetchRouteAlerts(route) {
    return route.isDemo ? observe('osm', route) : [];
  },
};
