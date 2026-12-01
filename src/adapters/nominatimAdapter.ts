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
