/** Tiene d'occhio il cielo attorno: ogni 15 secondi, solo con l'app davanti. */
import type { LL } from '../core/types.ts';
import { dist } from '../core/geo.ts';
import type { Craft } from '../data/sky.ts';
import { craftNear, KIND, service } from '../data/sky.ts';
import { NetError } from '../data/net.ts';
import * as S from './state.ts';

/** dove guardare quando la mappa è aperta altrove */
export const eye: { at: LL | null; km: number } = { at: null, km: 40 };
let busy = false;
export async function lookUp() {
  const s = S.settings.peek(), open = S.maps.peek() === 'sky';
  const at = (open && eye.at) || S.view.peek()?.fix || S.fix.peek();
  if (!s.keys.fly || !(s.planes || open)) return void (S.craft.peek().length && (S.craft.value = []));
  if (busy || !at || document.visibilityState !== 'visible' || S.mode.peek() === 'sim') return;
  busy = true;
  try {
    S.craft.value = (await craftNear(at, open ? eye.km : 40, s.keys.fly)).slice(0, 80);
    S.craftNote.value = '';
  } catch (e) {
    S.craftNote.value = e instanceof NetError && e.kind === 'key' ? 'La chiave di FlyItalyADSB non è valida: ricontrollala nel menu, Dati.' : 'Il servizio degli aerei non risponde, riprovo tra poco.';
    S.craft.value = S.craft.peek().filter((c) => Date.now() - c.seen < 90_000);
  } finally {
    busy = false;
  }
}
setInterval(() => void lookUp(), 15_000);
let key = '';
S.settings.subscribe((s) => key !== (key = s.keys.fly + s.planes) && void lookUp());
let had = false;
S.fix.subscribe((f) => f && !had && ((had = true), void lookUp()));

/** Quello che stai per sentire sopra la testa: vicino e basso. */
export function overhead(list: Craft[], at: LL | null): Craft | null {
  if (!at) return null;
  return list.filter((c) => c.alt !== null && c.alt < 3000).map((c) => ({ ...c, far: dist(at, c.at) })).filter((c) => c.far < 5000).sort((a, b) => a.far - b.far)[0] ?? null;
}
export const nameOf = (c: Craft) => service(c) || c.model || KIND[c.kind];
