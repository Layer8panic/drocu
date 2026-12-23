import type { Route } from '../core/types.ts';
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

/** Meteo nei punti del percorso, all'ora in cui ci passerai (Open-Meteo). */
export async function weatherOn(r: Route, from = 0, signal?: AbortSignal): Promise<Weather[]> {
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

export function weatherLine(w: Weather[]): string {
  if (!w.length) return '';
  const bad = w.find((x) => x.kind);
  const t = w.map((x) => Math.round(x.temp));
  const deg = Math.min(...t) === Math.max(...t) ? `${t[0]}°` : `da ${Math.min(...t)}° a ${Math.max(...t)}°`;
  return bad?.kind ? `${WX[bad.kind]} ${bad.along < 5000 ? 'alla partenza' : `al km ${Math.round(bad.along / 1000)}, verso le ${clock(bad.at)}`}` : `Strada asciutta, ${deg}`;
}
