// Modelli dati normalizzati di Drocu.
// Tutto ciò che arriva dagli adapter viene convertito in questi tipi.

export interface LatLng {
  lat: number;
  lng: number;
}

/** Identificativi delle fonti. "live" = interrogata davvero dal browser, "model" = dataset simulato. */
export type SourceId =
  | 'osm'
  | 'osrm'
  | 'ors'
  | 'nominatim'
  | 'tomtom'
  | 'here'
  | 'waze'
  | 'google'
  | 'apple'
  | 'radarbot'
  | 'coyote'
  | 'scdb'
  | 'abrp'
  | 'meteo'
  | 'user'
  | 'demo';

export type AlertCategory =
  | 'fixed_camera'
  | 'tutor_start'
  | 'tutor_end'
  | 'mobile_camera'
  | 'police_check'
  | 'red_light_camera'
  | 'ztl'
  | 'accident'
  | 'hazard'
  | 'roadwork'
  | 'congestion';

export type VehicleProfile = 'car' | 'moto' | 'truck' | 'ev';

export interface SpeedLimitByVehicle {
  car: number;
  truck?: number;
  moto?: number;
}

export interface RoadAlert {
  id: string;
  category: AlertCategory;
  coordinates: LatLng;
  /** Direzione di marcia controllata, 0-360 (0 = nord). Undefined = entrambi i sensi o ignota. */
  headingDeg?: number;
  speedLimitKmh?: SpeedLimitByVehicle;
  sources: SourceId[];
  /** 0-100 */
  confidenceScore: number;
  updatedAt: number;
  expiresAt?: number;
  description?: string;
  /** Collega tutor_start e tutor_end dello stesso tratto */
  tutorSectionId?: string;
  /** Numero di conferme utenti (stile Coyote/Waze) */
  confirmations?: number;
}

/** Avviso proiettato sul percorso attivo. */
export interface RouteAlert extends RoadAlert {
  /** Metri dall'inizio del percorso */
  distanceAlongM: number;
  /** Distanza laterale dal tracciato */
  offsetM: number;
}

export type RoadClass = 'motorway' | 'trunk' | 'primary' | 'secondary' | 'urban' | 'other';

export interface SpeedLimitSpan {
  fromM: number;
  toM: number;
  limit: SpeedLimitByVehicle;
  roadClass: RoadClass;
  source: SourceId;
}

export type ManeuverType =
  | 'depart'
  | 'turn'
  | 'continue'
  | 'merge'
  | 'on ramp'
  | 'off ramp'
  | 'fork'
  | 'roundabout'
  | 'arrive'
  | 'other';

export interface Lane {
  indications: string[];
  valid: boolean;
}

export interface RouteStep {
  distanceAlongM: number;
  type: ManeuverType;
  modifier?: string;
  roadName: string;
  instruction: string;
  lanes?: Lane[];
  exit?: number;
}

export interface NavRoute {
  id: string;
  name: string;
  provider: SourceId;
  geometry: LatLng[];
  /** distanze cumulative dei vertici (m) */
  cumulative: number[];
  distanceM: number;
  durationS: number;
  trafficDelayS: number;
  trafficSources: SourceId[];
  steps: RouteStep[];
  speedLimits: SpeedLimitSpan[];
  /** Avvisi già agganciati al percorso (dopo dedup) */
  alerts: RouteAlert[];
  /** Punteggio del meta-routing (più basso = meglio) */
  score?: number;
  isUnifiedBest?: boolean;
  ev?: EvEstimate;
  elevationGainM?: number;
  /** true solo per il tracciato dimostrativo offline */
  isDemo?: boolean;
  /** a piedi: niente autovelox né limiti */
  travelMode?: 'car' | 'foot';
}

export interface EvEstimate {
  consumptionKwh: number;
  kwhPer100: number;
  arrivalSocPct: number;
  chargers: { coordinates: LatLng; name: string; distanceAlongM: number; powerKw?: number }[];
  source: SourceId;
}

export interface GeoPosition extends LatLng {
  speedKmh: number;
  headingDeg: number | null;
  accuracyM: number;
  timestamp: number;
}

export interface SnapResult {
  point: LatLng;
  segmentIndex: number;
  distanceAlongM: number;
  offRouteM: number;
  routeBearingDeg: number;
}

export interface TutorSession {
  sectionId: string;
  startAlongM: number;
  endAlongM: number;
  startTime: number;
  limitKmh: number;
  traveledM: number;
  elapsedS: number;
  averageKmh: number;
  remainingM: number;
  /** Velocità da tenere nel resto del tratto per chiudere la media entro il limite */
  requiredKmh: number | null;
  overLimit: boolean;
}

export type SourceKind = 'live' | 'live-key' | 'model' | 'local';

export interface SourceInfo {
  id: SourceId;
  label: string;
  kind: SourceKind;
  /** Cosa porta questa fonte */
  specialty: string;
  color: string;
}

export type ThemeMode = 'day' | 'night' | 'auto';

export interface AppSettings {
  enabledSources: Record<SourceId, boolean>;
  apiKeys: { tomtom: string; here: string; ors: string };
  dedupRadiusM: number;
  maxHeadingDiffDeg: number;
  announceDistancesM: number[];
  speedToleranceKmh: number;
  offRouteThresholdM: number;
  theme: ThemeMode;
  profile: VehicleProfile;
  muted: boolean;
  voiceRate: number;
  /** pesi meta-routing */
  alertPenaltyS: number;
  evBatteryKwh: number;
  evStartSocPct: number;
  /** Dati modello (Waze, Coyote…) anche sui percorsi reali. Default: solo nel demo */
  showSimulated: boolean;
  /** auto = 3D se il telefono lo regge, altrimenti semplice */
  mapEngine: 'auto' | '3d' | 'simple';
  /** voce scelta (voiceURI di speechSynthesis), vuota = automatica */
  voiceURI: string;
  /** copilota rally nei tratti tortuosi */
  rallyMode: boolean;
  /** limiti neopatentati (primi 3 anni): 100 autostrada, 90 extraurbane principali */
  newDriver: boolean;
  /** limiti ridotti con pioggia (art. 142 CdS): 110 autostrada, 90 extraurbane principali */
  rainLimits: boolean;
  routeGoal: 'fast' | 'short' | 'eco' | 'easy' | 'safe' | 'smooth';
}

export type NavMode = 'idle' | 'gps' | 'sim';

export interface SimState {
  playing: boolean;
  playback: 1 | 2 | 5;
  targetSpeedKmh: number;
  followLimit: boolean;
  /** Con followLimit: km/h sopra (o sotto) il limite, per provare l'allarme */
  overLimitKmh: number;
}
