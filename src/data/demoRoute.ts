import type { AlertCategory, LatLng, RouteStep, SourceId, SpeedLimitByVehicle, SpeedLimitSpan } from '../types/navigation';
import type { RawRoute } from '../adapters/types';
import { cumulativeDistances } from '../engine/geoMath';

/**
 * Tracciato demo: Firenze (Piazza della Libertà) → A1 → Barberino di Mugello.
 * Tratto urbano con varco ZTL e semaforo T-Red, viale a 70 con fisso,
 * autostrada con Tutor, cantiere con mobile segnalato da Waze + Coyote, coda finale.
 * Coordinate indicative: servono a far girare il simulatore senza rete.
 */
export const DEMO_WAYPOINTS: LatLng[] = [
  { lat: 43.7838, lng: 11.2595 },
  { lat: 43.7826, lng: 11.253 },
  { lat: 43.788, lng: 11.24 },
  { lat: 43.793, lng: 11.228 },
  { lat: 43.7985, lng: 11.215 },
  { lat: 43.804, lng: 11.203 },
  { lat: 43.8085, lng: 11.193 },
  { lat: 43.8113, lng: 11.1865 },
  { lat: 43.825, lng: 11.18 },
  { lat: 43.845, lng: 11.17 },
  { lat: 43.864, lng: 11.1645 },
  { lat: 43.889, lng: 11.178 },
  { lat: 43.91, lng: 11.19 },
  { lat: 43.93, lng: 11.201 },
  { lat: 43.965, lng: 11.219 },
  { lat: 43.996, lng: 11.239 },
];

export const DEMO_START = DEMO_WAYPOINTS[0];
export const DEMO_END = DEMO_WAYPOINTS[DEMO_WAYPOINTS.length - 1];

const cum = cumulativeDistances(DEMO_WAYPOINTS);
const URBAN_END = cum[4];
const PRIMARY_END = cum[7];
const TOTAL = cum[cum.length - 1];
const MW = PRIMARY_END; // inizio autostrada

export const DEMO_TOTAL_M = TOTAL;

const WORKS_FROM = MW + 16000;
const WORKS_TO = Math.min(TOTAL - 1500, MW + 18200);

export const DEMO_SPEED_LIMITS: SpeedLimitSpan[] = [
  { fromM: 0, toM: URBAN_END, limit: { car: 50, truck: 50 }, roadClass: 'urban', source: 'osm' },
  { fromM: URBAN_END, toM: PRIMARY_END, limit: { car: 70, truck: 60 }, roadClass: 'primary', source: 'osm' },
  { fromM: PRIMARY_END, toM: WORKS_FROM, limit: { car: 130, truck: 80 }, roadClass: 'motorway', source: 'tomtom' },
  { fromM: WORKS_FROM, toM: WORKS_TO, limit: { car: 90, truck: 60 }, roadClass: 'motorway', source: 'tomtom' },
  { fromM: WORKS_TO, toM: TOTAL + 1, limit: { car: 130, truck: 80 }, roadClass: 'motorway', source: 'tomtom' },
];

export interface TruthEvent {
  key: string;
  category: AlertCategory;
  alongM: number;
  limit?: SpeedLimitByVehicle;
  /** Fonti che "vedono" l'evento. Se assente decide la tabella di probabilità. */
  sources?: SourceId[];
  /** 180 = carreggiata opposta */
  headingOffset?: number;
  bidirectional?: boolean;
  tutorId?: string;
  description?: string;
}

export const DEMO_EVENTS: TruthEvent[] = [
  { key: 'ztl', category: 'ztl', alongM: 260, sources: ['osm', 'apple', 'scdb'], description: 'ZTL Centro Storico – varco attivo' },
  { key: 'tred', category: 'red_light_camera', alongM: 1450, sources: ['osm', 'scdb', 'radarbot'], limit: { car: 50 } },
  { key: 'fixed', category: 'fixed_camera', alongM: URBAN_END + 900, sources: ['osm', 'scdb', 'radarbot', 'tomtom'], limit: { car: 70, truck: 60 } },
  { key: 'fixed-opp', category: 'fixed_camera', alongM: URBAN_END + 1700, sources: ['scdb', 'radarbot'], headingOffset: 180, limit: { car: 70 }, description: 'Carreggiata opposta: non deve suonare' },
  { key: 'tutor-s', category: 'tutor_start', alongM: MW + 2500, sources: ['scdb', 'radarbot', 'coyote', 'tomtom', 'waze'], limit: { car: 130, truck: 80 }, tutorId: 'demo-tutor-a1' },
  { key: 'tutor-e', category: 'tutor_end', alongM: MW + 13500, sources: ['scdb', 'radarbot', 'coyote', 'tomtom', 'waze'], limit: { car: 130, truck: 80 }, tutorId: 'demo-tutor-a1' },
  { key: 'works', category: 'roadwork', alongM: WORKS_FROM, sources: ['here', 'tomtom', 'google', 'waze'], limit: { car: 90, truck: 60 }, description: 'Cantiere, corsia destra chiusa' },
  { key: 'mobile', category: 'mobile_camera', alongM: WORKS_FROM + 900, sources: ['waze', 'coyote'], limit: { car: 90, truck: 60 } },
  { key: 'hazard', category: 'hazard', alongM: Math.min(TOTAL - 2600, WORKS_TO + 900), sources: ['waze'], description: 'Oggetto sulla carreggiata' },
  { key: 'queue', category: 'congestion', alongM: TOTAL - 1600, sources: ['google', 'tomtom', 'waze'], description: 'Coda in uscita' },
  { key: 'police', category: 'police_check', alongM: TOTAL - 500, sources: ['waze'] },
];

const step = (distanceAlongM: number, s: Omit<RouteStep, 'distanceAlongM'>): RouteStep => ({ distanceAlongM, ...s });

export function demoRawRoute(): RawRoute {
  return {
    provider: 'demo',
    isDemo: true,
    name: 'Demo Firenze → A1 Barberino',
    geometry: DEMO_WAYPOINTS,
    distanceM: TOTAL,
    durationS: URBAN_END / (32 / 3.6) + (PRIMARY_END - URBAN_END) / (60 / 3.6) + (TOTAL - PRIMARY_END) / (115 / 3.6),
    trafficDelayS: 240,
    steps: [
      step(0, { type: 'depart', roadName: 'Piazza della Libertà', instruction: 'Parti su Piazza della Libertà' }),
      step(cum[1], { type: 'turn', modifier: 'right', roadName: 'Viale Fratelli Rosselli', instruction: 'Svolta a destra su Viale Fratelli Rosselli' }),
      step(cum[4], { type: 'continue', modifier: 'straight', roadName: 'Viale XI Agosto', instruction: 'Prosegui su Viale XI Agosto' }),
      step(cum[7], {
        type: 'on ramp',
        modifier: 'slight right',
        roadName: 'A1 Milano',
        instruction: 'Prendi la rampa per A1 direzione Bologna',
        lanes: [
          { indications: ['straight'], valid: false },
          { indications: ['straight'], valid: false },
          { indications: ['slight right'], valid: true },
        ],
      }),
      step(TOTAL - 900, {
        type: 'off ramp',
        modifier: 'slight right',
        roadName: 'Barberino di Mugello',
        instruction: "Prendi l'uscita Barberino di Mugello",
        lanes: [
          { indications: ['straight'], valid: false },
          { indications: ['straight', 'slight right'], valid: true },
        ],
      }),
      step(TOTAL, { type: 'arrive', roadName: '', instruction: 'Sei arrivato a destinazione' }),
    ],
    segmentSpeeds: [
      { fromM: 0, toM: URBAN_END, kmh: 30 },
      { fromM: URBAN_END, toM: PRIMARY_END, kmh: 60 },
      { fromM: PRIMARY_END, toM: TOTAL, kmh: 115, ref: 'A1' },
    ],
  };
}
