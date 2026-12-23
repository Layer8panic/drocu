/** Dove conviene fare il pieno: conta il prezzo, ma anche la strada e il tempo per arrivarci. */
import type { Settings } from './types.ts';

export interface Pump { id: string; value: number; off: number; along: number; title: string }
export interface Advice<T extends Pump> { best: T; /** euro risparmiati su un pieno rispetto al distributore tipico della zona */ saving: number; /** il migliore vicino, per chi è in riserva */ soon: T | null }

export const TANK: Record<Settings['vehicle'], number> = { car: 40, moto: 13, truck: 300, ev: 40 };
const MINUTE = 0.1; // quanto vale un minuto, in euro: basta a non mandarti lontano per pochi centesimi

/** Spesa vera di un pieno in quel distributore, deviazione compresa. */
export function fillCost(p: Pump, s: Pick<Settings, 'vehicle' | 'consumption'>): number {
  const km = (p.off * 2 * 1.3) / 1000; // andata e ritorno, le strade non sono dritte
  return p.value * TANK[s.vehicle] + (km * s.consumption * p.value) / 100 + (km / 35) * 60 * MINUTE;
}

export function advise<T extends Pump>(list: T[], s: Pick<Settings, 'vehicle' | 'consumption'>, from = 0): Advice<T> | null {
  const ahead = list.filter((p) => p.along >= from && p.value > 0);
  if (!ahead.length) return null;
  const rank = [...ahead].sort((a, b) => fillCost(a, s) - fillCost(b, s));
  const prices = ahead.map((p) => p.value).sort((a, b) => a - b);
  const typical = prices[prices.length >> 1] * TANK[s.vehicle];
  const near = rank.find((p) => p.along - from < 20_000) ?? null;
  return { best: rank[0], saving: Math.max(0, typical - fillCost(rank[0], s)), soon: near && near.id !== rank[0].id ? near : null };
}

/** "un euro e 68 al litro", da dire a voce. */
export function sayPrice(v: number): string {
  const c = Math.round(v * 100), e = Math.floor(c / 100), r = c % 100;
  return `${e === 0 ? `${r} centesimi` : `${e === 1 ? 'un euro' : `${e} euro`}${r ? ` e ${r < 10 ? 'zero ' : ''}${r}` : ''}`} al litro`;
}
