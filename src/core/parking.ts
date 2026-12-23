/** Capisce dove si è fermata l'auto: l'ultimo punto buono prima che tu cominci a camminare. */
import type { Fix, LL } from './types.ts';
import { bearing, dist, turn } from './geo.ts';

export interface Spot { at: LL; t: number; acc: number }
const DRIVE = 4; // m/s: più veloce di così non si cammina

export class Parker {
  spot: Spot | null = null;
  /** metri fatti in auto dall'ultimo parcheggio */
  km = 0;
  private fast: Fix | null = null;
  /** true quando il punto è cambiato */
  update(f: Fix): boolean {
    if (f.guess || f.acc > 80) return false;
    if (f.speed >= DRIVE) {
      if (this.fast && f.t - this.fast.t < 60_000) this.km += dist(this.fast, f);
      this.fast = f;
      this.spot = { at: { lat: f.lat, lng: f.lng }, t: f.t, acc: f.acc };
      return true;
    }
    // manovra di parcheggio: pochi metri e poco tempo dopo l'ultima andatura da auto. Poi stai già camminando
    if (!this.fast || !this.spot || dist(this.fast, f) > 70 || f.t - this.fast.t > 90_000) return false;
    if (f.speed > 1.2 || f.acc > this.spot.acc + 4) return false;
    this.spot = { at: { lat: f.lat, lng: f.lng }, t: f.t, acc: f.acc };
    return true;
  }
  /** Il parcheggio, se c'è stato davvero un viaggio in auto. Il punto resta vivo: magari stai ancora cercando posto. */
  take(min = 400): Spot | null {
    const s = this.km >= min ? this.spot : null;
    if (s) this.km = 0;
    return s;
  }
}

/** Tempo a piedi su una distanza in linea d'aria: le strade allungano di circa un terzo. */
export const walkS = (m: number, kmh: number) => (m * 1.33) / (kmh / 3.6);

/** Dov'è un punto rispetto a dove guardi. `heading` null = non lo si sa. */
export function aim(from: LL, to: LL, heading: number | null): { deg: number | null; words: string } {
  if (heading === null) return { deg: null, words: '' };
  const deg = turn(heading, bearing(from, to)), a = Math.abs(deg), side = deg < 0 ? 'sinistra' : 'destra';
  return { deg, words: a < 22 ? 'davanti a te' : a < 65 ? `avanti a ${side}` : a < 120 ? `a ${side}` : a < 155 ? `dietro a ${side}` : 'dietro di te' };
}

/** Evento per il calendario del telefono: suona anche con l'app chiusa. */
export function reminder(at: number, before: number, where: string): string {
  const z = (t: number) => new Date(t).toISOString().replace(/[-:]|\.\d+/g, '');
  const esc = (s: string) => s.replace(/([\\;,])/g, '\\$1').replace(/\n/g, '\\n');
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Drocu//IT', 'BEGIN:VEVENT', `UID:sosta-${at}@drocu`, `DTSTAMP:${z(Date.now())}`, `DTSTART:${z(at)}`, `DTEND:${z(at + 6e5)}`, 'SUMMARY:Scade la sosta dell’auto', `LOCATION:${esc(where)}`, 'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Torna all’auto', `TRIGGER:-PT${Math.max(1, Math.round(before))}M`, 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
}
