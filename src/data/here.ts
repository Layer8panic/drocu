/** Altitudine e temperatura nel punto in cui sei. */
import type { Fix, LL } from '../core/types.ts';
import { dist } from '../core/geo.ts';
import { json } from './net.ts';
import { metNo } from './weather.ts';

export interface Here { alt: number | null; temp: number | null }

// iPhone dà l'altitudine sul livello del mare; altri telefoni quella sull'ellissoide, sbagliata di circa 45 m in Italia
const seaLevel = typeof navigator !== 'undefined' && /iPhone|iPad|Macintosh/.test(navigator.userAgent);

const ground = (p: LL) =>
  json<{ height: (number | null)[] }>(`https://valhalla1.openstreetmap.de/height?json=${encodeURIComponent(JSON.stringify({ shape: [{ lat: +p.lat.toFixed(5), lon: +p.lng.toFixed(5) }] }))}`, { gap: 1050, ms: 8000 }).then((r) => r.height[0]);

async function air(p: LL, alt: number | null): Promise<number> {
  try {
    const r = await json<{ current: { temperature_2m: number } }>(`https://api.open-meteo.com/v1/forecast?latitude=${p.lat.toFixed(4)}&longitude=${p.lng.toFixed(4)}&current=temperature_2m${alt === null ? '' : `&elevation=${Math.round(alt)}`}`, { ms: 8000 });
    return r.current.temperature_2m;
  } catch {
    return (await metNo(p, alt))[0].temp;
  }
}

/** Chiede solo quando serve: quota ogni 250 m se il GPS non basta, temperatura ogni 10 minuti, 3 km o 80 m di dislivello. */
export class HereWatch {
  private h: Here = { alt: null, temp: null };
  private g: { p: LL; t: number } | null = null;
  private a: { p: LL; t: number; alt: number | null } | null = null;
  private tried = { g: 0, a: 0 };
  private busy = { g: false, a: false };
  private onChange: (h: Here) => void;
  constructor(onChange: (h: Here) => void) {
    this.onChange = onChange;
  }
  private put(p: Partial<Here>) {
    const n = { ...this.h, ...p };
    if (n.alt === this.h.alt && n.temp === this.h.temp) return;
    this.onChange((this.h = n));
  }
  private last: Fix | null = null;
  /** Da fermo il GPS tace: ogni tanto si ripassa con l'ultima posizione. */
  again = () => void (this.last && this.update(this.last));
  update(f: Fix, now = Date.now()) {
    this.last = f;
    if (seaLevel && f.alt !== undefined && (f.altAcc ?? 99) <= 15) {
      this.put({ alt: this.h.alt === null || Math.abs(this.h.alt - f.alt) > 40 ? f.alt : this.h.alt + (f.alt - this.h.alt) * 0.3 });
      this.g = { p: f, t: now };
    } else if (!this.busy.g && now - this.tried.g > 5000 && (!this.g || dist(this.g.p, f) > 250)) {
      this.busy.g = true;
      this.tried.g = now;
      ground(f).then((alt) => {
        if (alt === null) return;
        this.g = { p: f, t: now };
        this.put({ alt });
      }).catch(() => {}).finally(() => {
        this.busy.g = false;
        this.again();
      });
    }
    // un dato vecchio non si mostra
    if (this.g && dist(this.g.p, f) > 2000) this.put({ alt: null });
    if (this.a && (now - this.a.t > 40 * 60_000 || dist(this.a.p, f) > 20_000)) this.put({ temp: null });

    const alt = this.h.alt;
    const stale = !this.a || now - this.a.t > 600_000 || dist(this.a.p, f) > 3000 || (alt !== null && Math.abs(alt - (this.a.alt ?? -999)) > 80);
    // si aspetta un attimo la quota: serve a correggere la temperatura
    if (!stale || this.busy.a || now - this.tried.a < 60_000 || (alt === null && this.busy.g)) return;
    this.busy.a = true;
    this.tried.a = now;
    air(f, alt).then((temp) => {
      this.a = { p: f, t: now, alt };
      this.put({ temp });
    }).catch(() => {}).finally(() => (this.busy.a = false));
  }
}
