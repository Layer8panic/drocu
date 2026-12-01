import type { SourceId } from '../types/navigation';
import { AdapterError } from './types';

/** Cache in memoria + sessionStorage per non martellare le API gratuite. */
const memo = new Map<string, { t: number; data: unknown }>();

function readSession(key: string): { t: number; data: unknown } | null {
  try {
    const raw = sessionStorage.getItem(`drocu.cache.${key}`);
    return raw ? (JSON.parse(raw) as { t: number; data: unknown }) : null;
  } catch {
    return null;
  }
}

function writeSession(key: string, value: { t: number; data: unknown }) {
  try {
    sessionStorage.setItem(`drocu.cache.${key}`, JSON.stringify(value));
  } catch {
    /* quota piena: pazienza */
  }
}

function hash(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

/** Blocco temporaneo di una fonte dopo un 429: niente richieste finché non scade. */
const cooldownUntil = new Map<string, number>();

export interface FetchJsonOptions {
  source: SourceId;
  init?: RequestInit;
  timeoutMs?: number;
  cacheTtlMs?: number;
  signal?: AbortSignal;
}

export async function fetchJson<T>(url: string, opts: FetchJsonOptions): Promise<T> {
  const { source, init, timeoutMs = 15000, cacheTtlMs = 0, signal } = opts;
  const cacheKey = hash(url + (typeof init?.body === 'string' ? init.body : ''));
  if (cacheTtlMs > 0) {
    const hit = memo.get(cacheKey) ?? readSession(cacheKey);
    if (hit && Date.now() - hit.t < cacheTtlMs) return hit.data as T;
  }
  const host = new URL(url).host;
  const cd = cooldownUntil.get(host);
  if (cd && cd > Date.now()) {
    throw new AdapterError(source, `${host} in pausa per limite richieste`, 'rate-limit');
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const onAbort = () => ctrl.abort();
  signal?.addEventListener('abort', onAbort);
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: ctrl.signal });
  } catch (e) {
    const aborted = ctrl.signal.aborted;
    throw new AdapterError(
      source,
      aborted ? `${host}: timeout` : `${host}: rete o CORS bloccato`,
      aborted ? 'timeout' : 'cors',
    );
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
  if (res.status === 429) {
    const retry = Number(res.headers.get('retry-after')) || 60;
    cooldownUntil.set(host, Date.now() + retry * 1000);
    throw new AdapterError(source, `${host}: troppe richieste (429)`, 'rate-limit');
  }
  if (res.status === 401 || res.status === 403) {
    throw new AdapterError(source, `${host}: chiave non valida o referrer non autorizzato`, 'auth');
  }
  if (!res.ok) throw new AdapterError(source, `${host}: HTTP ${res.status}`, 'http');
  let data: T;
  try {
    data = (await res.json()) as T;
  } catch {
    throw new AdapterError(source, `${host}: risposta non valida`, 'parse');
  }
  if (cacheTtlMs > 0) {
    const v = { t: Date.now(), data };
    memo.set(cacheKey, v);
    writeSession(cacheKey, v);
  }
  return data;
}

/** PRNG deterministico (mulberry32): stessi input, stessi dati simulati. */
export function seededRng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function seedFrom(...parts: (string | number)[]): number {
  return parseInt(hash(parts.join('|')), 36);
}
