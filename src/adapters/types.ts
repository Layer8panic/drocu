import type {
  AppSettings,
  EvEstimate,
  LatLng,
  NavRoute,
  RoadAlert,
  RouteStep,
  SourceId,
  SpeedLimitSpan,
} from '../types/navigation';

export interface AdapterContext {
  settings: AppSettings;
  signal?: AbortSignal;
}

/** Percorso grezzo come esce da un motore di routing, prima dell'arricchimento. */
export interface RawRoute {
  provider: SourceId;
  name: string;
  geometry: LatLng[];
  distanceM: number;
  durationS: number;
  trafficDelayS?: number;
  steps: RouteStep[];
  /** velocità medie per tratto, servono a stimare i limiti quando OSM non ha il dato */
  segmentSpeeds?: { fromM: number; toM: number; kmh: number; ref?: string }[];
  isDemo?: boolean;
  travelMode?: 'car' | 'foot';
}

export interface RouteEnrichment {
  trafficDelayS?: number;
  trafficSources?: SourceId[];
  ev?: EvEstimate;
  elevationGainM?: number;
  steps?: RouteStep[];
}

export interface GeocodeResult {
  label: string;
  coordinates: LatLng;
}

/**
 * Interfaccia comune di tutte le fonti.
 * Ogni metodo è opzionale: un adapter implementa solo ciò in cui è specializzato.
 */
export interface NavigationDataAdapter {
  id: SourceId;
  /** true se l'adapter può lavorare con le impostazioni correnti (es. chiave presente) */
  isAvailable(settings: AppSettings): boolean;
  /** true se in questo momento i dati sono reali (non simulati) */
  isLive(settings: AppSettings): boolean;
  fetchRoutes?(from: LatLng, to: LatLng, ctx: AdapterContext): Promise<RawRoute[]>;
  /** Avvisi nella zona coperta dai percorsi (chiamato una volta per tutti i percorsi) */
  fetchAreaAlerts?(routes: NavRoute[], ctx: AdapterContext): Promise<RoadAlert[]>;
  /** Avvisi specifici di un percorso (adapter modello) */
  fetchRouteAlerts?(route: NavRoute, ctx: AdapterContext): Promise<RoadAlert[]>;
  fetchSpeedLimits?(route: NavRoute, ctx: AdapterContext): Promise<SpeedLimitSpan[]>;
  enrichRoute?(route: NavRoute, ctx: AdapterContext): Promise<RouteEnrichment>;
  geocode?(query: string, ctx: AdapterContext): Promise<GeocodeResult[]>;
}

export class AdapterError extends Error {
  constructor(
    public source: SourceId,
    message: string,
    public kind: 'cors' | 'rate-limit' | 'timeout' | 'http' | 'auth' | 'parse' = 'http',
  ) {
    super(message);
  }
}
