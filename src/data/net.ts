/** Rete: tempo massimo, pausa dopo un "troppe richieste", distanza minima tra chiamate allo stesso server gratuito. */
export class NetError extends Error {
  kind: 'offline' | 'timeout' | 'busy' | 'key' | 'http';
  constructor(kind: NetError['kind'], msg: string) {
    super(msg);
    this.kind = kind;
  }
}
const until = new Map<string, number>();
const nextSlot = new Map<string, number>();

export interface Opt { signal?: AbortSignal; ms?: number; gap?: number; body?: string; type?: string; head?: Record<string, string> }

export async function json<T>(url: string, o: Opt = {}): Promise<T> {
  const host = new URL(url, location.href).host;
  if ((until.get(host) ?? 0) > Date.now()) throw new NetError('busy', `${host} è in pausa`);
  if (o.gap) {
    const at = Math.max(Date.now(), nextSlot.get(host) ?? 0);
    nextSlot.set(host, at + o.gap);
    if (at > Date.now()) await new Promise((r) => setTimeout(r, at - Date.now()));
  }
  o.signal?.throwIfAborted();
  const t = AbortSignal.timeout(o.ms ?? 12_000);
  const c = new AbortController();
  const stop = () => c.abort();
  t.addEventListener('abort', stop);
  o.signal?.addEventListener('abort', stop);
  try {
    const r = await fetch(url, { signal: c.signal, ...(o.head ? { headers: o.head } : {}), ...(o.body ? { method: 'POST', body: o.body, headers: { 'Content-Type': o.type ?? 'application/json' } } : {}) });
    if (r.status === 429 || r.status === 503 || r.status === 504) {
      until.set(host, Date.now() + Math.min(120, Number(r.headers.get('retry-after')) || 30) * 1000);
      throw new NetError('busy', `${host} è sovraccarico`);
    }
    if (r.status === 401 || r.status === 403) throw new NetError('key', `${host} rifiuta la chiave`);
    if (!r.ok) throw new NetError('http', `${host}: errore ${r.status}`);
    return (await r.json()) as T;
  } catch (e) {
    if (e instanceof NetError) throw e;
    if (o.signal?.aborted) throw e;
    if (t.aborted) throw new NetError('timeout', `${host} non risponde`);
    throw new NetError('offline', navigator.onLine === false ? 'Sei senza rete' : `${host} non raggiungibile`);
  } finally {
    o.signal?.removeEventListener('abort', stop);
  }
}

/* ---- magazzino su disco (IndexedDB), se manca si va avanti senza ---- */
let db: Promise<IDBDatabase> | null = null;
const open = () =>
  (db ??= new Promise((ok, no) => {
    const r = indexedDB.open('drocu', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  }));

export async function load<T>(key: string, maxAge: number): Promise<T | null> {
  try {
    const d = await open();
    return await new Promise((ok) => {
      const r = d.transaction('kv').objectStore('kv').get(key);
      r.onsuccess = () => ok(r.result && Date.now() - r.result.t < maxAge ? (r.result.v as T) : null);
      r.onerror = () => ok(null);
    });
  } catch {
    return null;
  }
}
export async function store(key: string, v: unknown): Promise<void> {
  try {
    (await open()).transaction('kv', 'readwrite').objectStore('kv').put({ t: Date.now(), v }, key);
  } catch {
    /* spazio finito o navigazione privata */
  }
}

/** localStorage che non lancia mai. */
export const local = {
  get<T>(k: string, d: T): T {
    try {
      return (JSON.parse(localStorage.getItem(k) ?? 'null') as T) ?? d;
    } catch {
      return d;
    }
  },
  set(k: string, v: unknown) {
    try {
      if (v === null) localStorage.removeItem(k);
      else localStorage.setItem(k, JSON.stringify(v));
    } catch {
      /* pieno o disattivato */
    }
  },
};
