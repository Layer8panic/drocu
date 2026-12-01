import type { AppSettings, LatLng, NavRoute, RoadAlert, SourceId } from '../types/navigation';
import { dedupeAlerts, projectAlertsOnRoute } from '../engine/alertEngine';
import { buildNavRoute, mergeSpeedLimits, rankRoutes, similarRoutes } from '../engine/metaRouter';
import { densify, haversine } from '../engine/geoMath';
import { DEMO_END, DEMO_SPEED_LIMITS, DEMO_START, demoRawRoute } from '../data/demoRoute';
import { osrmAdapter } from './osrmAdapter';
import { nominatimAdapter } from './nominatimAdapter';
import { overpassAdapter } from './overpassAdapter';
import { hereLiveAdapter, orsAdapter, tomtomLiveAdapter } from './liveKeyAdapters';
import {
  appleModel, coyoteModel, googleModel, hereModel, osmDemoModel, radarbotModel, scdbModel, tomtomModel, wazeModel,
} from './modelAdapters';
import { abrpModel } from './abrpAdapter';
import { localReportsAdapter } from './localReportsAdapter';
import { AdapterError, type AdapterContext, type NavigationDataAdapter, type RawRoute } from './types';

export { nominatimAdapter };

export const ROUTERS: NavigationDataAdapter[] = [tomtomLiveAdapter, osrmAdapter, orsAdapter];
export const AREA_ALERT_ADAPTERS: NavigationDataAdapter[] = [overpassAdapter, tomtomLiveAdapter, hereLiveAdapter, localReportsAdapter];
export const ROUTE_ALERT_ADAPTERS: NavigationDataAdapter[] = [
  wazeModel, coyoteModel, radarbotModel, scdbModel, tomtomModel, hereModel, googleModel, appleModel, osmDemoModel,
];
export const ENRICHERS: NavigationDataAdapter[] = [googleModel, appleModel, abrpModel];

export type SourceState = 'live' | 'model' | 'error' | 'off' | 'idle';

export interface SourceStatus {
  id: SourceId;
  state: SourceState;
  message?: string;
  count?: number;
}

export type StatusMap = Partial<Record<SourceId, SourceStatus>>;

function setStatus(map: StatusMap, id: SourceId, s: Omit<SourceStatus, 'id'>) {
  const prev = map[id];
  // un errore live non deve essere coperto da un "model" della stessa fonte
  if (prev?.state === 'error' && s.state === 'model') return;
  if (prev?.state === 'live' && s.state === 'model') return;
  map[id] = { id, ...s, count: (prev?.count ?? 0) + (s.count ?? 0) };
}

function errMsg(e: unknown): string {
  if (e instanceof AdapterError) return e.message;
  return e instanceof Error ? e.message : String(e);
}

export function isDemoTrip(from: LatLng, to: LatLng): boolean {
  return haversine(from, DEMO_START) < 1500 && haversine(to, DEMO_END) < 3000;
}

function straightLineRoute(from: LatLng, to: LatLng): RawRoute {
  const d = haversine(from, to);
  return {
    provider: 'demo',
    name: 'Linea d’aria (routing non disponibile)',
    geometry: densify([from, to], 200),
    distanceM: d * 1.25,
    durationS: (d * 1.25) / (60 / 3.6),
    steps: [
      { distanceAlongM: 0, type: 'depart', roadName: '', instruction: 'Routing non disponibile: segui la direzione' },
      { distanceAlongM: d, type: 'arrive', roadName: '', instruction: 'Destinazione' },
    ],
  };
}

export interface PlanResult {
  routes: NavRoute[];
  status: StatusMap;
  warnings: string[];
}

/** Avvisi di tutte le fonti per un percorso: fonde, deduplica e proietta. */
export async function collectAlertsForRoute(
  route: NavRoute,
  areaAlerts: RoadAlert[],
  ctx: AdapterContext,
  status: StatusMap,
): Promise<NavRoute> {
  const s = ctx.settings;
  const lists = await Promise.all(
    ROUTE_ALERT_ADAPTERS.filter((a) => a.isAvailable(s) && a.fetchRouteAlerts).map(async (a) => {
      try {
        const list = await a.fetchRouteAlerts!(route, ctx);
        if (list.length || a.id !== 'osm') setStatus(status, a.id, { state: 'model', count: list.length });
        return list;
      } catch (e) {
        setStatus(status, a.id, { state: 'error', message: errMsg(e) });
        return [];
      }
    }),
  );
  const all = [...areaAlerts, ...lists.flat()];
  const merged = dedupeAlerts(all, { radiusM: s.dedupRadiusM, maxHeadingDiffDeg: s.maxHeadingDiffDeg });
  return { ...route, alerts: projectAlertsOnRoute(merged, route) };
}

export async function enrich(route: NavRoute, ctx: AdapterContext): Promise<NavRoute> {
  let r = route;
  for (const a of ENRICHERS) {
    if (!a.isAvailable(ctx.settings) || !a.enrichRoute) continue;
    try {
      const e = await a.enrichRoute(r, ctx);
      r = {
        ...r,
        trafficDelayS: e.trafficDelayS ?? r.trafficDelayS,
        trafficSources: e.trafficSources ? Array.from(new Set([...r.trafficSources, ...e.trafficSources])) : r.trafficSources,
        ev: e.ev ?? r.ev,
        elevationGainM: e.elevationGainM ?? r.elevationGainM,
        steps: e.steps ?? r.steps,
      };
    } catch {
      /* un arricchimento mancato non blocca il percorso */
    }
  }
  return r;
}

export async function fetchAreaAlerts(routes: NavRoute[], ctx: AdapterContext, status: StatusMap): Promise<RoadAlert[]> {
  const s = ctx.settings;
  const isDemo = routes.every((r) => r.isDemo);
  const res = await Promise.all(
    AREA_ALERT_ADAPTERS.filter((a) => a.isAvailable(s) && a.fetchAreaAlerts)
      // il demo resta deterministico e offline: solo le segnalazioni utente
      .filter((a) => !isDemo || a.id === 'user')
      .map(async (a) => {
        try {
          const list = await a.fetchAreaAlerts!(routes, ctx);
          setStatus(status, a.id, { state: a.id === 'user' ? 'live' : 'live', count: list.length });
          return list;
        } catch (e) {
          setStatus(status, a.id, { state: 'error', message: `${errMsg(e)} → uso i dati di riserva` });
          return [];
        }
      }),
  );
  return res.flat();
}

/** Meta-routing completo: alternative da più motori, avvisi da tutte le fonti, ranking. */
export async function planRoutes(
  from: LatLng,
  to: LatLng,
  settings: AppSettings,
  signal?: AbortSignal,
  opts: { demo?: boolean } = {},
): Promise<PlanResult> {
  const ctx: AdapterContext = { settings, signal };
  const status: StatusMap = {};
  const warnings: string[] = [];
  let raws: RawRoute[] = [];

  if (opts.demo) {
    raws = [demoRawRoute()];
    setStatus(status, 'demo', { state: 'model' });
  } else {
    const results = await Promise.all(
      ROUTERS.filter((r) => r.isAvailable(settings) && r.fetchRoutes).map(async (r) => {
        try {
          const list = await r.fetchRoutes!(from, to, ctx);
          setStatus(status, r.id, { state: 'live', count: list.length });
          return list;
        } catch (e) {
          setStatus(status, r.id, { state: 'error', message: errMsg(e) });
          return [];
        }
      }),
    );
    raws = results.flat();
    if (!raws.length) {
      warnings.push('Nessun motore di routing raggiungibile: mostro la linea d’aria. Riprova tra poco o usa il demo.');
      raws = [straightLineRoute(from, to)];
    }
  }

  // costruisci e togli i doppioni (stesso tracciato da motori diversi)
  let routes: NavRoute[] = [];
  for (const raw of raws) {
    const r = buildNavRoute(raw);
    if (raw.isDemo) r.speedLimits = DEMO_SPEED_LIMITS;
    const twin = routes.find((x) => similarRoutes(x, r));
    if (twin) {
      // tieni il traffico reale se uno dei due lo ha
      if (r.trafficSources.length && !twin.trafficSources.length) {
        twin.trafficDelayS = r.trafficDelayS;
        twin.trafficSources = r.trafficSources;
      }
      continue;
    }
    routes.push(r);
  }
  routes = routes.slice(0, 4);

  const area = await fetchAreaAlerts(routes, ctx, status);
  routes = await Promise.all(routes.map((r) => collectAlertsForRoute(r, area, ctx, status)));
  routes = await Promise.all(routes.map((r) => enrich(r, ctx)));
  for (const r of routes) for (const t of r.trafficSources) if (t !== 'demo') setStatus(status, t, { state: t === 'google' ? 'model' : 'live' });

  routes = rankRoutes(routes, { alertPenaltyS: settings.alertPenaltyS });
  return { routes, status, warnings };
}

/** Limiti reali OSM per il percorso attivo (caricati in background). */
export async function loadSpeedLimits(route: NavRoute, settings: AppSettings, signal?: AbortSignal): Promise<NavRoute> {
  if (route.isDemo || !overpassAdapter.isAvailable(settings)) return route;
  const spans = await overpassAdapter.fetchSpeedLimits!(route, { settings, signal });
  return { ...route, speedLimits: mergeSpeedLimits(route.speedLimits, spans) };
}

/** Aggiornamento periodico degli avvisi durante la guida. */
export async function refreshRouteAlerts(route: NavRoute, settings: AppSettings, signal?: AbortSignal): Promise<{ route: NavRoute; status: StatusMap }> {
  const ctx: AdapterContext = { settings, signal };
  const status: StatusMap = {};
  const area = await fetchAreaAlerts([route], ctx, status);
  const r = await collectAlertsForRoute(route, area, ctx, status);
  return { route: r, status };
}
