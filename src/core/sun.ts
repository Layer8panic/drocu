import type { LL } from './types.ts';
const rad = Math.PI / 180;

/** Azimut (da nord) e altezza del sole, formule semplificate NOAA. */
export function sun(ms: number, p: LL): { az: number; el: number } {
  const d = ms / 864e5 - 10957.5;
  const g = (357.529 + 0.98560028 * d) * rad;
  const L = (280.459 + 0.98564736 * d + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * rad;
  const e = 23.439 * rad;
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L));
  const dec = Math.asin(Math.sin(e) * Math.sin(L));
  const H = (280.46061837 + 360.98564736629 * d + p.lng) * rad - ra;
  const la = p.lat * rad;
  const el = Math.asin(Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(H));
  const az = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(la) - Math.tan(dec) * Math.cos(la));
  return { az: (az / rad + 540) % 360, el: el / rad };
}
