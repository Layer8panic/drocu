import type { NavRoute } from '../types/navigation';
import { pointAlong } from '../engine/geoMath';
import { fetchJson } from '../adapters/http';

/**
 * Meteo reale lungo il percorso, all'ora in cui ci passerai (Open-Meteo: gratis, senza chiave).
 * Ogni ~20 km si prende la previsione oraria del punto e si guarda l'ora di passaggio stimata.
 */

export type WeatherHazard = 'thunder' | 'snow' | 'ice' | 'fog' | 'heavy_rain' | 'rain' | 'wind';

export interface WeatherPoint {
  alongM: number;
  etaMs: number;
  tempC: number;
  precipMm: number;
  code: number;
  visibilityM: number;
  gustKmh: number;
  hazard: WeatherHazard | null;
  place?: string;
}

interface OpenMeteoLoc {
  utc_offset_seconds: number;
  hourly: {
    time: string[];
    temperature_2m: number[];
    precipitation: number[];
    weather_code: number[];
    visibility: number[];
    wind_gusts_10m: number[];
  };
}

export const HAZARD_TEXT: Record<WeatherHazard, string> = {
  thunder: 'Temporale',
  snow: 'Neve',
  ice: 'Rischio ghiaccio',
  fog: 'Nebbia',
  heavy_rain: 'Pioggia forte',
  rain: 'Pioggia',
  wind: 'Vento forte',
};

function classify(code: number, precip: number, temp: number, vis: number, gust: number): WeatherHazard | null {
  if (code >= 95) return 'thunder';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
  if (code === 56 || code === 57 || code === 66 || code === 67 || (temp <= 1 && precip > 0)) return 'ice';
  if (code === 45 || code === 48 || vis < 800) return 'fog';
  if (precip >= 4 || code === 65 || code === 82) return 'heavy_rain';
  if (gust >= 65) return 'wind';
  if (precip >= 0.6 || (code >= 61 && code <= 63) || code === 80 || code === 81) return 'rain';
  return null;
}

export async function routeWeather(route: NavRoute, departMs: number, signal?: AbortSignal): Promise<WeatherPoint[]> {
  const total = route.distanceM;
  const step = Math.max(15_000, total / 10);
  const samples: { alongM: number; lat: number; lng: number }[] = [];
  for (let d = 0; d <= total; d += step) {
    const { point } = pointAlong(route.geometry, route.cumulative, d);
    samples.push({ alongM: d, ...point });
  }
  const last = route.geometry[route.geometry.length - 1];
  if (total - samples[samples.length - 1].alongM > 3000) samples.push({ alongM: total, ...last });

  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${samples.map((s) => s.lat.toFixed(3)).join(',')}` +
    `&longitude=${samples.map((s) => s.lng.toFixed(3)).join(',')}` +
    `&hourly=temperature_2m,precipitation,weather_code,visibility,wind_gusts_10m&forecast_days=2&timezone=auto`;
  const raw = await fetchJson<OpenMeteoLoc | OpenMeteoLoc[]>(url, { source: 'meteo', signal, timeoutMs: 12000, cacheTtlMs: 15 * 60_000 });
  const locs = Array.isArray(raw) ? raw : [raw];
  const totalS = route.durationS + route.trafficDelayS;

  return samples.map((s, i) => {
    const loc = locs[i];
    const etaMs = departMs + (route.distanceM > 0 ? (totalS * s.alongM) / route.distanceM : 0) * 1000;
    const times = loc.hourly.time.map((t) => Date.parse(`${t}:00Z`) - loc.utc_offset_seconds * 1000);
    let k = times.findIndex((t) => t + 3600_000 > etaMs);
    if (k < 0) k = times.length - 1;
    const h = loc.hourly;
    const tempC = h.temperature_2m[k];
    const precipMm = h.precipitation[k];
    const code = h.weather_code[k];
    const visibilityM = h.visibility[k];
    const gustKmh = h.wind_gusts_10m[k];
    return { alongM: s.alongM, etaMs, tempC, precipMm, code, visibilityM, gustKmh, hazard: classify(code, precipMm, tempC, visibilityM, gustKmh) };
  });
}

/** Riassunto per la card del percorso. */
export function weatherSummary(points: WeatherPoint[]): string | null {
  const bad = points.filter((p) => p.hazard);
  if (!bad.length) {
    const t = points.map((p) => p.tempC);
    return points.length ? `Meteo buono · ${Math.round(Math.min(...t))}–${Math.round(Math.max(...t))}°` : null;
  }
  const first = bad[0];
  const at = new Date(first.etaMs).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
  return `${HAZARD_TEXT[first.hazard!]} dal km ${Math.round(first.alongM / 1000)} (verso le ${at})`;
}
