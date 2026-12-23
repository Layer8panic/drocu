/** L'Italia dentro l'app: strade con i limiti, vie, civici e paesi (scripts/italia.py), senza chiedere niente a server esterni. */
import type { LL } from '../core/types.ts';
import { dist } from '../core/geo.ts';
import type { Place } from './routing.ts';

/** null = file che non esiste: lì non c'è niente, oppure i dati non sono ancora pubblicati. */
async function bin<T>(path: string): Promise<T | null> {
  const r = await fetch(`./italia/${path}`);
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`${path}: ${r.status}`);
  return new Response(r.body!.pipeThrough(new DecompressionStream('gzip'))).json() as Promise<T>;
}

/* ---- strade ---- */
export const LA = 0.1, LO = 0.14;
export interface RawWay { tags: Record<string, string>; pts: LL[] }
export async function roadTile(i: number, j: number): Promise<RawWay[] | null> {
  const d = await bin<{ s: string[]; w: number[][] }>(`strade/${i}_${j}.bin`);
  return d && d.w.map(([name, ref, hw, max, f, ...g]) => {
    const tags: Record<string, string> = { highway: d.s[hw] };
    if (d.s[name]) tags.name = d.s[name];
    if (d.s[ref]) tags.ref = d.s[ref];
    if (d.s[max]) tags.maxspeed = d.s[max];
    if (f & 1) tags.oneway = 'yes';
    if (f & 2) tags.lit = 'yes';
    if (f & 4) tags.tunnel = 'yes';
    let la = 0, ln = 0;
    const pts: LL[] = [];
    for (let k = 0; k < g.length; k += 2) pts.push({ lat: (la += g[k]) / 1e5, lng: (ln += g[k + 1]) / 1e5 });
    return { tags, pts };
  });
}

/* ---- ricerca ---- */
type Spot = [name: string, town: string, prov: string, lat: number, lng: number, rank: number, comune: number];
type Street = [name: string, lat: number, lng: number, ...(string | number)[]];
let spots: Promise<{ row: Spot; words: string[] }[] | null> | null = null;
const streets = new Map<number, Promise<Street[] | null>>();

export const words = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^a-z0-9]+/).filter(Boolean);
const loadSpots = () => (spots ??= bin<Spot[]>('luoghi.bin').then((l) => l && l.map((row) => ({ row, words: words(row[0]) }))).catch((e) => {
  spots = null;
  throw e;
}));
function loadStreets(k: number) {
  if (!streets.has(k)) {
    const p = bin<Street[]>(`vie/${k}.bin`);
    p.catch(() => streets.delete(k));
    streets.set(k, p);
    if (streets.size > 12) streets.delete(streets.keys().next().value!);
  }
  return streets.get(k)!;
}
const at = (la: number, ln: number): LL => ({ lat: la / 1e5, lng: ln / 1e5 });
const SHORT: Record<string, string> = { v: 'via', vle: 'viale', pza: 'piazza', pzza: 'piazza', p: 'piazza', cso: 'corso', c: 'corso', l: 'largo', str: 'strada', s: 'san' };
/** ogni parola scritta deve essere l'inizio di una parola del nome */
const fits = (q: string[], w: string[]) => q.every((x) => w.some((y) => y.startsWith(x)));

/** Trova la via (e il civico) in un comune. */
export function inStreets(list: Street[], q: string[], town: string): (Place & { exact: boolean })[] {
  const num = q.length > 1 && /^\d/.test(q[q.length - 1]) ? q[q.length - 1] : '';
  const name = (num ? q.slice(0, -1) : q).map((x, i) => (i === 0 ? SHORT[x] ?? x : x));
  if (!name.some((x) => x.length > 2)) return [];
  return list.map((s) => ({ s, w: words(s[0]) })).filter(({ w }) => fits(name, w)).sort((a, b) => a.w.length - b.w.length).slice(0, 5).map(({ s }) => {
    const [street, la, ln, ...n] = s;
    let p = at(la, ln), title = street, exact = false;
    if (num) {
      let best = Infinity;
      for (let i = 0; i < n.length; i += 3) {
        const same = words(String(n[i])).join('') === num;
        const gap = same ? -1 : Math.abs(parseInt(String(n[i])) - parseInt(num)) + ((parseInt(String(n[i])) - parseInt(num)) % 2 ? 0.5 : 0);
        if (gap < best) {
          best = gap;
          p = at(la + Number(n[i + 1]), ln + Number(n[i + 2]));
          title = same ? `${street} ${n[i]}` : `${street}, vicino al ${n[i]}`;
          exact = same;
        }
      }
    }
    return { title, sub: town, at: p, exact };
  });
}

/** Paesi e indirizzi, dal telefono. */
export async function localSearch(q: string, near: LL | null): Promise<(Place & { exact?: boolean })[]> {
  const w = words(q), all = await loadSpots();
  if (!all || !w.length || q.trim().length < 2) return [];
  const label = (r: Spot) => [r[1], r[2] && r[2] !== r[0] && r[2] !== r[1] && r[2]].filter(Boolean).join(', ');
  const far = (r: Spot) => (near ? dist(near, at(r[3], r[4])) : 3e5);
  const places = all.filter((x) => fits(w, x.words) && x.words[0].startsWith(w[0])).map((x) => ({ r: x.row, k: x.row[5] * 4 - Math.log10(1 + far(x.row) / 3000) * 6 + (x.words.length === w.length && x.words.join() === w.join() ? 14 : 0) })).sort((a, b) => b.k - a.k).slice(0, 5)
    .map(({ r }) => ({ title: r[0], sub: label(r), at: at(r[3], r[4]) }));
  if (w.length < 2 && w[0].length < 4) return places;

  // "via roma 12 prato": se in fondo (o in cima) c'è un comune si cerca lì, altrimenti in quelli vicini
  const towns = all.filter((x) => x.row[5] >= 4 && !x.row[1]);
  let hit: { t: (typeof towns)[number]; rest: string[] }[] = [];
  for (const t of towns) {
    const n = t.words.length;
    if (n >= w.length) continue;
    if (t.words.every((x, i) => w[w.length - n + i] === x)) hit.push({ t, rest: w.slice(0, -n) });
    else if (t.words.every((x, i) => w[i] === x)) hit.push({ t, rest: w.slice(n) });
  }
  const long = Math.max(0, ...hit.map((h) => h.t.words.length));
  hit = hit.filter((h) => h.t.words.length === long).slice(0, 3);
  if (near) for (const t of towns.map((x) => ({ x, d: far(x.row) })).sort((a, b) => a.d - b.d).slice(0, hit.length ? 1 : 4)) hit.push({ t: t.x, rest: w });
  const found = (await Promise.all(hit.map(async ({ t, rest }) => inStreets((await loadStreets(t.row[6]).catch(() => null)) ?? [], rest, [t.row[0], t.row[2] !== t.row[0] && t.row[2]].filter(Boolean).join(', '))))).flat();
  found.sort((a, b) => +b.exact - +a.exact);
  const address = /\d/.test(q) || /^(via|v|viale|vle|piazza|pza|p|corso|cso|largo|strada|vicolo|lungarno|piazzale|borgo)$/.test(w[0]);
  return (address ? [...found, ...places] : [...places, ...found]).slice(0, 8);
}
export const warm = () => void loadSpots().catch(() => {});
