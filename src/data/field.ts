/** Mappa del meteo: una griglia di previsioni attorno alla zona, un'immagine per ogni ora. */
import type { Box } from '../core/geo.ts';
import type { Hour, Surface } from '../core/road.ts';
import { surface } from '../core/road.ts';
import { hours } from './weather.ts';

export type FieldKind = 'rain' | 'temp' | 'wind' | 'road';
export interface Field { box: Box; n: number; h: Hour[][]; got: number }
const N = 8;
let last: Field | null = null;

export async function loadField(box: Box): Promise<Field> {
  // un margine attorno, e mai meno di ~80 km di lato: le perturbazioni sono grandi
  const la = Math.max(0.8, (box.n - box.s) * 1.5) / 2, ln = Math.max(1.1, (box.e - box.w) * 1.5) / 2, c = { lat: (box.n + box.s) / 2, lng: (box.e + box.w) / 2 };
  const b: Box = { s: c.lat - la, n: c.lat + la, w: c.lng - ln, e: c.lng + ln };
  if (last && Date.now() - last.got < 30 * 60_000 && last.box.s <= box.s && last.box.n >= box.n && last.box.w <= box.w && last.box.e >= box.e && last.box.n - last.box.s < b.n - b.s + 1.5) return last;
  const pts = Array.from({ length: N * N }, (_, i) => ({ lat: b.n - ((b.n - b.s) * Math.floor(i / N)) / (N - 1), lng: b.w + ((b.e - b.w) * (i % N)) / (N - 1) }));
  return (last = { box: b, n: N, h: await hours(pts), got: Date.now() });
}
export const hourAt = (f: Field, t: number) => Math.max(0, f.h[0].findIndex((x) => x.t + 36e5 > t));

type RGBA = [number, number, number, number];
const RAMP: Record<Exclude<FieldKind, 'road'>, [number, RGBA][]> = {
  rain: [[0.05, [140, 225, 245, 0]], [0.3, [110, 210, 240, 120]], [1.5, [0, 140, 215, 165]], [4, [0, 80, 160, 185]], [8, [255, 225, 40, 200]], [18, [255, 70, 30, 215]], [40, [255, 120, 220, 230]]],
  temp: [[-8, [190, 120, 255, 150]], [0, [60, 130, 255, 140]], [6, [25, 220, 255, 110]], [14, [45, 255, 168, 95]], [22, [255, 242, 0, 105]], [30, [255, 120, 40, 135]], [38, [255, 47, 95, 165]]],
  wind: [[8, [120, 90, 255, 0]], [25, [120, 90, 255, 70]], [45, [200, 80, 255, 120]], [70, [255, 47, 95, 160]], [100, [255, 242, 0, 190]]],
};
const ROAD: Record<Surface, RGBA> = { dry: [45, 255, 168, 26], damp: [60, 190, 255, 95], wet: [40, 120, 255, 150], pool: [170, 70, 255, 175], snow: [240, 250, 255, 185], ice: [255, 47, 95, 190] };
/** La scala a lato della mappa, dal basso in alto. */
export const LEGEND: Record<FieldKind, { unit: string; marks: [string, string][] }> = {
  rain: { unit: '', marks: [['Deboli', '#6ed2f0'], ['Moderate', '#0070c0'], ['Forti', '#ffe128'], ['Estreme', '#ff461e']] },
  temp: { unit: '°C', marks: [['0', '#3c82ff'], ['10', '#24e8d0'], ['20', '#d8f535'], ['30', '#ff7828']] },
  wind: { unit: 'km/h', marks: [['25', '#785aff'], ['45', '#c850ff'], ['70', '#ff2f5f'], ['100', '#fff200']] },
  road: { unit: '', marks: [['Asciutto', '#2dffa8'], ['Umido', '#3cbeff'], ['Bagnato', '#2878ff'], ['Molta acqua', '#aa46ff'], ['Neve', '#f0faff'], ['Ghiaccio', '#ff2f5f']] },
};
export function shade(kind: Exclude<FieldKind, 'road'>, v: number): RGBA {
  const r = RAMP[kind], i = r.findIndex(([x]) => v < x);
  if (i === 0) return r[0][1];
  if (i < 0) return r[r.length - 1][1];
  const [a, ca] = r[i - 1], [b, cb] = r[i], k = (v - a) / (b - a);
  return ca.map((x, j) => Math.round(x + (cb[j] - x) * k)) as RGBA;
}
const val = (h: Hour, k: FieldKind) => (k === 'rain' ? h.rain + h.snow : k === 'temp' ? h.temp : h.gust);

function most(s: Surface[], k: number[]): Surface {
  let best = s[0], top = 0;
  for (const x of s) {
    const w = s.reduce((a, y, i) => a + (y === x ? k[i] : 0), 0);
    if (w > top) [best, top] = [x, w];
  }
  return best;
}
/** Immagine sfumata tra i punti della griglia. */
export function paint(f: Field, kind: FieldKind, hour: number, size = 112): string {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!, im = g.createImageData(size, size), n = f.n;
  const state = kind === 'road' ? f.h.map((h) => surface(h.slice(Math.max(0, hour - 8), hour + 1))) : [];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const gx = (x / (size - 1)) * (n - 1), gy = (y / (size - 1)) * (n - 1), i = Math.min(n - 2, Math.floor(gx)), j = Math.min(n - 2, Math.floor(gy)), a = gx - i, b = gy - j;
    const at = [j * n + i, j * n + i + 1, (j + 1) * n + i, (j + 1) * n + i + 1], k = [(1 - a) * (1 - b), a * (1 - b), (1 - a) * b, a * b];
    // gli stati dell'asfalto non si mescolano: tra asciutto e ghiaccio non c'è "bagnato". Vince quello che pesa di più
    const [r, gr, bl, al] = kind === 'road' ? ROAD[most(at.map((p) => state[p]), k)] : shade(kind, at.reduce((s, p, q) => s + val(f.h[p][hour], kind) * k[q], 0));
    const edge = Math.min(1, Math.min(x, y, size - 1 - x, size - 1 - y) / 10);
    im.data.set([r, gr, bl, al * edge], (y * size + x) * 4);
  }
  g.putImageData(im, 0, 0);
  return c.toDataURL();
}

/** Vento in un punto, tra i quattro nodi vicini: componenti est e nord in km/h. */
export function windAt(f: Field, lat: number, lng: number, hour: number): [number, number] | null {
  const gx = ((lng - f.box.w) / (f.box.e - f.box.w)) * (f.n - 1), gy = ((f.box.n - lat) / (f.box.n - f.box.s)) * (f.n - 1);
  if (gx < 0 || gy < 0 || gx > f.n - 1 || gy > f.n - 1) return null;
  const i = Math.min(f.n - 2, Math.floor(gx)), j = Math.min(f.n - 2, Math.floor(gy)), a = gx - i, b = gy - j;
  let u = 0, v = 0;
  for (const [p, q, k] of [[i, j, (1 - a) * (1 - b)], [i + 1, j, a * (1 - b)], [i, j + 1, (1 - a) * b], [i + 1, j + 1, a * b]]) {
    const h = f.h[q * f.n + p][hour], d = (h.dir * Math.PI) / 180;
    u -= Math.sin(d) * h.wind * k;
    v -= Math.cos(d) * h.wind * k;
  }
  return [u, v];
}
