/** Percorso di prova: strada vera (Firenze → A1 → Barberino), avvisi di esempio. Funziona senza rete. */
import type { Alert, Cat, Route, Span } from '../core/types.ts';
import { pointAt } from '../core/geo.ts';
import { onRoute } from '../core/alerts.ts';
import type { VTrip } from '../core/parse.ts';
import { parseTrip } from '../core/parse.ts';
import data from './demo-route.json' with { type: 'json' };

export function demoRoute(): Route {
  const r = parseTrip(data.trip as unknown as VTrip, 'demo');
  const m = (i: number) => r.cum[Math.min(i, r.cum.length - 1)];
  const span = (a: number, b: number, limit: number, cls: Span['cls'], name?: string, tunnel?: boolean): Span => ({ from: a, to: b, limit, guess: false, cls, name, tunnel });
  const A1 = m(340), OUT = m(704);
  r.spans = [
    span(0, m(140), 50, 'urban', 'Via Francesco Baracca'), span(m(140), m(225), 50, 'urban', 'Viale Giovanni Luder'), span(m(225), m(264), 70, 'trunk', 'Viale Giovanni Luder'),
    span(m(264), m(276), 100, 'motorway', 'A11'), span(m(276), m(303), 60, 'motorway', 'A11'), span(m(303), A1, 40, 'motorway', 'Raccordo A1'),
    span(A1, A1 + 5200, 130, 'motorway', 'A1'), span(A1 + 5200, A1 + 6000, 110, 'motorway', 'A1', true), span(A1 + 6000, A1 + 14_800, 110, 'motorway', 'A1'),
    span(A1 + 14_800, A1 + 16_600, 80, 'motorway', 'A1'), span(A1 + 16_600, OUT, 130, 'motorway', 'A1'), span(OUT, m(757), 40, 'motorway', 'Uscita Barberino'),
    span(m(757), m(800), 70, 'secondary', 'Via del Lago (SP131)'), span(m(800), r.dist + 1, 50, 'urban', 'Via Antonio Gramsci'),
  ];
  r.spansReal = true;
  const now = Date.now();
  const ev = (cat: Cat, along: number, limit?: number, section?: string, note?: string, flip = false): Alert => {
    const p = pointAt(r.pts, r.cum, along);
    return { id: `d${cat}${along | 0}`, cat, at: p.at, heading: (p.heading + (flip ? 180 : 0)) % 360, limit, section, note, sources: ['demo'], updated: now };
  };
  r.alerts = onRoute([
    ev('red_light_camera', 1150, 50), ev('fixed_camera', m(225) + 1100, 70), ev('fixed_camera', m(225) + 1700, 70, undefined, 'Altra carreggiata: non deve suonare', true),
    ev('tutor_start', A1 + 1800, 130, 'demo'), ev('tutor_end', A1 + 11_800, 130, 'demo'), ev('roadwork', A1 + 14_800, 80, undefined, 'Corsia destra chiusa'),
    ev('mobile_camera', A1 + 15_700, 80), ev('congestion', OUT - 300, undefined, undefined, 'Coda in uscita'), ev('hazard', m(757) + 900, undefined, undefined, 'Oggetto sulla carreggiata'),
  ], r);
  r.name = 'A11, poi A1';
  return r;
}
