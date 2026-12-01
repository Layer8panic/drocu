/**
 * Copilota rally: trasforma la geometria del percorso in note di guida
 * ("destra 3 lunga, e sinistra 2 stringe"), come le legge un navigatore di rally.
 *
 * Scala: 1 = tornante/curva strettissima … 6 = curva appena accennata.
 * Si attiva solo nei tratti tortuosi fuori città (almeno 4 curve per km).
 */
import type { NavRoute } from '../types/navigation';
import { bearing, pointAlong } from './geoMath';

export interface PaceNote {
  id: string;
  alongM: number;
  endM: number;
  dir: 'left' | 'right';
  grade: 1 | 2 | 3 | 4 | 5 | 6;
  long: boolean;
  tightens: boolean;
  opens: boolean;
  /** unita alla successiva ("e") perché la successiva arriva subito */
  intoNext: boolean;
  text: string;
  short: string;
}

const STEP = 10;

function signedTurn(a: number, b: number): number {
  return ((b - a + 540) % 360) - 180; // positivo = destra
}

function gradeFor(radius: number): PaceNote['grade'] {
  if (radius < 22) return 1;
  if (radius < 40) return 2;
  if (radius < 65) return 3;
  if (radius < 100) return 4;
  if (radius < 160) return 5;
  return 6;
}

export function computePaceNotes(route: NavRoute): PaceNote[] {
  const total = route.distanceM;
  if (total < 500) return [];
  // direzione ogni 10 m, levigata su 3 campioni per togliere il rumore dei vertici
  const headings: number[] = [];
  for (let d = 0; d + STEP <= total; d += STEP) {
    const a = pointAlong(route.geometry, route.cumulative, d).point;
    const b = pointAlong(route.geometry, route.cumulative, d + STEP).point;
    headings.push(bearing(a, b));
  }
  const rate: number[] = headings.map((h, i) => {
    const prev = headings[Math.max(0, i - 2)];
    const next = headings[Math.min(headings.length - 1, i + 2)];
    const span = (Math.min(headings.length - 1, i + 2) - Math.max(0, i - 2)) * STEP;
    return span > 0 ? signedTurn(prev, next) / span : 0; // gradi al metro
  });

  const maneuvers = route.steps.filter((s) => s.type !== 'continue' && s.type !== 'depart' && s.type !== 'arrive').map((s) => s.distanceAlongM);
  const raw: Omit<PaceNote, 'intoNext' | 'text' | 'short' | 'id'>[] = [];
  let i = 0;
  while (i < rate.length) {
    const r = rate[i];
    if (Math.abs(r) < 0.35) {
      i++;
      continue;
    }
    const dir = r > 0 ? 'right' : 'left';
    const start = i;
    const radii: number[] = [];
    let angle = 0;
    while (i < rate.length && Math.sign(rate[i]) === Math.sign(r) && Math.abs(rate[i]) >= 0.25) {
      angle += rate[i] * STEP;
      radii.push(180 / (Math.PI * Math.abs(rate[i])));
      i++;
    }
    const startM = start * STEP;
    const endM = i * STEP;
    if (Math.abs(angle) < 25) continue;
    if (maneuvers.some((m) => m > startM - 60 && m < endM + 60)) continue; // incrocio, non curva
    const limit = route.speedLimits.find((s) => startM >= s.fromM && startM < s.toM);
    if (limit && limit.roadClass === 'urban') continue;
    const minR = Math.min(...radii);
    const third = Math.max(1, Math.floor(radii.length / 3));
    const first = radii.slice(0, third).reduce((s, x) => s + x, 0) / third;
    const lastR = radii.slice(-third).reduce((s, x) => s + x, 0) / third;
    raw.push({
      alongM: startM,
      endM,
      dir,
      grade: gradeFor(minR),
      long: endM - startM > 120 || Math.abs(angle) > 120,
      tightens: lastR < first * 0.65,
      opens: lastR > first * 1.5,
    });
  }

  // solo dove le curve sono fitte: almeno 4 in un chilometro
  const twisty = raw.filter((n) => raw.filter((m) => Math.abs(m.alongM - n.alongM) < 500).length >= 4);

  return twisty.map((n, k) => {
    const next = twisty[k + 1];
    const intoNext = !!next && next.alongM - n.endM < 40;
    const dirTxt = n.dir === 'right' ? 'destra' : 'sinistra';
    const extra = [n.long ? 'lunga' : '', n.tightens ? 'stringe' : n.opens ? 'si apre' : ''].filter(Boolean).join(' ');
    const text = `${dirTxt} ${n.grade}${extra ? ' ' + extra : ''}`;
    const short = `${n.dir === 'right' ? 'D' : 'S'}${n.grade}${n.long ? ' L' : ''}${n.tightens ? ' ↘' : n.opens ? ' ↗' : ''}`;
    return { ...n, id: `pn-${Math.round(n.alongM)}`, intoNext, text, short };
  });
}

/** Testo da dire: unisce le curve concatenate ("destra 3, e sinistra 2 stringe"). */
export function speechFor(notes: PaceNote[], from: number): { text: string; ids: string[] } {
  const parts: string[] = [];
  const ids: string[] = [];
  let k = from;
  while (k < notes.length && parts.length < 3) {
    parts.push(notes[k].text);
    ids.push(notes[k].id);
    if (!notes[k].intoNext) break;
    k++;
  }
  return { text: parts.join(', e '), ids };
}
