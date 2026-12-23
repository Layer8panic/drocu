/** Voce registrata: ogni frase si smonta in pezzi già incisi. I pezzi fissi stanno nell'app, i nomi di strade e città in un archivio a parte. */
import type { Dir, Step } from './types.ts';
import { brief, CAT, instruction, LEVEL, sayDist } from './format.ts';
import { curveName } from './curves.ts';
import type { Curve } from './curves.ts';
import { WX } from './guide.ts';
import { sayPrice } from './refuel.ts';
import { SURFACE } from './road.ts';

export interface Part { key: string; name?: boolean; /** da dire solo se c'è anche il pezzo dopo */ needsNext?: boolean }

const LINK = ['resta su', 'sei alla tappa', 'partiamo da'];
const range = (a: number, b: number, s: number) => Array.from({ length: Math.floor((b - a) / s) + 1 }, (_, i) => a + i * s);
const clean = (s: string) => s.toLowerCase().replace(/['’`]/g, '’').replace(/\s*\(.*?\)/g, '').replace(/(^|\s)[a-zà-ù]\.\s?/g, '$1').replace(/\s+/g, ' ').trim();

let cache: Set<string> | null = null;
/** Tutti i pezzi fissi che Drocu può dire. */
export function fixed(): Set<string> {
  if (cache) return cache;
  const out = new Set<string>();
  const add = (...x: string[]) => x.forEach((t) => out.add(clean(t)));
  for (const m of [...range(10, 200, 10), ...range(200, 950, 50), ...range(950, 3000, 100), ...range(3000, 60_000, 1000)]) add(`tra ${sayDist(m)}`);
  for (const k of range(1, 60, 1)) add(`tra ${k} chilometri`);
  const kinds: Step['kind'][] = ['depart', 'arrive', 'via', 'exit', 'ramp', 'keep', 'merge', 'ferry', 'cont', 'turn', 'round', 'stairs', 'escalator', 'lift'];
  for (const kind of kinds) for (const dir of ['left', 'right', 'straight', 'uturn'] as Dir[]) for (const force of [0, 1, 2] as const) for (const exit of [0, 1, 2, 3, 4, 5, 6, 7, 8]) {
    if (exit && kind !== 'round') continue;
    const s = { along: 0, t: 0, road: '', kind, dir, force, exit: exit || undefined } as Step;
    add(instruction(s, true), `poi ${brief(s)}`);
  }
  for (const c of Object.values(CAT)) add(c.say, `rallenta, ${c.say}`.split(', ')[1]);
  for (const n of range(5, 130, 5)) add(`limite ${n}`);
  for (const n of range(10, 130, 5)) add(`scendi a ${n}`, `massima ${n}`);
  for (const n of range(20, 220, 1)) add(`media ${n}`);
  for (const dir of ['left', 'right'] as const) for (const grade of [1, 2, 4, 5] as const) {
    const n = curveName({ dir, grade } as Curve);
    add(n, `subito dopo ${n}`);
  }
  for (const w of Object.values(WX)) add(w, `${w} in zona`);
  for (const s of Object.values(SURFACE)) add(s.say, `${s.say} in zona`);
  add('la tua auto è qui vicino', 'torna all’auto', 'la sosta sta per scadere');
  add('vento forte da destra', 'vento forte da sinistra');
  for (const l of LEVEL.slice(1)) for (const r of ['temporali', 'frane e allagamenti', 'piena dei fiumi']) add(`allerta ${l} della protezione civile per ${r}`);
  for (const c of range(50, 260, 1)) add(sayPrice(c / 100));
  add('distributore più economico', 'tra 950 metri', 'rallenta', 'attenzione', 'novità sul percorso', 'entri in una zona a traffico limitato', 'inizia il tutor', 'sei nel tutor', 'fine del tutor', 'lunga', 'poi si stringe', 'curva stretta',
    'sole basso davanti', 'tieni più distanza', 'guidi da più di due ore', 'fai una pausa', 'andiamo a piedi', 'partiamo', 'ricalcolo',
    'stai arrivando', 'arrivi', 'direzione bologna', 'area di servizio', 'area di sosta', ...LINK);
  return (cache = out);
}

const DIST = /\btra (?:un chilometro|\d+(?: virgola \d+)? (?:metri|chilometri))\b/;

export function split(text: string): Part[] {
  const F = fixed(), out: Part[] = [];
  const t = clean(text).replace(/media massima/, 'massima');
  for (const clause of t.split(/\s*[,.:;]\s*/).filter(Boolean)) {
    if (F.has(clause)) {
      out.push({ key: clause });
      continue;
    }
    const m = DIST.exec(clause);
    const bits = m ? [clause.slice(0, m.index), m[0], clause.slice(m.index + m[0].length)] : [clause];
    for (const raw of bits) {
      const b = raw.trim();
      if (!b) continue;
      if (F.has(b)) out.push({ key: b });
      else if (b.startsWith('direzione ')) out.push({ key: b, name: true });
      else {
        // il pezzo fisso più lungo con cui comincia; il resto è il nome della strada
        const w = b.split(' ');
        let n = w.length - 1;
        while (n > 0 && !F.has(w.slice(0, n).join(' '))) n--;
        const head = w.slice(0, n).join(' '), rest = w.slice(n).join(' ').replace(/^(?:in|su|per|da|verso) /, '');
        if (head) out.push({ key: head, ...(LINK.includes(head) ? { needsNext: true } : {}) });
        if (rest) out.push({ key: rest, name: true });
      }
    }
  }
  return out;
}

export const BUCKETS = 1024;
/** Cassetto in cui sta un nome (FNV-1a): lo calcola uguale anche scripts/voce.py. */
export function bucket(key: string): string {
  let h = 0x811c9dc5;
  for (const b of new TextEncoder().encode(key)) h = Math.imul(h ^ b, 0x01000193) >>> 0;
  return (h % BUCKETS).toString(16).padStart(3, '0');
}
/** Archivio: 4 byte di lunghezza, indice JSON {pezzo: [inizio, lunghezza]}, poi gli mp3 in fila. */
export function openPack(buf: ArrayBuffer): Map<string, ArrayBuffer> {
  const n = new DataView(buf).getUint32(0, true), idx = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n))) as Record<string, [number, number]>;
  return new Map(Object.entries(idx).map(([k, [a, l]]) => [k, buf.slice(4 + n + a, 4 + n + a + l)]));
}
