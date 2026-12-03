import { fetchJson } from './http';
import type { GeocodeResult, NavigationDataAdapter } from './types';

interface NominatimItem {
  display_name: string;
  lat: string;
  lon: string;
}

/**
 * Nominatim: max 1 richiesta al secondo, niente autocompletamento a ogni tasto.
 * La UI chiama geocode solo all'invio o dopo una pausa di digitazione.
 */
let lastCall = 0;

export const nominatimAdapter: NavigationDataAdapter = {
  id: 'nominatim',
  isAvailable: (s) => s.enabledSources.nominatim,
  isLive: () => true,
  async geocode(query, ctx) {
    const wait = 1100 - (Date.now() - lastCall);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastCall = Date.now();
    const url =
      `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&addressdetails=0` +
      `&accept-language=it&countrycodes=it,sm,va,ch,fr,at,si&q=${encodeURIComponent(query)}`;
    const data = await fetchJson<NominatimItem[]>(url, {
      source: 'nominatim',
      cacheTtlMs: 24 * 3600_000,
      signal: ctx.signal,
    });
    return data.map<GeocodeResult>((d) => ({
      label: d.display_name,
      coordinates: { lat: Number(d.lat), lng: Number(d.lon) },
    }));
  },
};

interface PhotonFeature {
  geometry: { coordinates: [number, number] };
  properties: {
    name?: string;
    street?: string;
    housenumber?: string;
    postcode?: string;
    city?: string;
    district?: string;
    county?: string;
    state?: string;
    country?: string;
    osm_value?: string;
  };
}

export interface Suggestion extends GeocodeResult {
  title: string;
  subtitle: string;
}

/**
 * Suggerimenti mentre scrivi (Photon, basato su OpenStreetMap: pensato per l'autocompletamento).
 * near = posizione attuale, per dare priorità ai risultati vicini.
 */
export async function suggest(query: string, near: { lat: number; lng: number } | null, signal?: AbortSignal): Promise<Suggestion[]> {
  const q = query.trim();
  if (q.length < 3) return [];
  const bias = near ? `&lat=${near.lat.toFixed(4)}&lon=${near.lng.toFixed(4)}` : '&lat=42.5&lon=12.5';
  // solo Italia e dintorni: niente "Bergamo Drive" negli Stati Uniti
  const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=8${bias}&bbox=6.4,35.4,18.6,47.2&lang=it`;
  const data = await fetchJson<{ features: PhotonFeature[] }>(url, { source: 'nominatim', signal, timeoutMs: 6000, cacheTtlMs: 3600_000 });
  const seen = new Set<string>();
  return data.features.map((f) => {
    const p = f.properties;
    const street = [p.street, p.housenumber].filter(Boolean).join(' ');
    const title = p.name ?? (street || p.city || 'Luogo');
    const subtitle = [p.name && street ? street : '', p.postcode, p.city ?? p.district, p.county, p.country !== 'Italia' && p.country !== 'Italy' ? p.country : '']
      .filter((x) => x && x !== title)
      .join(', ');
    const [lng, lat] = f.geometry.coordinates;
    return { title, subtitle, label: subtitle ? `${title}, ${subtitle}` : title, coordinates: { lat, lng } };
  }).filter((s) => {
    // Photon restituisce spesso lo stesso luogo più volte (nodo, via, area)
    const k = `${s.title}|${s.subtitle.replace(/\d{5},?\s*/, '')}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
