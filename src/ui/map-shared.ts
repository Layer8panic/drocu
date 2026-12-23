import type { LL } from '../core/types.ts';
export interface MapHandle { recenter(): void; fly(p: LL, zoom?: number): void; destroy(): void; /** la scheda grafica ha buttato via la mappa */ lost?(): boolean }
/** Spazio coperto dai pannelli, per centrare la mappa su ciò che resta visibile. */
export const inset = { top: 0, bottom: 0, left: 0 };
