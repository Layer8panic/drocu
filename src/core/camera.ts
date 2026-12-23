import { clamp01, lerp } from './geo.ts';

/** Zoom per velocità: più corri, più strada vedi (circa 25 secondi davanti a te). */
const STEPS = [[0, 17.8], [20, 17.5], [40, 16.9], [60, 16.4], [90, 15.7], [110, 15.2], [130, 14.7], [160, 14.4]];
export function speedZoom(kmh: number): number {
  const i = STEPS.findIndex(([k]) => kmh < k);
  if (i < 0) return STEPS[STEPS.length - 1][1];
  if (i === 0) return STEPS[0][1];
  const [a, za] = STEPS[i - 1], [b, zb] = STEPS[i];
  return lerp(za, zb, (kmh - a) / (b - a));
}

/** Verso una manovra si stringe piano piano, e prima se vai forte. 0 = lontana, 1 = ci sei. */
export function nearTurn(d: number, v: number): number {
  const far = 150 + v * 14, near = 40 + v * 4;
  return clamp01((far - d) / (far - near));
}
/** A piedi si guarda vicino, e vicinissimo quando si deve girare. */
export const walkZoom = (turnIn: number | null) => (turnIn === null ? 17.7 : lerp(17.7, 18.7, clamp01((90 - turnIn) / 60)));
export const driveZoom = (v: number, turnIn: number | null) => {
  const z = speedZoom(v * 3.6);
  return turnIn === null ? z : lerp(z, Math.max(z, 17.4), nearTurn(turnIn, v));
};
