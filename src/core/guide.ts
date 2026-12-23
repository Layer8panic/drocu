import type { Fix, LL, Route, RouteAlert, Settings, Step } from './types.ts';
import type { TutorView, Section } from './alerts.ts';
import { Tutor, sections, TEMPORARY } from './alerts.ts';
import type { Curve } from './curves.ts';
import { curveName, curveNote, curveShape, findCurves, mustSlow, noticeAt } from './curves.ts';
import type { Snap } from './geo.ts';
import { angle, dist, snap } from './geo.ts';
import { effective, spanAt } from './limits.ts';
import { brief, CAT, instruction, sayDist } from './format.ts';
import { sun } from './sun.ts';
import { SURFACE } from './road.ts';
import type { Surface } from './road.ts';

export interface Weather { along: number; at: number; temp: number; rain: number; wind: number; dir?: number; road?: number; surface?: Surface; cross?: number; side?: 'left' | 'right'; kind: 'thunder' | 'snow' | 'ice' | 'fog' | 'downpour' | 'rain' | 'wind' | null; cloudy: boolean }
export const WX: Record<NonNullable<Weather['kind']>, string> = { thunder: 'Temporale', snow: 'Neve', ice: 'Rischio ghiaccio', fog: 'Nebbia', downpour: 'Pioggia forte', rain: 'Pioggia', wind: 'Vento forte' };

export interface Tip { id: string; kind: 'curve' | 'limit' | 'sun' | 'weather' | 'break'; text: string; sub?: string; d?: number; strong: boolean; dir?: 'left' | 'right'; hairpin?: boolean }

export interface View {
  fix: Fix;
  snap: Snap | null;
  along: number;
  kmh: number;
  limit: number | null;
  guess: boolean;
  over: boolean;
  road: string;
  cls: Route['spans'][number]['cls'];
  step: Step | null;
  stepIn: number;
  after: Step | null;
  ahead: RouteAlert[];
  tutor: TutorView | null;
  tip: Tip | null;
  left: number;
  leftS: number;
  eta: number;
  arrived: boolean;
  off: boolean;
  ask: RouteAlert | null;
}

export interface Hooks {
  say(text: string, priority: number, key: string): void;
  beep(kind: 'over' | 'alert' | 'tutor' | 'turn'): void;
  reroute(from: LL, heading: number | null): void;
}

/** Tempo di percorrenza fino a un punto, dai tempi delle singole manovre. */
export function timeAt(r: Route, m: number): number {
  const s = r.steps;
  for (let i = s.length - 1; i >= 0; i--) {
    if (m < s[i].along) continue;
    const a = s[i], b = s[i + 1];
    const end = b ? b.along : r.dist, te = b ? b.t : r.time;
    return a.t + (end > a.along ? ((m - a.along) / (end - a.along)) * (te - a.t) : 0);
  }
  return 0;
}

/**
 * Il copilota: riceve posizioni, decide cosa mostrare e cosa dire.
 * Nessun accesso a browser o rete, così si prova con i test.
 */
export class Guide {
  route: Route;
  weather: Weather[] = [];
  /** aree di sosta lungo il percorso */
  stops: { along: number; name: string }[] = [];
  private s: Settings;
  private h: Hooks;
  private secs: Section[];
  private curves: Curve[];
  private tutor = new Tutor();
  private inTutor = false;
  private said = new Set<string>();
  private along?: number;
  private offCount = 0;
  private overSince = 0;
  private lastBeep = 0;
  private start = 0;
  asked = new Set<string>();
  /** si torna all'auto parcheggiata */
  toCar = false;
  /** il punto vero a cui si va: a piedi il percorso può finire sulla strada più vicina, con l'auto in fondo al piazzale */
  goal: LL | null = null;

  constructor(route: Route, settings: Settings, hooks: Hooks) {
    this.route = route;
    this.s = settings;
    this.h = hooks;
    this.secs = sections(route.alerts);
    this.curves = findCurves(route);
  }

  configure(s: Settings) {
    this.s = s;
  }
  /** Nuovi avvisi o limiti sullo stesso percorso: ciò che è già stato detto resta detto. */
  refresh(r: Route) {
    const fresh = r.alerts.filter((a) => TEMPORARY.has(a.cat) && !a.sources.includes('user') && !this.route.alerts.some((b) => b.id === a.id) && a.along > (this.along ?? 0) + 1500);
    if (r.spans !== this.route.spans) this.curves = findCurves(r);
    this.route = r;
    this.secs = sections(r.alerts);
    const f = fresh[0];
    if (f) this.once(`new${f.id}`, `Novità sul percorso: ${CAT[f.cat].say} tra ${sayDist(f.along - (this.along ?? 0))}`, 4);
  }

  private once(key: string, text: string, p: number): boolean {
    if (this.said.has(key)) return false;
    this.said.add(key);
    this.h.say(text, p, key);
    return true;
  }

  update(fix: Fix): View {
    const r = this.route, s = this.s;
    this.start ||= fix.t;
    const kmh = fix.speed * 3.6;
    const sn = snap(fix, r.pts, r.cum, this.along, fix.speed > 2 ? fix.heading : null);
    const along = sn ? sn.along : this.along ?? 0;

    // fuori percorso: tre posizioni di fila, tolleranza legata alla precisione del GPS
    const wide = Math.max(35, Math.min(70, fix.acc * 1.3));
    const wrongWay = !!sn && fix.speed > 4 && fix.heading !== null && angle(fix.heading, sn.heading) > 100;
    const off = !!sn && !fix.guess && fix.acc < 60 && (sn.off > (r.foot ? Math.max(40, fix.acc * 1.6) : wide) || (wrongWay && sn.off > 8));
    const gap = r.foot && this.goal ? dist(fix, this.goal) : Infinity;
    this.offCount = off && gap > 120 ? this.offCount + 1 : 0;
    // a piedi tra i palazzi il GPS balla: si aspetta un po' di più
    if (this.offCount >= (r.foot ? 7 : 3)) {
      this.offCount = 0;
      this.h.reroute(fix, fix.heading);
    }
    if (!off) this.along = along;

    const span = spanAt(r.spans, along);
    const wx = this.weather.reduce<Weather | null>((b, w) => (!b || Math.abs(w.along - along) < Math.abs(b.along - along) ? w : b), null);
    const rain = !!wx && Math.abs(wx.along - along) < 20_000 && wx.rain > 0.2;
    const limit = r.foot || off ? null : effective(span?.limit ?? null, span?.cls ?? 'urban', s, rain);
    const over = limit !== null && kmh > limit + s.tolerance;
    // un picco del GPS non basta: serve un secondo abbondante sopra il limite
    if (!over) this.overSince = 0;
    else this.overSince ||= fix.t;
    if (over && !span?.guess && s.overspeedBeep && fix.t - this.overSince >= 1200 && fix.t - this.lastBeep > 6000) {
      this.lastBeep = fix.t;
      this.h.beep('over');
    }

    const live = r.foot ? [] : r.alerts.filter((a) => !a.expires || a.expires > Date.now());
    if (!r.foot && !off) this.alerts(live, along, fix, s);
    const tutor = r.foot || off ? null : this.tutorStep(along, fix.t, s, rain);

    const idx = r.steps.findIndex((x) => x.along > along + 6 && x.kind !== 'cont');
    const step = idx >= 0 ? r.steps[idx] : r.steps[r.steps.length - 1] ?? null;
    const stepIn = step ? Math.max(0, step.along - along) : 0;
    const next = idx >= 0 ? r.steps.slice(idx + 1).find((x) => x.kind !== 'cont') ?? null : null;
    const after = next && step && next.along - step.along < (fix.speed > 20 ? 500 : 180) ? next : null;
    if (step && !off) this.turns(step, stepIn, after, fix, s);

    const left = Math.max(0, r.dist - along);
    const done = timeAt(r, along);
    const leftS = Math.max(0, (r.time - done) * (1 + (r.delay ?? 0) / Math.max(60, r.time)));
    const arrived = r.foot && this.goal ? gap < Math.max(12, Math.min(25, fix.acc)) : left < (r.foot ? Math.max(12, Math.min(25, fix.acc)) : 35) && (sn?.off ?? 99) < 60;
    if (arrived) this.once('arrived', this.toCar ? 'La tua auto è qui vicino' : 'Sei arrivato', 10);

    const ask = live.find((a) => TEMPORARY.has(a.cat) && !this.asked.has(a.id) && along - a.along > 50 && along - a.along < 600) ?? null;
    const tip = r.foot || off ? null : this.tips(along, fix, limit, wx, s);

    return {
      fix, snap: sn, along, kmh, limit, guess: !!span?.guess, over, road: span?.name ?? '', cls: span?.cls ?? 'urban', step, stepIn, after,
      ahead: live.filter((a) => a.along > along - 15), tutor, tip, left, leftS, eta: Date.now() + leftS * 1000, arrived, off: off && gap > 120, ask,
    };
  }

  private alerts(live: RouteAlert[], along: number, fix: Fix, s: Settings) {
    // si avvisa in secondi, non in metri: 800 m sono tanti in città e pochi a 130
    const far = Math.max(300, Math.min(1200, fix.speed * 22 * s.lead));
    const near = Math.max(90, Math.min(350, fix.speed * 7));
    for (const a of live) {
      const d = a.along - along;
      if (d < 0 || d > far) continue;
      if (a.cat === 'tutor_end') continue;
      const cap = effective(a.limit || null, 'primary', s);
      const lim = cap ? `, limite ${cap}` : '';
      const fast = !!cap && fix.speed * 3.6 > cap + s.tolerance;
      if (!this.said.has(`${a.id}1`)) {
        this.h.beep('alert');
        const text = a.cat === 'ztl' ? `Attenzione, tra ${sayDist(d)} entri in una zona a traffico limitato` : a.cat === 'tutor_start' ? `Tra ${sayDist(d)} inizia il Tutor${lim}` : `${cap1(CAT[a.cat].say)} tra ${sayDist(d)}${lim}`;
        this.once(`${a.id}1`, text, 8);
        if (d <= near) this.said.add(`${a.id}2`);
      } else if (d <= near && !this.said.has(`${a.id}2`)) {
        // il secondo avviso serve solo se stai andando troppo forte
        this.said.add(`${a.id}2`);
        if (fast) {
          this.h.beep('alert');
          this.h.say(`Rallenta, ${CAT[a.cat].say}${lim}`, 10, `${a.id}2`);
        }
      }
    }
  }

  private tutorStep(along: number, t: number, s: Settings, rain: boolean): TutorView | null {
    const v = this.tutor.update(this.secs, along, t, (n) => effective(n, n > 90 ? 'motorway' : 'primary', s, rain) ?? n);
    if (v && !this.inTutor) {
      this.h.beep('tutor');
      this.once(`tin${v.id}`, `Sei nel Tutor, media massima ${v.limit}`, 8);
    }
    if (!v && this.inTutor) this.h.say('Fine del Tutor', 5, `tout${along | 0}`);
    if (v?.over && v.pct > 0.08 && v.avg > v.limit + 2) {
      const slot = Math.floor(t / 60_000); // al massimo un richiamo al minuto
      this.once(`tov${v.id}${slot}`, `Media ${Math.round(v.avg)}${v.max !== null && v.max > 40 ? `, scendi a ${Math.floor(v.max / 5) * 5}` : ', rallenta'}`, 9);
    }
    this.inTutor = !!v;
    return v;
  }

  private turns(step: Step, d: number, after: Step | null, fix: Fix, s: Settings) {
    if (step.kind === 'arrive' && d < 35) return;
    const v = fix.speed;
    const key = `s${step.along | 0}`;
    const text = instruction(step, true);
    const low = text.charAt(0).toLowerCase() + text.slice(1);
    const then = after ? `, poi ${brief(after)}` : '';
    const final = Math.max(this.route.foot ? 20 : 45, v * 6);
    const mid = Math.max(this.route.foot ? 0 : 220, v * 20 * s.lead);
    if (d <= final) {
      if (this.once(`${key}f`, step.kind === 'arrive' ? 'Stai arrivando' : text + then, 9)) this.h.beep('turn');
      this.said.add(`${key}m`).add(`${key}l`);
    } else if (d <= mid && d > final + v * 6) {
      this.once(`${key}m`, step.kind === 'arrive' ? `Arrivi tra ${sayDist(d)}` : `Tra ${sayDist(d)} ${low}`, 6);
      this.said.add(`${key}l`);
    } else if (v > 22 && d <= 2050 && d > 1500) {
      this.once(`${key}l`, `Tra ${sayDist(d)} ${low}`, 5);
    }
  }

  private tips(along: number, fix: Fix, limit: number | null, wx: Weather | null, s: Settings): Tip | null {
    const out: Tip[] = [];
    const kmh = fix.speed * 3.6;
    // con il copilota tutte le curve vere dei tratti tortuosi, senza solo quelle in cui arrivi forte
    const i = this.curves.findIndex((c) => c.from > along - 5 && (s.rally ? mustSlow(c, kmh) || (c.twisty && c.grade <= 4) : (limit ?? 90) >= 70 && c.kmh <= kmh - 15));
    const c = this.curves[i];
    if (c) {
      const d = Math.max(0, c.from - along), at = noticeAt(c, fix.speed), slow = mustSlow(c, kmh);
      const name = curveName(c);
      if (d < at + fix.speed * 4) out.push({ id: c.id, kind: 'curve', dir: c.dir, hairpin: c.grade === 1, text: cap1(name), sub: [curveShape(c), slow && `scendi a ${c.kmh}`].filter(Boolean).join(', '), d, strong: slow });
      if (d <= at && !this.said.has(c.id)) {
        const n = curveNote(this.curves, i, d, kmh);
        n.ids.forEach((x) => this.said.add(x));
        this.h.say(n.text, slow ? 9 : 7, `p${c.id}`);
      }
    }
    const next = this.route.spans.find((x) => x.from > along && x.from - along < Math.max(200, fix.speed * 12) && !x.guess && x.limit !== null);
    const nl = next ? effective(next.limit, next.cls, s) : null;
    if (next && nl && limit && nl < limit && kmh > nl + s.tolerance) out.push({ id: `l${next.from | 0}`, kind: 'limit', text: `Tra poco limite ${nl}`, d: next.from - along, strong: false });

    if (!wx?.cloudy && fix.heading !== null && fix.speed > 8) {
      const p = sun(Date.now(), fix);
      if (p.el > 0 && p.el < 13 && angle(p.az, fix.heading) < 25) {
        out.push({ id: 'sun', kind: 'sun', text: 'Sole basso davanti a te', strong: false });
        this.once(`sun${Math.floor(along / 25_000)}`, 'Sole basso davanti, tieni più distanza', 4);
      }
    }
    const w = this.weather.find((x) => x.kind && x.along > along - 3000 && x.along - along < (x.kind === 'rain' || x.kind === 'wind' ? 6000 : 25_000));
    if (w?.kind) {
      const d = Math.max(0, w.along - along);
      const strong = w.kind !== 'rain' && w.kind !== 'wind';
      out.push({ id: `w${w.along}`, kind: 'weather', text: `${WX[w.kind]} ${d < 3000 ? 'in zona' : `tra ${Math.round(d / 1000)} km`}`, sub: `${Math.round(w.temp)}°`, strong });
      if (strong) this.once(`w${w.kind}`, `${WX[w.kind]} ${d < 3000 ? 'in zona' : `tra ${Math.round(d / 1000)} chilometri`}`, 6);
    }
    // l'asfalto davanti: si dice quando peggiora rispetto a dove sei
    const bad = !w?.kind || w.kind === 'wind' ? this.weather.find((x) => x.surface && SURFACE[x.surface].grip <= 0.7 && x.along > along - 3000 && x.along - along < 15_000) : undefined;
    if (bad?.surface) {
      const d = Math.max(0, bad.along - along), f = SURFACE[bad.surface], strong = f.grip <= 0.5;
      out.push({ id: `a${bad.along}`, kind: 'weather', text: `${cap1(f.say)} ${d < 3000 ? 'in zona' : `tra ${Math.round(d / 1000)} km`}`, sub: strong ? 'Tieni più distanza' : `${Math.round(bad.road ?? bad.temp)}° sulla strada`, strong });
      this.once(`a${bad.surface}`, `${cap1(f.say)} ${d < 3000 ? 'in zona' : `tra ${Math.round(d / 1000)} chilometri`}`, 5);
    }
    const gust = this.weather.find((x) => (x.cross ?? 0) >= 50 && x.along > along - 3000 && x.along - along < 8000);
    if (gust) {
      const from = gust.side === 'left' ? 'sinistra' : 'destra';
      out.push({ id: `g${gust.along}`, kind: 'weather', text: `Vento forte da ${from}`, sub: `raffiche di traverso a ${Math.round(gust.cross!)} km/h`, strong: gust.cross! >= 70 });
      this.once(`g${from}${Math.floor(along / 40_000)}`, `Vento forte da ${from}`, 5);
    }
    const h = (fix.t - this.start) / 36e5;
    if (h >= 2) {
      const stop = this.stops.find((x) => x.along > along + 500);
      const where = stop ? `${stop.name} tra ${Math.max(1, Math.round((stop.along - along) / 1000))} km` : 'Fermati appena puoi';
      out.push({ id: 'break', kind: 'break', text: 'Guidi da più di due ore', sub: where, strong: false });
      this.once(`b${Math.floor(h)}`, `Guidi da più di due ore. ${stop ? `${stop.name} tra ${sayDist(stop.along - along)}` : 'Fai una pausa'}`, 5);
    }
    return out.sort((a, b) => +b.strong - +a.strong)[0] ?? null;
  }
}
const cap1 = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
