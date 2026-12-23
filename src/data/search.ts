import type { LL } from '../core/types.ts';
import { dist } from '../core/geo.ts';
import { localSearch } from './italia.ts';
import { json, local } from './net.ts';
import type { Place } from './routing.ts';

interface Feature { geometry: { coordinates: [number, number] }; properties: Record<string, string | undefined> }

function toPlace(f: Feature): Place {
  const p = f.properties;
  const street = [p.street, p.housenumber].filter(Boolean).join(' ');
  const title = p.name ?? (street || p.city || 'Luogo');
  const sub = [p.name && street, p.district !== title && !p.city && p.district, p.city !== title && p.city, p.county !== p.city && p.county, p.countrycode !== 'IT' && p.country].filter(Boolean).join(', ');
  const [lng, lat] = f.geometry.coordinates;
  return { title, sub, at: { lat, lng } };
}

/** "43.77, 11.25" incollato da un'altra app. */
export function coords(q: string): Place | null {
  const m = /(-?\d{1,2}\.\d{3,})\s*[,; ]\s*(-?\d{1,3}\.\d{3,})/.exec(q);
  return m && Math.abs(+m[1]) <= 90 ? { title: 'Punto sulla mappa', sub: `${(+m[1]).toFixed(5)}, ${(+m[2]).toFixed(5)}`, at: { lat: +m[1], lng: +m[2] } } : null;
}

const tidy = (list: Place[]) => list.filter((x, i) => list.findIndex((y) => (y.title === x.title && y.sub === x.sub) || dist(y.at, x.at) < 25) === i).slice(0, 8);

/** Prima i dati dentro l'app, subito; poi si aggiungono quelli della rete (negozi, locali, estero). */
export async function search(q: string, near: LL | null, signal: AbortSignal, early?: (l: Place[]) => void): Promise<Place[]> {
  const c = coords(q);
  if (c) return [c];
  const mine = await localSearch(q, near).catch(() => []);
  if (signal.aborted) return [];
  if (mine.length) early?.(mine);
  // indirizzo trovato con il suo civico: non serve altro
  if (mine[0]?.exact) return tidy(mine);
  const net = await online(q, near, signal).catch((e) => {
    if (signal.aborted || !mine.length) throw e;
    return [];
  });
  return tidy([...mine.slice(0, 5), ...net]);
}

/** Photon mentre scrivi; Nominatim se c'è un civico, perché lì è più preciso, o come riserva. */
async function online(q: string, near: LL | null, signal: AbortSignal): Promise<Place[]> {
  const bias = near ? `&lat=${near.lat.toFixed(3)}&lon=${near.lng.toFixed(3)}&zoom=11` : '';
  const photon = json<{ features: Feature[] }>(`https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=10${bias}&bbox=5.8,35.2,19,47.6`, { signal, ms: 7000 }).then((r) => r.features.map(toPlace));
  const nominatim = () => json<{ lat: string; lon: string; name: string; address: Record<string, string> }[]>(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=3&addressdetails=1&accept-language=it&countrycodes=it,sm,va,ch,fr,at,si&q=${encodeURIComponent(q)}`, { signal, ms: 7000, gap: 1100 }).then((r) =>
        r.map<Place>((x) => {
          const a = x.address, street = [a.road, a.house_number].filter(Boolean).join(' ');
          return { title: a.house_number ? street : x.name || street || q, sub: [a.city ?? a.town ?? a.village, a.county].filter(Boolean).join(', '), at: { lat: +x.lat, lng: +x.lon } };
        }));
  const civic = /[a-z]{3,}.*\b\d{1,4}\b/i.test(q);
  // senza civico Nominatim entra solo se Photon non risponde
  const [p, n] = await Promise.allSettled([photon, civic ? nominatim() : photon.then(() => [], nominatim)]);
  if (p.status === 'rejected' && n.status === 'rejected') throw p.reason;
  return tidy([...(n.status === 'fulfilled' ? n.value : []), ...(p.status === 'fulfilled' ? p.value : [])]);
}

export async function reverse(at: LL): Promise<Place> {
  const fall: Place = { title: 'Punto sulla mappa', sub: `${at.lat.toFixed(5)}, ${at.lng.toFixed(5)}`, at };
  try {
    const r = await json<{ features: Feature[] }>(`https://photon.komoot.io/reverse?lat=${at.lat}&lon=${at.lng}`, { ms: 5000 });
    return r.features[0] ? { ...toPlace(r.features[0]), at } : fall;
  } catch {
    // Photon non risponde: la stessa domanda a Nominatim
    try {
      const r = await json<{ display_name?: string; address?: Record<string, string> }>(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&accept-language=it&lat=${at.lat}&lon=${at.lng}`, { ms: 6000, gap: 1100 });
      const a = r.address ?? {}, road = a.road ?? a.pedestrian ?? a.footway ?? a.square;
      return road ? { title: [road, a.house_number].filter(Boolean).join(' '), sub: a.city ?? a.town ?? a.village ?? a.municipality ?? '', at } : fall;
    } catch {
      return fall;
    }
  }
}

/* ---- preferiti e recenti; si leggono anche quelli salvati dalla prima versione ---- */
export interface Recent extends Place { uses: number[] }
export interface Favs { home?: Place; work?: Place }
interface OldPlace { title?: string; subtitle?: string; label?: string; coordinates?: LL; uses?: number[] }
const fromOld = (o: OldPlace): Place | undefined => (o?.coordinates ? { title: o.title ?? o.label ?? 'Luogo', sub: o.subtitle ?? '', at: o.coordinates } : undefined);

export const recents = {
  all(): Recent[] {
    return local.get<Recent[] | null>('drocu2.recents', null) ?? local.get<OldPlace[]>('drocu.recents.v1', []).flatMap((o) => (fromOld(o) ? [{ ...fromOld(o)!, uses: o.uses ?? [] }] : []));
  },
  add(p: Place) {
    const old = this.all();
    const same = (x: Place) => dist(x.at, p.at) < 40;
    const uses = [...(old.find(same)?.uses ?? []), Date.now()].slice(-30);
    local.set('drocu2.recents', [{ title: p.title, sub: p.sub, at: p.at, uses }, ...old.filter((x) => !same(x))].slice(0, 15));
  },
  remove(p: Place) {
    local.set('drocu2.recents', this.all().filter((x) => dist(x.at, p.at) >= 40));
  },
  /** Dove vai di solito a quest'ora, nello stesso tipo di giorno. */
  usual(now = new Date()): Recent | null {
    const min = (d: Date) => d.getHours() * 60 + d.getMinutes();
    const end = (d: Date) => d.getDay() === 0 || d.getDay() === 6;
    const n = (r: Recent) => r.uses.filter((t) => {
      const d = new Date(t), g = Math.abs(min(d) - min(now));
      return end(d) === end(now) && Math.min(g, 1440 - g) <= 75;
    }).length;
    const top = this.all().map((r) => ({ r, n: n(r) })).sort((a, b) => b.n - a.n)[0];
    return top && top.n >= 2 ? top.r : null;
  },
};
export const favs = {
  get(): Favs {
    const v = local.get<Favs | null>('drocu2.favs', null);
    if (v) return v;
    const o = local.get<{ home?: OldPlace; work?: OldPlace }>('drocu.favorites.v1', {});
    return { home: o.home && fromOld(o.home), work: o.work && fromOld(o.work) };
  },
  set(f: Favs) {
    local.set('drocu2.favs', f);
  },
};
