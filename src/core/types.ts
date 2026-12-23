export interface LL { lat: number; lng: number }

export type RoadClass = 'motorway' | 'trunk' | 'primary' | 'secondary' | 'urban';
export type Vehicle = 'car' | 'moto' | 'truck' | 'ev';

export type Cat =
  | 'fixed_camera' | 'mobile_camera' | 'tutor_start' | 'tutor_end' | 'red_light_camera' | 'police_check'
  | 'ztl' | 'accident' | 'hazard' | 'roadwork' | 'congestion';

export type Source = 'osm' | 'tomtom' | 'here' | 'user' | 'demo';

export interface Alert {
  id: string;
  cat: Cat;
  at: LL;
  /** direzione di marcia controllata; assente = sconosciuta */
  heading?: number;
  limit?: number;
  sources: Source[];
  updated: number;
  expires?: number;
  note?: string;
  section?: string;
}
export interface RouteAlert extends Alert { along: number }

/** Tratto di strada con caratteristiche costanti, in metri dall'inizio del percorso. */
export interface Span {
  from: number;
  to: number;
  limit: number | null;
  /** true = nessun dato in mappa, limite dedotto dal tipo di strada */
  guess: boolean;
  cls: RoadClass;
  name?: string;
  tunnel?: boolean;
  rough?: boolean;
}

export type StepKind = 'depart' | 'arrive' | 'via' | 'cont' | 'turn' | 'keep' | 'ramp' | 'exit' | 'merge' | 'round' | 'ferry' | 'stairs' | 'escalator' | 'lift';
export type Dir = 'left' | 'right' | 'straight' | 'uturn';
export interface Lane { dirs: string[]; on: boolean }

export interface Step {
  along: number;
  /** secondi dalla partenza */
  t: number;
  kind: StepKind;
  dir: Dir;
  /** 0 leggera, 1 normale, 2 stretta */
  force: 0 | 1 | 2;
  road: string;
  ref?: string;
  toward?: string;
  exit?: number;
  /** angolo tra entrata e uscita della rotonda, positivo = destra */
  angle?: number;
  lanes?: Lane[];
  /** si resta sulla strada dove si è già */
  stay?: boolean;
}

export interface Route {
  id: string;
  engine: 'valhalla' | 'osrm' | 'tomtom' | 'demo';
  name: string;
  pts: LL[];
  cum: number[];
  dist: number;
  /** durata senza traffico, in secondi */
  time: number;
  /** ritardo da traffico reale; null = nessun dato */
  delay: number | null;
  steps: Step[];
  spans: Span[];
  spansReal: boolean;
  alerts: RouteAlert[];
  toll: boolean;
  ferry: boolean;
  foot: boolean;
  /** nomi delle ZTL attraversate */
  ztl: string[];
  climb?: number;
}

export interface Fix extends LL {
  /** m/s */
  speed: number;
  heading: number | null;
  acc: number;
  t: number;
  /** metri, dal GPS */
  alt?: number;
  altAcc?: number;
  /** posizione stimata (galleria, segnale perso) */
  guess?: boolean;
}

export interface Settings {
  vehicle: Vehicle;
  fuel: 'benzina' | 'gasolio' | 'gpl' | 'metano';
  /** litri per 100 km (kg per il metano) */
  consumption: number;
  battery: number;
  charge: number;
  goal: Goal;
  avoid: { tolls: boolean; highways: boolean; ferries: boolean; ztl: boolean };
  newDriver: boolean;
  rainLimits: boolean;
  tolerance: number;
  overspeedBeep: boolean;
  /** anticipo degli avvisi */
  lead: 0.7 | 1 | 1.4;
  rally: boolean;
  muted: boolean;
  voice: string;
  rate: number;
  /** parla anche col telefono in silenzioso */
  loud: boolean;
  theme: 'auto' | 'day' | 'night';
  look: 'neon' | 'classic';
  northUp: boolean;
  view3d: boolean;
  keys: { tomtom: string; here: string; fly: string };
  /** aerei ed elicotteri vicini sulla mappa */
  planes: boolean;
  /** passo a piedi, km/h */
  pace: 4 | 5 | 6;
  noStairs: boolean;
  /** rilievo vero del terreno */
  relief: boolean;
}
export type Goal = 'fast' | 'short' | 'eco' | 'easy' | 'safe' | 'smooth';
