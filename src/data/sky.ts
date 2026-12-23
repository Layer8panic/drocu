/** Aerei ed elicotteri vicini, dai ricevitori ADS-B dei volontari. */
import type { LL } from '../core/types.ts';
import { dist } from '../core/geo.ts';
import { json } from './net.ts';

export interface Craft { id: string; at: LL; heading: number; /** metri, null = a terra */ alt: number | null; kmh: number; climb: number; call: string; reg: string; type: string; model: string; kind: 'heli' | 'jet' | 'light' | 'glider' | 'drone' | 'mil'; far: number; seen: number; alert: string }
interface Raw { hex: string; flight?: string; r?: string; t?: string; desc?: string; alt_baro?: number | 'ground'; alt_geom?: number; gs?: number; track?: number; calc_track?: number; true_heading?: number; baro_rate?: number; category?: string; squawk?: string; lat?: number; lon?: number; seen_pos?: number; dbFlags?: number }

const HELI = /^(A109|A119|A139|A149|A169|A189|AS\d\d|B06|B407|B412|B429|B47G|B505|EC\d\d|EH10|EXPL|GAZL|H125|H135|H145|H160|H47|H500|H60|H64|MD52|MD60|NH90|R22|R44|R66|S61|S76|S92|UH1|LYNX)$/;
const SQUAWK: Record<string, string> = { '7500': 'Segnala un dirottamento', '7600': 'Radio in avaria', '7700': 'Emergenza a bordo' };
/** Sigle dei voli di soccorso, forze dell'ordine e antincendio italiani più comuni. */
const WHO: [RegExp, string][] = [[/^(PELIC|ELISOC|HEMS|INDIA)/, 'Elisoccorso'], [/^(VF|DRAGO)/, 'Vigili del fuoco'], [/^(PS|POLI)\d*/, 'Polizia di Stato'], [/^(CC|FIAMMA)\d/, 'Carabinieri'], [/^(GDF|VOLPE)/, 'Guardia di finanza'], [/^(ICG|NEMO|KOALA)/, 'Guardia costiera'], [/^(CAN|IPCN|TANKER)/, 'Antincendio'], [/^IAM/, 'Aeronautica militare']];
export const service = (c: Pick<Craft, 'call'>) => WHO.find(([r]) => r.test(c.call))?.[1] ?? '';

export function toCraft(x: Raw, from: LL): Craft | null {
  if (typeof x.lat !== 'number' || typeof x.lon !== 'number' || (x.seen_pos ?? 0) > 60) return null;
  const ground = x.alt_baro === 'ground', ft = ground ? 0 : x.alt_geom ?? (x.alt_baro as number | undefined);
  const type = x.t ?? '', call = (x.flight ?? '').trim(), at = { lat: x.lat, lng: x.lon };
  const kind: Craft['kind'] = x.category === 'A7' || HELI.test(type) ? 'heli' : (x.dbFlags ?? 0) & 1 ? 'mil' : x.category === 'B1' || type === 'GLID' ? 'glider' : x.category === 'B6' ? 'drone' : x.category === 'A1' ? 'light' : 'jet';
  return { id: x.hex, at, heading: x.track ?? x.true_heading ?? x.calc_track ?? 0, alt: ground || ft === undefined ? null : Math.max(0, ft * 0.3048), kmh: (x.gs ?? 0) * 1.852, climb: (x.baro_rate ?? 0) * 0.00508, call, reg: x.r ?? '', type, model: (x.desc ?? '').replace(/\b([A-Z])([A-Z]+)\b/g, (_, a: string, b: string) => a + b.toLowerCase()), kind, far: dist(from, at), seen: Date.now() - (x.seen_pos ?? 0) * 1000, alert: SQUAWK[x.squawk ?? ''] ?? '' };
}

/** FlyItalyADSB: ricevitori in Italia, chiave personale gratuita. Le altre fonti aperte non si lasciano leggere da un sito. */
export async function craftNear(p: LL, km: number, key: string, signal?: AbortSignal): Promise<Craft[]> {
  const r = await json<{ ac?: Raw[] }>(`https://api.flyitalyadsb.com/v2/lat/${p.lat.toFixed(3)}/lon/${p.lng.toFixed(3)}/dist/${Math.round(km)}`, { signal, ms: 9000, gap: 2100, head: { 'X-Api-Key': key } });
  return (r.ac ?? []).flatMap((x) => toCraft(x, p) ?? []).sort((a, b) => a.far - b.far);
}

export interface Flight { airline: string; from: string; to: string }
const known = new Map<string, Promise<Flight | null>>();
/** Compagnia e tratta di un volo di linea (adsbdb). Chi vola per conto suo non ce l'ha. */
export function flight(call: string): Promise<Flight | null> {
  if (!/^[A-Z]{3}\d/.test(call)) return Promise.resolve(null);
  if (!known.has(call)) known.set(call, json<{ response: { flightroute?: { airline?: { name: string }; origin: { municipality: string; iata_code: string }; destination: { municipality: string; iata_code: string } } } }>(`https://api.adsbdb.com/v0/callsign/${encodeURIComponent(call)}`, { ms: 7000 }).then((r) => {
    const f = r.response.flightroute, n = (x: { municipality: string; iata_code: string }) => `${x.municipality} (${x.iata_code})`;
    return f ? { airline: f.airline?.name ?? '', from: n(f.origin), to: n(f.destination) } : null;
  }, () => null));
  return known.get(call)!;
}
/** Di chi è, dal registro aeronautico. */
const owners = new Map<string, Promise<string>>();
export function owner(hex: string): Promise<string> {
  if (!owners.has(hex)) owners.set(hex, json<{ response: { aircraft?: { registered_owner?: string } } }>(`https://api.adsbdb.com/v0/aircraft/${encodeURIComponent(hex)}`, { ms: 7000 }).then((r) => r.response.aircraft?.registered_owner ?? '', () => ''));
  return owners.get(hex)!;
}
export const KIND: Record<Craft['kind'], string> = { heli: 'Elicottero', jet: 'Aereo', light: 'Aereo leggero', glider: 'Aliante', drone: 'Drone', mil: 'Velivolo militare' };
