/**
 * "Copilota": avvisi che un navigatore normale non dà, calcolati da dati reali
 * (geometria del percorso, limiti OSM, posizione del sole, meteo Open-Meteo, aree di servizio OSM).
 */
import type { LatLng, NavRoute, VehicleProfile } from '../types/navigation';
import { angleDiff, bearing } from './geoMath';
import { limitFor, speedLimitAt } from './alertEngine';
import { HAZARD_TEXT, type WeatherPoint } from '../services/weather';

export type InsightKind = 'curve' | 'limit' | 'sun' | 'weather' | 'break' | 'night';

export interface Insight {
  id: string;
  kind: InsightKind;
  title: string;
  detail?: string;
  /** distanza dal punto (se legato a un punto del percorso) */
  distanceM?: number;
  severity: 1 | 2 | 3;
  speech?: string;
}

/* ------------------------------ curve ------------------------------ */

export interface Curve {
  alongM: number;
  radiusM: number;
  advisoryKmh: number;
}

/**
 * Trova le curve dove il limite è molto più alto della velocità a cui la curva si fa comodamente.
 * Raggio dalla variazione di direzione su ~100 m, velocità con accelerazione laterale di 2,6 m/s².
 */
export function findCurves(route: NavRoute): Curve[] {
  const g = route.geometry;
  const c = route.cumulative;
  const out: Curve[] = [];
  const maneuvers = route.steps.filter((s) => s.type !== 'continue' && s.type !== 'depart').map((s) => s.distanceAlongM);
  for (let i = 2; i < g.length - 2; i++) {
    const s = c[i + 2] - c[i - 2];
    if (s < 40 || s > 160) continue;
    const turn = angleDiff(bearing(g[i - 2], g[i]), bearing(g[i], g[i + 2]));
    if (turn < 18) continue;
    const radiusM = s / ((turn * Math.PI) / 180);
    if (radiusM > 220) continue;
    const along = c[i];
    if (maneuvers.some((m) => Math.abs(m - along) < 120)) continue; // è un incrocio, non una curva
    const limit = speedLimitAt(route, along, 'car') ?? 50;
    if (limit < 70) continue; // in città non ha senso
    const advisoryKmh = Math.floor((Math.sqrt(2.6 * radiusM) * 3.6) / 10) * 10;
    if (advisoryKmh > limit - 20 || advisoryKmh < 20) continue;
    const prev = out[out.length - 1];
    if (prev && along - prev.alongM < 200) {
      if (advisoryKmh < prev.advisoryKmh) out[out.length - 1] = { alongM: prev.alongM, radiusM, advisoryKmh };
      continue;
    }
    out.push({ alongM: along, radiusM, advisoryKmh });
  }
  return out;
}

/* ------------------------------ sole ------------------------------ */

const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

/** Posizione del sole (azimut da nord, elevazione) con le formule astronomiche semplificate NOAA. */
export function sunPosition(date: Date, p: LatLng): { azimuth: number; elevation: number } {
  const d = date.getTime() / 86400000 - 10957.5; // giorni da J2000
  const g = rad((357.529 + 0.98560028 * d) % 360);
  const q = (280.459 + 0.98564736 * d) % 360;
  const L = rad(q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g));
  const e = rad(23.439 - 0.00000036 * d);
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L));
  const dec = Math.asin(Math.sin(e) * Math.sin(L));
  const gmst = (280.46061837 + 360.98564736629 * d) % 360;
  const H = rad(gmst + p.lng) - ra;
  const lat = rad(p.lat);
  const elevation = deg(Math.asin(Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(H)));
  const azimuth = (deg(Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(lat) - Math.tan(dec) * Math.cos(lat))) + 180 + 360) % 360;
  return { azimuth, elevation };
}

/* ------------------------------ motore ------------------------------ */

export interface InsightContext {
  route: NavRoute;
  alongM: number;
  speedKmh: number;
  headingDeg: number | null;
  position: LatLng;
  profile: VehicleProfile;
  nowMs: number;
  drivingSinceMs: number | null;
  curves: Curve[];
  weather: WeatherPoint[];
  services: { alongM: number; name: string }[];
  weatherHasCloud: boolean;
}

export function computeInsights(x: InsightContext): Insight[] {
  const out: Insight[] = [];
  const { route, alongM, profile } = x;

  // curva in arrivo con velocità consigliata
  const curve = x.curves.find((cv) => cv.alongM > alongM && cv.alongM - alongM < 700);
  if (curve) {
    const d = curve.alongM - alongM;
    const tooFast = x.speedKmh > curve.advisoryKmh + 15;
    out.push({
      id: `curve-${Math.round(curve.alongM)}`,
      kind: 'curve',
      title: `Curva stretta, ${curve.advisoryKmh} km/h consigliati`,
      distanceM: d,
      severity: tooFast ? 3 : 2,
      speech: tooFast ? `Curva stretta tra ${Math.round(d / 50) * 50} metri, rallenta a ${curve.advisoryKmh}` : undefined,
    });
  }

  // limite che cambia tra poco (meglio saperlo prima del cartello)
  const curLimit = speedLimitAt(route, alongM, profile);
  const nextSpan = route.speedLimits.find((s) => s.fromM > alongM && s.fromM - alongM < 600 && limitFor(s.limit, profile) !== curLimit);
  if (nextSpan) {
    const nl = limitFor(nextSpan.limit, profile);
    if (nl && curLimit && nl < curLimit) {
      const d = nextSpan.fromM - alongM;
      out.push({
        id: `limit-${Math.round(nextSpan.fromM)}`,
        kind: 'limit',
        title: `Il limite scende a ${nl}`,
        detail: `da ${curLimit}`,
        distanceM: d,
        severity: x.speedKmh > nl + 10 ? 3 : 1,
        speech: x.speedKmh > nl + 10 ? `Tra ${Math.round(d / 50) * 50} metri il limite scende a ${nl}` : undefined,
      });
    }
  }

  // sole basso davanti: abbagliamento (solo se il cielo non è coperto)
  if (x.headingDeg !== null && !x.weatherHasCloud) {
    const sun = sunPosition(new Date(x.nowMs), x.position);
    if (sun.elevation > 0 && sun.elevation < 14 && angleDiff(sun.azimuth, x.headingDeg) < 28) {
      out.push({
        id: `sun-${Math.round(alongM / 2000)}`,
        kind: 'sun',
        title: 'Sole basso davanti a te',
        detail: 'Abbassa l’aletta, tieni più distanza',
        severity: 2,
        speech: 'Attenzione, sole basso davanti. Tieni più distanza',
      });
    }
  }

  // meteo reale nel tratto che stai per fare
  const wx = x.weather.find((w) => w.hazard && w.alongM >= alongM - 5000 && w.alongM - alongM < 60_000);
  if (wx?.hazard) {
    const d = Math.max(0, wx.alongM - alongM);
    const severe = wx.hazard === 'thunder' || wx.hazard === 'snow' || wx.hazard === 'ice' || wx.hazard === 'fog';
    out.push({
      id: `wx-${Math.round(wx.alongM)}`,
      kind: 'weather',
      title: d < 3000 ? `${HAZARD_TEXT[wx.hazard]} in zona` : `${HAZARD_TEXT[wx.hazard]} tra ${Math.round(d / 1000)} km`,
      detail: `${Math.round(wx.tempC)}° · Open-Meteo`,
      distanceM: d,
      severity: severe ? 3 : 2,
      speech: `${HAZARD_TEXT[wx.hazard]} ${d < 3000 ? 'in zona' : `tra ${Math.round(d / 1000)} chilometri`}`,
    });
  }

  // pausa: dopo 2 ore di guida, prossima area di servizio reale
  if (x.drivingSinceMs !== null && x.nowMs - x.drivingSinceMs > 2 * 3600_000) {
    const svc = x.services.find((s) => s.alongM > alongM + 300);
    out.push({
      id: `break-${Math.floor((x.nowMs - x.drivingSinceMs) / 3600_000)}`,
      kind: 'break',
      title: 'Guidi da più di 2 ore',
      detail: svc ? `${svc.name} tra ${Math.max(1, Math.round((svc.alongM - alongM) / 1000))} km` : 'Fermati alla prima area utile',
      severity: 2,
      speech: svc ? `Guidi da più di due ore. ${svc.name} tra ${Math.max(1, Math.round((svc.alongM - alongM) / 1000))} chilometri` : 'Guidi da più di due ore, fai una pausa',
    });
  }

  return out.sort((a, b) => b.severity - a.severity);
}
