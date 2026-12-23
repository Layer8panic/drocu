/** Radar delle precipitazioni (RainViewer): le ultime due ore, un'immagine ogni dieci minuti. */
import { json } from './net.ts';
interface Maps { host: string; radar: { past: { time: number; path: string }[] } }
let got: { t: number; p: Promise<{ t: number; url: string }[]> } | null = null;
export function radar(): Promise<{ t: number; url: string }[]> {
  if (!got || Date.now() - got.t > 4 * 60_000) {
    const p = json<Maps>('https://api.rainviewer.com/public/weather-maps.json').then((r) => r.radar.past.map((x) => ({ t: x.time * 1000, url: `${r.host}${x.path}/512/{z}/{x}/{y}/2/1_1.png` })));
    got = { t: Date.now(), p };
    p.catch(() => (got = null));
  }
  return got.p;
}
