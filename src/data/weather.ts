import type { LL, Route } from '../core/types.ts';
import type { Weather } from '../core/guide.ts';
import { timeAt, WX } from '../core/guide.ts';
import { pointAt } from '../core/geo.ts';
import { clock } from '../core/format.ts';
import { json } from './net.ts';

interface Loc { utc_offset_seconds: number; hourly: Record<'temperature_2m' | 'precipitation' | 'weather_code' | 'visibility' | 'wind_gusts_10m', number[]> & { time: string[] } }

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

interface Met { properties: { timeseries: { time: string; data: { instant: { details: { air_temperature: number; wind_speed: number; cloud_area_fraction: number } }; next_1_hours?: { summary: { symbol_code: string }; details: { precipitation_amount: number } } } }[] } }
/** Istituto meteorologico norvegese: copre l'Italia, si usa quando Open-Meteo è saturo. La prima riga è l'ora corrente. */
export async function metNo(p: LL, alt: number | null, signal?: AbortSignal) {
  const r = await json<Met>(`https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=${p.lat.toFixed(3)}&lon=${p.lng.toFixed(3)}${alt === null ? '' : `&altitude=${Math.round(alt)}`}`, { signal, ms: 9000 });
  const now = Date.now();
  return r.properties.timeseries.filter((x) => Date.parse(x.time) > now - 36e5).slice(0, 24).map(({ time, data: { instant: { details: d }, next_1_hours: n } }) => {
    const sym = n?.summary.symbol_code ?? '', rain = n?.details.precipitation_amount ?? 0;
    const kind: Weather['kind'] = /thunder/.test(sym) ? 'thunder' : /snow|sleet/.test(sym) ? 'snow' : d.air_temperature <= 1 && rain > 0 ? 'ice' : /fog/.test(sym) ? 'fog' : rain >= 4 ? 'downpour' : rain >= 0.5 ? 'rain' : null;
    return { t: Date.parse(time), temp: d.air_temperature, rain, wind: d.wind_speed * 3.6, kind, cloudy: d.cloud_area_fraction > 75 };
  });
}

async function openMeteo(r: Route, from: number, signal?: AbortSignal): Promise<Weather[]> {
  const n = Math.min(12, Math.max(2, Math.round((r.dist - from) / 15_000) + 1));
  const at = Array.from({ length: n }, (_, i) => from + ((r.dist - from) * i) / (n - 1));
  const p = at.map((m) => pointAt(r.pts, r.cum, m).at);
  const raw = await json<Loc | Loc[]>(
    `https://api.open-meteo.com/v1/forecast?latitude=${p.map((x) => x.lat.toFixed(3)).join(',')}&longitude=${p.map((x) => x.lng.toFixed(3)).join(',')}&hourly=temperature_2m,precipitation,weather_code,visibility,wind_gusts_10m&forecast_days=2&timezone=auto`,
    { signal },
  );
  const now = Date.now(), t0 = timeAt(r, from);
  return (Array.isArray(raw) ? raw : [raw]).map((l, i) => {
    const eta = now + (timeAt(r, at[i]) - t0) * 1000, h = l.hourly;
    const k = Math.max(0, h.time.findIndex((t) => Date.parse(`${t}:00Z`) - l.utc_offset_seconds * 1000 + 36e5 > eta));
    const code = h.weather_code[k], rain = h.precipitation[k], temp = h.temperature_2m[k], wind = h.wind_gusts_10m[k];
    return { along: at[i], at: eta, temp, rain, wind, kind: kindOf(code, rain, temp, h.visibility[k] ?? 9e4, wind), cloudy: code >= 3 };
  });
}

/** Meteo nei punti del percorso, all'ora in cui ci passerai. */
export async function weatherOn(r: Route, from = 0, signal?: AbortSignal): Promise<Weather[]> {
  try {
    return await openMeteo(r, from, signal);
  } catch (e) {
    if (signal?.aborted) throw e;
    const n = Math.min(6, Math.max(2, Math.round((r.dist - from) / 30_000) + 1)), t0 = timeAt(r, from), now = Date.now();
    return Promise.all(Array.from({ length: n }, async (_, i) => {
      const along = from + ((r.dist - from) * i) / (n - 1), at = now + (timeAt(r, along) - t0) * 1000;
      const list = await metNo(pointAt(r.pts, r.cum, along).at, null, signal);
      const { t: _t, ...w } = list.find((x) => x.t + 36e5 > at) ?? list[list.length - 1];
      return { along, at, ...w };
    }));
  }
}

export function weatherLine(w: Weather[]): string {
  if (!w.length) return '';
  const bad = w.find((x) => x.kind);
  const t = w.map((x) => Math.round(x.temp));
  const deg = Math.min(...t) === Math.max(...t) ? `${t[0]}°` : `da ${Math.min(...t)}° a ${Math.max(...t)}°`;
  return bad?.kind ? `${WX[bad.kind]} ${bad.along < 5000 ? 'alla partenza' : `al km ${Math.round(bad.along / 1000)}, verso le ${clock(bad.at)}`}` : `Strada asciutta, ${deg}`;
}
