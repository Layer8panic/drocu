import type { LL, Route } from '../core/types.ts';
import type { Weather } from '../core/guide.ts';
import { timeAt, WX } from '../core/guide.ts';
import { pointAt } from '../core/geo.ts';
import { clock } from '../core/format.ts';
import { crosswind, surface, SURFACE } from '../core/road.ts';
import type { Hour } from '../core/road.ts';
import { json } from './net.ts';

export function kindOf(code: number, rain: number, temp: number, vis: number, gust: number): Weather['kind'] {
  if (code >= 95) return 'thunder';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
  if ([56, 57, 66, 67].includes(code) || (temp <= 1 && rain > 0)) return 'ice';
  if (code === 45 || code === 48 || vis < 800) return 'fog';
  if (rain >= 4 || code === 65 || code === 82) return 'downpour';
  if (gust >= 65) return 'wind';
  if (rain >= 0.5 || [61, 63, 80, 81].includes(code)) return 'rain';
  return null;
}

const VARS = 'temperature_2m,soil_temperature_0cm,dew_point_2m,precipitation,snowfall,shortwave_radiation,wind_speed_10m,wind_gusts_10m,wind_direction_10m,weather_code,visibility';
interface Loc { hourly: Record<string, (number | null)[]> & { time: number[] } }
/** Previsione oraria (Open-Meteo): 8 ore passate, per sapere quanta acqua è rimasta a terra, e 30 future. */
export async function hours(pts: LL[], signal?: AbortSignal): Promise<Hour[][]> {
  const raw = await json<Loc | Loc[]>(
    `https://api.open-meteo.com/v1/forecast?latitude=${pts.map((x) => x.lat.toFixed(3)).join(',')}&longitude=${pts.map((x) => x.lng.toFixed(3)).join(',')}&hourly=${VARS}&past_hours=8&forecast_hours=30&timeformat=unixtime&timezone=GMT`,
    { signal },
  );
  return (Array.isArray(raw) ? raw : [raw]).map(({ hourly: h }) => h.time.map((t, i) => {
    const v = (k: string, d = 0) => h[k]?.[i] ?? d, temp = v('temperature_2m');
    return { t: t * 1000, temp, road: v('soil_temperature_0cm', temp - 1), dew: v('dew_point_2m', -20), rain: v('precipitation'), snow: v('snowfall'), sun: v('shortwave_radiation'), wind: v('wind_speed_10m'), gust: v('wind_gusts_10m'), dir: v('wind_direction_10m'), code: v('weather_code'), vis: v('visibility', 9e4) };
  }));
}

interface Met { properties: { timeseries: { time: string; data: { instant: { details: { air_temperature: number; wind_speed: number; wind_from_direction?: number; dew_point_temperature?: number } }; next_1_hours?: { summary: { symbol_code: string }; details: { precipitation_amount: number } } } }[] } }
/** Istituto meteorologico norvegese: copre l'Italia, si usa quando Open-Meteo è saturo. La prima riga è l'ora corrente. */
export async function metNo(p: LL, alt: number | null, signal?: AbortSignal): Promise<Hour[]> {
  const r = await json<Met>(`https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=${p.lat.toFixed(3)}&lon=${p.lng.toFixed(3)}${alt === null ? '' : `&altitude=${Math.round(alt)}`}`, { signal, ms: 9000 });
  return r.properties.timeseries.filter((x) => Date.parse(x.time) > Date.now() - 36e5).slice(0, 30).map(({ time, data: { instant: { details: d }, next_1_hours: n } }) => {
    const s = n?.summary.symbol_code ?? '', rain = n?.details.precipitation_amount ?? 0, wind = d.wind_speed * 3.6;
    const code = /thunder/.test(s) ? 95 : /snow|sleet/.test(s) ? 73 : /fog/.test(s) ? 45 : /heavyrain/.test(s) ? 65 : rain >= 0.5 ? 61 : /cloudy/.test(s) ? 3 : 0;
    return { t: Date.parse(time), temp: d.air_temperature, road: d.air_temperature - 1, dew: d.dew_point_temperature ?? -20, rain, snow: code === 73 ? rain : 0, sun: 0, wind, gust: wind * 1.5, dir: d.wind_from_direction ?? 0, code, vis: 9e4 };
  });
}

/** Le previsioni nei punti del percorso: si scaricano una volta e valgono per qualsiasi ora di partenza. */
export interface Series { from: number; at: number[]; h: Hour[][] }
export async function series(r: Route, from = 0, signal?: AbortSignal): Promise<Series> {
  const cut = (step: number, max: number) => {
    const n = Math.min(max, Math.max(2, Math.round((r.dist - from) / step) + 1));
    return Array.from({ length: n }, (_, i) => from + ((r.dist - from) * i) / (n - 1));
  };
  const spot = (m: number) => pointAt(r.pts, r.cum, m).at;
  let at = cut(12_000, 16);
  try {
    return { from, at, h: await hours(at.map(spot), signal) };
  } catch (e) {
    if (signal?.aborted) throw e;
    at = cut(30_000, 6);
    return { from, at, h: await Promise.all(at.map((m) => metNo(spot(m), null, signal))) };
  }
}

/** Cosa trovi in ogni punto, all'ora in cui ci passi partendo a `depart`. */
export function forecast(r: Route, s: Series, depart = Date.now()): Weather[] {
  const t0 = timeAt(r, s.from);
  return s.at.map((along, i) => {
    const eta = depart + (timeAt(r, along) - t0) * 1000, h = s.h[i];
    let k = h.findIndex((x) => x.t + 36e5 > eta);
    if (k < 0) k = h.length - 1;
    const x = h[k], { heading } = pointAt(r.pts, r.cum, along);
    // senza le ore passate (meteo di riserva) non si sa quanta acqua è rimasta: "asciutto" non si può dire
    const road = surface(h.slice(Math.max(0, k - 8), k + 1)), sure = road !== 'dry' || h[0].t < Date.now() - 3 * 36e5;
    return { along, at: eta, temp: x.temp, rain: x.rain, wind: x.gust, dir: x.dir, road: x.road, surface: sure ? road : undefined, ...crosswind(x.gust, x.dir, heading), kind: kindOf(x.code, x.rain, x.temp, x.vis, x.gust), cloudy: x.code >= 3 };
  });
}

/** Quanto è scomodo quel viaggio: 0 = tutto asciutto e calmo. */
export const trouble = (w: Weather[]) => w.reduce((a, x) => a + (1 - SURFACE[x.surface ?? 'dry'].grip) ** 2 * 4 + (x.kind === 'fog' ? 0.8 : x.kind === 'thunder' ? 1 : 0) + Math.max(0, (x.cross ?? 0) - 45) / 60, 0) / Math.max(1, w.length);
/** Se aspettando qualche ora la strada migliora davvero, dopo quante. */
export function betterLater(r: Route, s: Series, max = 10): number | null {
  const now = trouble(forecast(r, s));
  if (now < 0.12) return null;
  let best = 0, low = now;
  for (let h = 1; h <= max; h++) {
    const t = trouble(forecast(r, s, Date.now() + h * 36e5));
    if (t < low - 0.05) [best, low] = [h, t];
  }
  return best && low < now * 0.5 ? best : null;
}

export function weatherLine(w: Weather[], foot = false): string {
  if (!w.length) return '';
  if (foot) {
    const wet = w.find((x) => x.rain > 0.1 || x.kind), t = Math.round(w[0].temp);
    return wet ? `${wet.kind ? WX[wet.kind] : 'Qualche goccia'} verso le ${clock(wet.at)}${wet.rain > 0.1 ? ', prendi l’ombrello' : ''}` : `Non dovrebbe piovere, ${t}°`;
  }
  const where = (x: Weather) => (x.along < 5000 ? 'alla partenza' : `al km ${Math.round(x.along / 1000)}, verso le ${clock(x.at)}`);
  const bad = w.find((x) => x.kind);
  if (bad?.kind) return `${WX[bad.kind]} ${where(bad)}`;
  const slick = w.find((x) => x.surface && x.surface !== 'dry');
  if (slick) return `${SURFACE[slick.surface!].name === 'Rischio ghiaccio' ? 'Rischio ghiaccio' : `Asfalto ${SURFACE[slick.surface!].name.toLowerCase()}`} ${where(slick)}`;
  const side = w.find((x) => (x.cross ?? 0) >= 45);
  if (side) return `Vento laterale forte ${where(side)}`;
  const t = w.map((x) => Math.round(x.temp));
  return `${w.every((x) => x.surface) ? 'Strada asciutta' : 'Niente pioggia prevista'}, ${Math.min(...t) === Math.max(...t) ? `${t[0]}°` : `da ${Math.min(...t)}° a ${Math.max(...t)}°`}`;
}
