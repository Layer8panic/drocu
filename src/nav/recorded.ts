/** Lettore della voce registrata: carica gli archivi, li decodifica e mette i pezzi in fila. */
import { bucket, openPack, split } from '../core/clips.ts';

const VERSION = 3; // da aumentare quando si rincidono le voci
export const NAMES = { sara: 'Sara', luce: 'Luce', vera: 'Vera', nicola: 'Nicola', leo: 'Leo', otto: 'Otto' } as const;
export const ABOUT: Record<keyof typeof NAMES, string> = { sara: 'donna, chiara', luce: 'donna, brillante', vera: 'donna, morbida', nicola: 'uomo, asciutto', leo: 'uomo, caldo', otto: 'uomo, profondo' };
export type Who = keyof typeof NAMES;
export const isWho = (v: string): v is Who => v in NAMES;

type Pack = Map<string, ArrayBuffer>;
const packs = new Map<string, Promise<Pack>>();
const sounds = new Map<string, Promise<AudioBuffer>>();

function pack(url: string): Promise<Pack> {
  let p = packs.get(url);
  if (!p) {
    p = fetch(`${url}?v=${VERSION}`).then(async (r) => {
      if (r.status === 404) return new Map<string, ArrayBuffer>(); // cassetto non ancora inciso
      if (!r.ok) throw new Error(`voce: ${r.status}`);
      return openPack(await r.arrayBuffer());
    });
    p.catch(() => packs.delete(url));
    packs.set(url, p);
    if (packs.size > 90) packs.delete([...packs.keys()].find((k) => !k.endsWith('base.bin'))!);
  }
  return p;
}
const base = (w: Who) => pack(`./voce/${w}/base.bin`);
const names = (w: Who, key: string) => pack(`./voce/${w}/n/${bucket(key)}.bin`);

const late = <T>(p: Promise<T>, ms: number): Promise<T | null> => Promise.race([p.catch(() => null), new Promise<null>((ok) => setTimeout(() => ok(null), ms))]);

/** I suoni di una frase, in ordine. Un nome che manca o tarda si salta: la manovra non aspetta. null = voce non disponibile. */
export async function line(ctx: BaseAudioContext, w: Who, text: string): Promise<AudioBuffer[] | null> {
  const b = await late(base(w), 2500);
  if (!b) return null;
  const parts = split(text);
  const raw = await Promise.all(parts.map(async (p) => b.get(p.key) ?? (p.name ? (await late(names(w, p.key), 900))?.get(p.key) : undefined)));
  const out: Promise<AudioBuffer>[] = [];
  raw.forEach((r, i) => {
    if (!r || (parts[i].needsNext && !raw[i + 1])) return;
    const id = `${w}|${parts[i].key}`;
    if (!sounds.has(id)) {
      sounds.set(id, ctx.decodeAudioData(r.slice(0)));
      if (sounds.size > 300) sounds.delete(sounds.keys().next().value!);
    }
    out.push(sounds.get(id)!);
  });
  return out.length ? Promise.all(out) : null;
}

/** Porta in memoria la voce e i nomi che serviranno tra poco. */
export function prepare(w: Who, texts: string[] = []) {
  void base(w).catch(() => {});
  for (const p of texts.flatMap(split)) if (p.name) void names(w, p.key).catch(() => {});
}
