import { computed, effect, signal } from '@preact/signals';
import type { Advice } from '../core/refuel.ts';
import type { Warning } from '../data/bundle.ts';
import type { Fix, Route, RouteAlert, Settings } from '../core/types.ts';
import type { View, Weather } from '../core/guide.ts';
import type { TutorView } from '../core/alerts.ts';
import { sun } from '../core/sun.ts';
import { local, store } from '../data/net.ts';
import type { Place } from '../data/routing.ts';
import type { Poi } from '../data/bundle.ts';
import type { Gps } from './device.ts';
import type { Craft } from '../data/sky.ts';

export const DEFAULTS: Settings = {
  vehicle: 'car', fuel: 'benzina', consumption: 6.2, battery: 60, charge: 90, goal: 'fast',
  avoid: { tolls: false, highways: false, ferries: false, ztl: true }, newDriver: false, rainLimits: true,
  tolerance: 5, overspeedBeep: true, lead: 1, rally: false, muted: false, voice: 'sara', rate: 1.05, loud: true, theme: 'auto', look: 'neon', northUp: false, view3d: true, planes: true, pace: 5, noStairs: false, relief: false, keys: { tomtom: '', here: '', fly: '' },
};

function initial(): Settings {
  const v = local.get<Partial<Settings> | null>('drocu2.settings', null);
  if (v) return { ...DEFAULTS, ...v, voice: !v.voice || /riccardo|alice/i.test(v.voice) ? 'sara' : v.voice, avoid: { ...DEFAULTS.avoid, ...v.avoid }, keys: { ...DEFAULTS.keys, ...v.keys } };
  // prima apertura dopo la versione 1: si tengono chiavi e scelte
  const o = local.get<{ apiKeys?: { tomtom?: string; here?: string }; profile?: Settings['vehicle']; newDriver?: boolean; rainLimits?: boolean; rallyMode?: boolean; muted?: boolean; voiceURI?: string; speedToleranceKmh?: number; routeGoal?: Settings['goal']; evBatteryKwh?: number }>('drocu.settings.v1', {});
  return {
    ...DEFAULTS, vehicle: o.profile ?? 'car', consumption: o.profile === 'ev' ? 17 : 6.2, newDriver: !!o.newDriver, rainLimits: o.rainLimits ?? true, rally: !!o.rallyMode, muted: !!o.muted, voice: 'sara',
    tolerance: Math.min(15, o.speedToleranceKmh ?? 5), goal: o.routeGoal ?? 'fast', battery: o.evBatteryKwh ?? 60, keys: { tomtom: o.apiKeys?.tomtom ?? '', here: o.apiKeys?.here ?? '', fly: '' },
  };
}

export const settings = signal<Settings>(initial());
export const set = (p: Partial<Settings>) => (settings.value = { ...settings.value, ...p });
effect(() => local.set('drocu2.settings', settings.value));

export type Mode = 'home' | 'plan' | 'drive' | 'sim';
export const mode = signal<Mode>('home');
export const driving = computed(() => mode.value === 'drive' || mode.value === 'sim');

export const gps = signal<Gps>('off');
export const fix = signal<Fix | null>(null);
export const compassDeg = signal<number | null>(null);
export const neon = computed(() => settings.value.look === 'neon');
export const online = signal(typeof navigator === 'undefined' || navigator.onLine !== false);

export interface Trip { from: Place | null; to: Place; stops: Place[]; foot?: boolean }
export const trip = signal<Trip | null>(null);
export const routes = signal<Route[]>([]);
export const activeId = signal('');
export const active = computed(() => routes.value.find((r) => r.id === activeId.value) ?? null);
export const planning = signal(false);
export const more = signal(false);
export const problem = signal('');
export const weather = signal<Weather[]>([]);
/** ora di partenza scelta: 0 = adesso, altrimenti tra quante ore */
export const departIn = signal(0);
/** ore da aspettare per trovare la strada messa meglio, null se non serve */
export const later = signal<number | null>(null);
/** €/litro (o €/kg) di riferimento, null finché non si sa */
export const price = signal<number | null>(null);

export const view = signal<View | null>(null);
export const rerouting = signal(false);
export const pois = signal<Poi[]>([]);
/** punto toccato a lungo sulla mappa */
export const pin = signal<Place | null>(null);

export interface Free { kmh: number; limit: number | null; guess: boolean; over: boolean; road: string; cls: View['cls']; ahead: RouteAlert[]; tutor: TutorView | null; ask: RouteAlert | null; loading: boolean }
export const free = signal<Free | null>(null);

/** altitudine (m) e temperatura (°C) dove sei adesso */
export const here = signal<{ alt: number | null; temp: number | null }>({ alt: null, temp: null });
/** allerta della Protezione Civile sul percorso */
export const warning = signal<Warning | null>(null);

/** dove conviene fare il pieno: sul percorso, o qui vicino se non c'è una meta */
export const fill = signal<(Advice<Poi> & { near: Poi[] }) | null>(null);

/** ultima volta che si sono cercati incidenti e code */
export const liveAt = signal(0);

/* ---- mappe dal vivo ---- */
export type Layer = 'rain' | 'clouds' | 'temp' | 'wind' | 'road' | 'warn' | 'traffic' | 'sky';
export interface Frame { t: number; /** fotogramma radar vero; assente = previsione */ radar?: string }
export const maps = signal<Layer | null>(null);
export const frames = signal<Frame[]>([]);
export const frame = signal(0);
export const mapsNote = signal('');

/** aerei ed elicotteri vicini */
export const craft = signal<Craft[]>([]);
export const craftNote = signal('');
export const plane = signal<string | null>(null);

export const follow = signal(true);
/** quale mappa sta girando, e perché se è quella di riserva */
export const engine = signal('');
export const toast = signal('');
let tt = 0;
export function notify(text: string) {
  toast.value = text;
  clearTimeout(tt);
  tt = setTimeout(() => (toast.value = ''), 3200) as unknown as number;
}

export interface Sim { play: boolean; x: 1 | 2 | 5 | 10; over: number }
export const sim = signal<Sim>({ play: true, x: 2, over: 0 });

export interface Parked { at: { lat: number; lng: number }; t: number; label: string; acc?: number; /** false = l'ha capito Drocu, da confermare */ sure?: boolean; note?: string; photo?: boolean; /** scadenza della sosta */ until?: number }
const oldPark = local.get<{ coordinates: Parked['at']; time: number; label: string } | null>('drocu.parked.v1', null);
const park0 = local.get<Parked | null>('drocu2.parked', null) ?? (oldPark?.coordinates ? { at: oldPark.coordinates, t: oldPark.time, label: oldPark.label } : null);
export const parked = signal<Parked | null>(park0 && Date.now() - park0.t < 15 * 864e5 ? park0 : null);
export function setParked(p: Parked | null) {
  if (parked.peek()?.photo && !p?.photo) void store('auto', null);
  parked.value = p;
  local.set('drocu2.parked', p);
  if (!p) local.set('drocu.parked.v1', null);
}
export const editParked = (p: Partial<Parked>) => parked.value && setParked({ ...parked.value, ...p });
/** hai lasciato l'auto prima della meta: il resto si fa a piedi */
export const onward = signal<Place | null>(null);
/** il percorso di adesso porta all'auto */
export const toCar = computed(() => !!trip.value?.foot && !!parked.value && trip.value.to.at.lat === parked.value.at.lat && trip.value.to.at.lng === parked.value.at.lng);

export interface Log { t: number; to: string; km: number; min: number; avg: number; max: number }
export const logbook = signal<Log[]>(local.get<Log[]>('drocu2.log', []));
export const lastTrip = signal<Log | null>(null);
export function addLog(l: Log) {
  logbook.value = [l, ...logbook.value].slice(0, 100);
  local.set('drocu2.log', logbook.value);
}

/** Notte vera, dal sole dove ti trovi. */
const tick = signal(0);
if (typeof window !== 'undefined') {
  setInterval(() => tick.value++, 60_000);
  addEventListener('online', () => (online.value = true));
  addEventListener('offline', () => (online.value = false));
}
export const night = computed(() => {
  void tick.value;
  if (settings.value.look === 'neon') return true;
  const t = settings.value.theme;
  if (t !== 'auto') return t === 'night';
  const p = fix.peek() ?? { lat: 42.5, lng: 12.5 };
  return sun(Date.now(), p).el < -1;
});
