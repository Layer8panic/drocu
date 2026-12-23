/** Come sarà l'asfalto quando ci passi: acqua rimasta dalle ore prima, temperatura della superficie, vento di traverso. È una stima, non una misura. */
export type Surface = 'dry' | 'damp' | 'wet' | 'pool' | 'ice' | 'snow';
export interface Hour { t: number; temp: number; road: number; dew: number; rain: number; snow: number; sun: number; wind: number; gust: number; dir: number; code: number; vis: number }

export const SURFACE: Record<Surface, { name: string; say: string; tone: string; /** aderenza rispetto all'asciutto */ grip: number }> = {
  dry: { name: 'Asciutto', say: 'asfalto asciutto', tone: 'ok', grip: 1 },
  damp: { name: 'Umido', say: 'asfalto umido', tone: 'blue', grip: 0.85 },
  wet: { name: 'Bagnato', say: 'asfalto bagnato', tone: 'blue', grip: 0.7 },
  pool: { name: 'Molta acqua', say: 'molta acqua sull’asfalto', tone: 'violet', grip: 0.5 },
  snow: { name: 'Neve', say: 'neve sull’asfalto', tone: 'white', grip: 0.3 },
  ice: { name: 'Rischio ghiaccio', say: 'rischio ghiaccio sull’asfalto', tone: 'red', grip: 0.15 },
};

/** `hours`: le ore fino a quella del passaggio compresa, dalla più vecchia. */
export function surface(hours: Hour[]): Surface {
  let water = 0, snow = 0; // mm e cm
  for (const h of hours) {
    const dries = 0.12 + Math.max(0, h.road) * 0.018 + h.sun / 900 + h.wind * 0.008; // mm in un'ora
    water = Math.min(6, Math.max(0, water + h.rain - dries));
    snow = Math.max(0, snow + h.snow - Math.max(0, h.road) * 0.4);
  }
  const h = hours[hours.length - 1];
  if (!h) return 'dry';
  if (snow > 0.3 && h.road <= 1.5) return 'snow';
  if (h.road <= 0.5 && (water > 0.03 || h.rain > 0 || (h.road <= h.dew && h.dew > -8))) return 'ice';
  if (water > 2 || h.rain >= 4) return 'pool';
  if (water > 0.3 || h.rain >= 0.3) return 'wet';
  if (water > 0.04 || h.rain > 0) return 'damp';
  return 'dry';
}

/** Raffica di traverso rispetto alla strada (km/h) e da che lato arriva. `dir` è da dove soffia, come nei bollettini. */
export function crosswind(gust: number, dir: number, heading: number): { cross: number; side: 'left' | 'right' } {
  const a = ((dir - heading) * Math.PI) / 180, x = Math.sin(a) * gust;
  return { cross: Math.abs(x), side: x > 0 ? 'right' : 'left' };
}
