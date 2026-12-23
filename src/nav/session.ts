/** Regia: collega GPS, percorsi, copilota e voce. */
import { batch } from '@preact/signals';
import type { Alert, Cat, Fix, LL, Route, RouteAlert } from '../core/types.ts';
import { aheadFree, dedupe, matchWay, onRoute, TEMPORARY, Tutor, zonesOnRoute } from '../core/alerts.ts';
import type { Match } from '../core/alerts.ts';
import { dist, pointAt, move } from '../core/geo.ts';
import { effective, spanAt } from '../core/limits.ts';
import { Guide } from '../core/guide.ts';
import { best } from '../core/metrics.ts';
import { CAT, LEVEL, sayDist } from '../core/format.ts';
import { advise, sayPrice } from '../core/refuel.ts';
import { Parker, walkS } from '../core/parking.ts';
import { reloadData, warningOn, loadCameras, poisNear, loadZones, poisOnRoute, typicalPrice } from '../data/bundle.ts';
import { loadClimb, loadSpans, plan, replan } from '../data/routing.ts';
import type { Place } from '../data/routing.ts';
import { boxes, hereKey, incidents, tomtomKey } from '../data/traffic.ts';
import { HereWatch } from '../data/here.ts';
import { betterLater, forecast, series } from '../data/weather.ts';
import type { Series } from '../data/weather.ts';
import { waysAround, wayHere } from '../data/roads.ts';
import { dismiss, report, reports, visible } from '../data/reports.ts';
import { recents, reverse } from '../data/search.ts';
import { demoRoute } from '../data/demo.ts';
import { local, NetError } from '../data/net.ts';
import { awake, compass, Locator } from './device.ts';
import { instruction } from '../core/format.ts';
import { isWho, prepare } from './recorded.ts';
import { beep, hush, loud, resume as audio, say, unlock, voice } from './voice.ts';
import * as S from './state.ts';

let job = new AbortController();
let guide: Guide | null = null;
let live: Alert[] = [];
let timers: ReturnType<typeof setInterval>[] = [];
let stats = { t0: 0, max: 0, m: 0, last: null as Fix | null };

const locator = new Locator(onFix, (g) => {
  // con il segnale perso si continua a stimare, lo dice la vista
  if (S.gps.peek() !== g) S.gps.value = g;
});

S.settings.subscribe((s) => {
  voice.uri = s.voice;
  voice.rate = s.rate;
  if (s.muted && !voice.muted) hush();
  voice.muted = s.muted;
  if (S.driving.peek()) loud(s.loud && !s.muted);
  if (isWho(s.voice)) prepare(s.voice);
  guide?.configure(s);
});

const spot = new HereWatch((h) => (S.here.value = h));
setInterval(spot.again, 60_000);
S.fix.subscribe((f) => f && S.mode.peek() !== 'sim' && spot.update(f));
S.view.subscribe((v) => v && S.mode.peek() === 'sim' && spot.update(v.fix));

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  audio();
  locator.wake();
  void refreshData();
  if (S.driving.peek()) loud(S.settings.peek().loud && !S.settings.peek().muted);
});

export const locate = () => locator.start();
let compassOn = false;
export function firstTouch() {
  unlock();
  if (compassOn) return;
  compassOn = true;
  void compass((d) => (S.compassDeg.value = d)).then((ok) => (compassOn = ok));
}

/* ------------------------------ avvisi ------------------------------ */

async function alertsFor(r: Route): Promise<RouteAlert[]> {
  if (r.foot) return [];
  if (r.engine === 'demo') return [...r.alerts.filter((a) => a.sources.includes('demo')), ...onRoute(visible(reports()), r, 60)].sort((a, b) => a.along - b.along);
  const [cams, zones] = await Promise.all([loadCameras().then((c) => [...c.grid.along(r.pts, r.cum)], () => []), loadZones().catch(() => [])]);
  const list = onRoute(dedupe(visible([...reports(), ...cams, ...live])), r);
  const z = zonesOnRoute(zones, r).map<RouteAlert>((x) => ({ id: `z${x.zone.name}`, cat: 'ztl', at: pointAt(r.pts, r.cum, x.along).at, along: x.along, sources: ['osm'], updated: 0, note: [x.zone.name, x.zone.hours && `orari: ${x.zone.hours}`].filter(Boolean).join(', ') }));
  return [...list, ...z].sort((a, b) => a.along - b.along);
}

function patch(id: string, p: Partial<Route>) {
  S.routes.value = S.routes.peek().map((r) => (r.id === id ? { ...r, ...p } : r));
  const r = S.active.peek();
  if (guide && r && r.id === id) guide.refresh(r);
}

/** Riempie un percorso con ciò che arriva dopo: avvisi, limiti veri, salita. */
async function enrich(r: Route, signal: AbortSignal) {
  const s = S.settings.peek();
  patch(r.id, { alerts: await alertsFor(r) });
  if (r.engine === 'demo') return;
  if (r.foot) return void (await loadClimb(r, signal).then((climb) => patch(r.id, { climb }), () => {}));
  await loadSpans(r, s, signal).then((spans) => patch(r.id, { spans, spansReal: spans.some((x) => !x.guess) }), () => {});
  if (r.climb === undefined) await loadClimb(r, signal).then((climb) => patch(r.id, { climb }), () => {});
}

/** Se i limiti veri non sono arrivati al primo colpo si richiedono: guidare su limiti dedotti è un ripiego. */
async function retrySpans() {
  const r = S.active.peek();
  if (!r || r.spansReal || r.foot || r.engine === 'demo') return;
  await loadSpans(r, S.settings.peek(), job.signal).then((spans) => spans.some((x) => !x.guess) && patch(r.id, { spans, spansReal: true }), () => {});
}

/** Cerca incidenti, code e lavori. `near`: solo i prossimi 35 km, da fare spesso; altrimenti tutto il percorso. */
let looking = false;
async function refreshLive(near = false) {
  const r = S.active.peek(), s = S.settings.peek(), f = S.fix.peek();
  if (looking || r?.foot || r?.engine === 'demo' || (!r && !f) || (!tomtomKey(s) && !hereKey(s))) return;
  // senza destinazione si guarda un quadrato di ~16 km attorno a te
  const line = r ?? { pts: [move(f!, 11_000, 225), move(f!, 11_000, 45)], cum: [0, 22_000], dist: 22_000 };
  const from = r ? S.view.peek()?.along ?? 0 : 0;
  looking = true;
  try {
    const found = await incidents(line, from, s, job.signal, near ? 1 : 6);
    if ((S.active.peek()?.id ?? '') !== (r?.id ?? '')) return;
    const b = boxes(line, from, near ? 1 : 6);
    const seen = (a: Alert) => b.some((x) => a.at.lat >= x.s && a.at.lat <= x.n && a.at.lng >= x.w && a.at.lng <= x.e);
    // dove si è appena guardato vale solo ciò che c'è adesso: gli incidenti risolti spariscono
    live = [...found, ...live.filter((a) => !seen(a) && !found.some((x) => x.id === a.id))];
    S.liveAt.value = Date.now();
    if (r) patch(r.id, { alerts: await alertsFor(r) });
  } catch {
    /* senza rete: al prossimo chilometro */
  } finally {
    looking = false;
  }
}

let lookedAt = 0, dataAt = Date.now();
/** Ogni chilometro, in silenzio: prima il tratto davanti, e ogni tanto anche il resto. */
function everyKm(m: number) {
  if (Math.abs(m - lookedAt) < 1000) return;
  lookedAt = m;
  void refreshLive(true);
}
/** Rilegge autovelox, ZTL, prezzi e allerte pubblicati, e rifà gli avvisi del percorso. */
export async function refreshData(force = false) {
  if (!force && Date.now() - dataAt < 10 * 60_000) return;
  dataAt = Date.now();
  reloadData();
  cams = null;
  fillFor = '';
  void adviseFill();
  const r = S.active.peek();
  if (!r || r.foot || r.engine === 'demo') return;
  const alerts = await alertsFor(r);
  if (alerts.length || !r.alerts.length) patch(r.id, { alerts });
  warningOn(r).then((w) => S.activeId.peek() === r.id && (S.warning.value = w), () => {});
}

/* --------------------------- pianificazione --------------------------- */

export async function go(to: Place, o: { stops?: Place[]; from?: Place | null; foot?: boolean } = {}) {
  job.abort();
  job = new AbortController();
  const { signal } = job;
  const s = S.settings.peek();
  if (S.driving.peek()) stop(false);
  batch(() => {
    S.trip.value = { to, stops: o.stops ?? [], from: o.from ?? null, foot: o.foot };
    S.mode.value = 'plan';
    S.routes.value = [];
    S.activeId.value = '';
    S.weather.value = [];
    S.departIn.value = 0;
    S.pois.value = [];
    S.pin.value = null;
    S.problem.value = '';
    S.planning.value = true;
    S.more.value = true;
  });
  live = [];
  if (!S.toCar.peek()) recents.add(to);
  S.onward.value = null;
  const from = o.from?.at ?? (await here());
  if (signal.aborted) return;
  if (!from) {
    S.planning.value = false;
    S.more.value = false;
    S.problem.value = S.gps.peek() === 'denied' ? 'Il telefono non mi dà la posizione. Attivala per questo sito nelle impostazioni di Safari, oppure scegli da dove parti.' : 'Non trovo ancora la tua posizione. Riprova all’aperto o scegli da dove parti.';
    return;
  }
  void typicalPrice(from, s).then((p) => (S.price.value = p));
  touched = false;
  const seen = new Set<string>();
  let chain = Promise.resolve();
  const show = (list: Route[]) => {
    // partito prima che finisse il calcolo: le alternative non interessano più
    if (signal.aborted || S.driving.peek()) return;
    batch(() => {
      const old = new Map(S.routes.peek().map((r) => [r.id, r]));
      S.routes.value = list.map((r) => old.get(r.id) ?? r);
      if (!touched || !S.active.peek()) pick(false);
      S.planning.value = false;
    });
    const fresh = list.filter((r) => !seen.has(r.id)).sort((x, y) => +(y.id === S.activeId.peek()) - +(x.id === S.activeId.peek()));
    for (const r of fresh) {
      seen.add(r.id);
      chain = chain.then(() => (signal.aborted || (S.driving.peek() && S.activeId.peek() !== r.id) ? undefined : enrich(r, signal)));
    }
  };
  try {
    await plan({ from, to, stops: o.stops ?? [], foot: o.foot }, s, signal, show);
    await chain;
    if (!touched && !S.driving.peek()) pick(false);
  } catch (e) {
    if (signal.aborted) return;
    if (!S.routes.peek().length) S.problem.value = e instanceof NetError ? { offline: 'Non raggiungo i server dei percorsi. Controlla la rete e riprova.', timeout: 'I server dei percorsi non rispondono. Riprova tra poco.', busy: 'I server gratuiti sono pieni in questo momento. Riprova tra mezzo minuto.', key: 'La chiave del traffico non è valida. Controllala nelle impostazioni.', http: 'Non trovo una strada per arrivarci in auto.' }[e.kind] : 'Qualcosa è andato storto nel calcolo. Riprova.';
  } finally {
    if (!signal.aborted) {
      S.planning.value = false;
      S.more.value = false;
    }
  }
}
let touched = false;

/** Sceglie il percorso migliore per il criterio attuale. */
export function pick(user = true) {
  if (user) touched = true;
  const s = S.settings.peek();
  const r = best(S.routes.peek(), s.goal, s, S.price.peek() ?? 1.8);
  if (r && r.id !== S.activeId.peek()) S.activeId.value = r.id;
}
export function select(id: string) {
  touched = true;
  S.activeId.value = id;
}

// meteo e luoghi seguono il percorso scelto
let wxFor = '';
let wx: { id: string; s: Series } | null = null;
function putWeather() {
  const r = S.active.peek();
  if (!r || wx?.id !== r.id) return;
  S.weather.value = forecast(r, wx.s, Date.now() + (S.driving.peek() ? 0 : S.departIn.peek() * 36e5));
  if (guide) guide.weather = S.weather.peek();
}
/** Previsione lungo il percorso, punto per punto e ora per ora: serve a sapere come sarà l'asfalto quando ci passi. */
async function loadWeather(r: Route, from: number, signal?: AbortSignal) {
  try {
    const s = await series(r, from, signal);
    if (S.activeId.peek() !== r.id) return;
    wx = { id: r.id, s };
    if (!S.driving.peek() && !r.foot) S.later.value = betterLater(r, s);
    putWeather();
  } catch {
    /* niente meteo: il viaggio va avanti lo stesso */
  }
}
S.departIn.subscribe(putWeather);
S.activeId.subscribe((id) => {
  if (!id || id === wxFor) return;
  wxFor = id;
  S.weather.value = [];
  S.pois.value = [];
  S.warning.value = null;
  S.later.value = null;
  const r = S.active.peek();
  if (!r) return;
  if (r.foot) return void loadWeather(r, 0, job.signal);
  if (r.engine !== 'demo') warningOn(r).then((w) => S.activeId.peek() === id && (S.warning.value = w), () => {});
  void loadWeather(r, 0, job.signal);
  void refreshLive();
});

/* ---- il pieno: sempre pronto il consiglio più conveniente ---- */
let fillAt: LL | null = null, fillFor = '';
async function adviseFill() {
  const s = S.settings.peek(), r = S.active.peek(), f = S.fix.peek();
  if (s.vehicle === 'ev' || r?.foot || r?.engine === 'demo') return void (S.fill.value = null);
  const id = r ? `${r.id}${r.spansReal}${s.fuel}` : `qui${s.fuel}`;
  const along = r ? S.view.peek()?.along ?? 0 : 0;
  if (!r && (!f || (fillFor === id && fillAt && dist(fillAt, f) < 1500))) return;
  [fillAt, fillFor] = [f, id];
  try {
    const list = r ? await poisOnRoute('fuel', r, s) : (await poisNear('fuel', f!, s, 6)).filter((p) => !p.motorway);
    if ((S.active.peek()?.id ?? '') !== (r?.id ?? '')) return;
    const a = advise(list, s, r ? along + 300 : 0);
    S.fill.value = a && { ...a, near: r ? [] : [...list].sort((x, y) => x.value - y.value).slice(0, 14) };
  } catch {
    fillFor = ''; // prezzi non ancora sul telefono: si riprova
  }
}
S.active.subscribe(() => void adviseFill());
S.fix.subscribe((f) => f && !S.active.peek() && void adviseFill());
setInterval(() => void adviseFill(), 60_000);
let fuelKey = '';
S.settings.subscribe((s) => {
  if (fuelKey !== (fuelKey = s.fuel + s.vehicle + s.consumption)) void adviseFill();
});
const toldFill = new Set<string>();
/** In viaggio lo dice una volta, quando c'è ancora tempo per decidere. */
function tellFill(along: number, speed: number) {
  const b = S.fill.peek()?.best;
  if (!b || toldFill.has(b.id)) return;
  const d = b.along - along;
  if (d < 400 || d > Math.max(2500, speed * 110)) return;
  toldFill.add(b.id);
  say(`Distributore più economico tra ${sayDist(d)}, ${sayPrice(b.value)}`, 4);
}

export async function here(): Promise<LL | null> {
  const f = S.fix.peek();
  if (f && Date.now() - f.t < 90_000) return f;
  locator.start();
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 200));
    if (S.fix.peek()) return S.fix.peek();
    if (S.gps.peek() === 'denied' || S.gps.peek() === 'none') return null;
  }
  return null;
}

export function home() {
  job.abort();
  batch(() => {
    S.mode.value = 'home';
    S.trip.value = null;
    S.routes.value = [];
    S.activeId.value = '';
    S.planning.value = false;
    S.more.value = false;
    S.problem.value = '';
    S.pois.value = [];
    S.follow.value = true;
  });
  wxFor = '';
}

/* ------------------------------- guida ------------------------------- */

const hooks = {
  say: (t: string, p: number) => say(t, p),
  beep: (k: Parameters<typeof beep>[0]) => void (S.settings.peek().muted || beep(k)),
  reroute: (from: LL, heading: number | null) => void reroute(from, heading),
};

function begin(r: Route) {
  const who = S.settings.peek().voice;
  if (isWho(who)) prepare(who, r.steps.slice(0, 60).map((x) => instruction(x, true)));
  guide = new Guide(r, S.settings.peek(), hooks);
  guide.weather = S.weather.peek();
  guide.toCar = S.toCar.peek();
  guide.goal = r.foot ? S.trip.peek()?.to.at ?? null : null;
  if (r.engine !== 'demo' && r.dist > 60_000) void poisOnRoute('area', r, S.settings.peek()).then((a) => guide && (guide.stops = a.map((x) => ({ along: x.along, name: x.title }))), () => {});
}

export function start() {
  const r = S.active.peek();
  if (!r) return;
  touched = true;
  firstTouch();
  S.departIn.value = 0;
  stats = { t0: Date.now(), max: 0, m: 0, last: null };
  begin(r);
  batch(() => {
    S.mode.value = 'drive';
    S.follow.value = true;
    S.free.value = null;
  });
  awake(true);
  loud(S.settings.peek().loud && !S.settings.peek().muted);
  locator.start();
  local.set('drocu2.resume', { trip: S.trip.peek(), t: Date.now() });
  const first = r.steps[0]?.road;
  say(r.foot ? 'Andiamo a piedi' : first ? `Partiamo da ${first}` : 'Partiamo', 5);
  lookedAt = 0;
  void refreshData(true);
  void refreshLive();
  const w = S.warning.peek();
  if (w && w.level > 1) say(`Allerta ${LEVEL[w.level]} della Protezione Civile per ${w.risk}`, 6);
  const f = S.fix.peek();
  if (f) S.view.value = guide!.update(f);
  timers.push(setInterval(coast, 1000), setInterval(() => void retrySpans(), 60_000), setInterval(() => (void refreshLive(), void refreshData()), 5 * 60_000), setInterval(() => {
    const a = S.active.peek(), v = S.view.peek();
    if (a) void loadWeather(a, v?.along ?? 0);
  }, 15 * 60_000));
}

export function stop(log = true) {
  for (const t of timers) clearInterval(t);
  timers = [];
  hush();
  loud(false);
  awake(false);
  // ti fermi prima della meta: l'auto è qui, il resto lo fai a piedi
  const t = S.trip.peek(), here = S.fix.peek(), foot = S.active.peek()?.foot;
  if (log && S.mode.peek() === 'drive' && !foot && (here?.speed ?? 0) < 3 && !S.view.peek()?.arrived) {
    park(true);
    const d = t && here ? dist(here, t.to.at) : 0;
    if (t && S.parked.peek() && d > 60 && d < 4000) queueMicrotask(() => (S.onward.value = t.to));
  }
  const min = (Date.now() - stats.t0) / 60_000;
  if (log && S.mode.peek() === 'drive' && stats.m > (foot ? 200 : 500)) {
    const l = { t: stats.t0, to: S.trip.peek()?.to.title ?? '', km: stats.m / 1000, min, avg: stats.m / 1000 / (min / 60), max: stats.max };
    S.addLog(l);
    S.lastTrip.value = l;
  }
  guide = null;
  S.view.value = null;
  local.set('drocu2.resume', null);
  if (log) home();
}

function onFix(f: Fix) {
  const mode = S.mode.peek();
  if (mode !== 'sim') watchCar(f);
  if (mode !== 'sim') S.fix.value = f;
  if (mode === 'drive' && guide) return step(f);
  if (mode === 'home') freeDrive(f);
}

function step(f: Fix) {
  if (!guide) return;
  if (stats.last && !f.guess && f.acc < 50) stats.m += dist(stats.last, f);
  stats.max = Math.max(stats.max, f.acc < 30 ? f.speed * 3.6 : 0);
  stats.last = f;
  const v = guide.update(f);
  const was = S.view.peek()?.arrived;
  S.view.value = v;
  if (!v.off) tellFill(v.along, f.speed);
  everyKm(v.along);
  if (v.arrived && !was && S.mode.peek() === 'drive' && !guide.route.foot) park(true, S.trip.peek()?.to.title);
}

/** Senza segnale (galleria) si avanza sul percorso alla velocità di prima, e lo si dichiara. */
function coast() {
  const v = S.view.peek(), r = S.active.peek(), f = S.fix.peek();
  if (!v || !r || !f || !guide || v.off || v.arrived) return;
  const quiet = Date.now() - f.t;
  const tunnel = !!spanAt(r.spans, v.along)?.tunnel;
  if (quiet < 3500 || quiet > (tunnel ? 480_000 : 60_000) || v.kmh < 12) return;
  const p = pointAt(r.pts, r.cum, v.along + v.kmh / 3.6);
  S.view.value = guide.update({ ...p.at, speed: v.kmh / 3.6, heading: p.heading, acc: 30, t: v.fix.t + 1000, guess: true });
}

let lastReroute = 0;
async function reroute(from: LL, heading: number | null) {
  const t = S.trip.peek(), old = S.active.peek();
  if (!t || !old || S.mode.peek() !== 'drive' || S.rerouting.peek() || Date.now() - lastReroute < 8000) return;
  lastReroute = Date.now();
  S.rerouting.value = true;
  say('Ricalcolo', 6);
  const along = S.view.peek()?.along ?? 0;
  // le tappe già passate non si ripetono
  const passed = old.steps.filter((s) => s.kind === 'via' && s.along < along).length;
  const stops = t.stops.slice(passed);
  try {
    const r = await replan({ from, heading, stops, to: t.to, foot: t.foot }, S.settings.peek(), job.signal);
    if (S.mode.peek() !== 'drive') return;
    batch(() => {
      S.trip.value = { ...t, stops };
      wxFor = r.id;
      void series(r).then((x) => ((wx = { id: r.id, s: x }), putWeather()), () => {});
      S.routes.value = [r];
      S.activeId.value = r.id;
      begin(r);
      if (S.fix.peek()) S.view.value = guide!.update(S.fix.peek()!);
    });
    local.set('drocu2.resume', { trip: S.trip.peek(), t: Date.now() });
    void enrich(r, job.signal);
    void refreshLive();
  } catch {
    // senza rete si tiene il percorso vecchio: rientrarci è comunque possibile
    S.notify('Non riesco a ricalcolare. Tengo il percorso di prima.');
  } finally {
    S.rerouting.value = false;
  }
}

/** Aggiunge una tappa mentre guidi (distributore, colonnina). */
export async function detour(p: Place) {
  const t = S.trip.peek();
  if (!t) return go(p);
  if (S.mode.peek() !== 'drive') return go(t.to, { stops: [...t.stops, p], from: t.from });
  const f = S.fix.peek();
  if (!f) return;
  S.trip.value = { ...t, stops: [p, ...t.stops] };
  lastReroute = 0;
  await reroute(f, f.heading);
}

/* ----------------------------- l'auto parcheggiata ----------------------------- */

const parker = new Parker();
let heard = 0, nearCar = 0, kept = 0;
/** auto segnata da poco: finché cerchi posto il segno ti segue */
let chasing = 0;
/** Il telefono in tasca ferma l'app: se al rientro cammini, l'auto è dov'eri rimasto. */
const lost = local.get<{ at: LL; t: number; acc: number } | null>('drocu2.spot', null);
if (lost && Date.now() - lost.t < 12 * 36e5 && lost.t > (S.parked.peek()?.t ?? 0)) keepCar({ ...lost, label: '', sure: false });
local.set('drocu2.spot', null);

function watchCar(f: Fix) {
  const onFoot = S.driving.peek() && S.active.peek()?.foot;
  if (heard && f.t - heard > 180_000 && f.speed < 2.5 && S.mode.peek() === 'home') {
    S.free.value = null;
    awake(false);
    park(false);
  }
  heard = f.t;
  const p = S.parked.peek();
  if (parker.update(f)) {
    if (p && chasing === p.t && f.t - p.t < 10 * 60_000) return S.editParked({ at: parker.spot!.at, acc: parker.spot!.acc });
    if (parker.km > 400 && !onFoot && f.t - kept > 3000) {
      kept = f.t;
      local.set('drocu2.spot', parker.spot);
    }
  }
  // l'auto si muove di nuovo: ci sei passato accanto e ora vai forte
  if (!p) return;
  const d = dist(f, p.at);
  if (d < 40) nearCar = f.t;
  else if (f.speed > 6 && d > 150 && d < 1500 && f.t - nearCar < 180_000 && f.t - p.t > 120_000) {
    S.setParked(null);
    nearCar = 0;
  }
}
/** Segna l'auto. `sure` falso: lo ha dedotto Drocu e te lo chiede. */
function park(sure: boolean, label = '') {
  const s = parker.take();
  local.set('drocu2.spot', null);
  if (!s) return;
  keepCar({ ...s, label, sure });
  chasing = s.t;
}
function keepCar(p: S.Parked) {
  S.setParked(p);
  // l'indirizzo dice più delle coordinate, se arriva
  void reverse(p.at).then((x) => S.parked.peek()?.t === p.t && x.title !== 'Punto sulla mappa' && S.editParked({ label: x.title }));
}
export async function parkHere(at?: LL) {
  const p = at ?? (await here());
  if (!p) return S.notify('Non trovo la tua posizione. Tieni premuto sulla mappa dove hai lasciato l’auto.');
  parker.take(0);
  chasing = 0;
  local.set('drocu2.spot', null);
  keepCar({ at: { lat: p.lat, lng: p.lng }, t: Date.now(), label: '', acc: at ? undefined : S.fix.peek()?.acc, sure: true });
  S.notify('Auto segnata');
}
export const toTheCar = () => {
  const p = S.parked.peek();
  if (p) void go({ title: 'La tua auto', sub: p.label, at: p.at }, { foot: true });
};
let warned = 0;
/** Quando incamminarsi per non far scadere la sosta. */
export const leaveBy = () => {
  const p = S.parked.peek(), f = S.fix.peek();
  return p?.until ? p.until - (f ? walkS(dist(f, p.at), S.settings.peek().pace) * 1000 : 0) - 5 * 60_000 : null;
};
setInterval(() => {
  const p = S.parked.peek(), t = leaveBy();
  if (!p?.until || !t || warned === p.until || Date.now() < t || Date.now() > p.until + 36e5) return;
  warned = p.until;
  say('Torna all’auto, la sosta sta per scadere', 8);
  S.notify('La sosta sta per scadere: è ora di tornare all’auto');
}, 15_000);

/* ----------------------------- simulatore ----------------------------- */

export function startSim(r = S.active.peek()) {
  if (!r) return;
  firstTouch();
  begin(r);
  batch(() => {
    S.mode.value = 'sim';
    S.free.value = null;
    S.follow.value = true;
    S.sim.value = { ...S.sim.peek(), play: true };
  });
  awake(true);
  let along = 0, v = 0, t = Date.now(), last = performance.now(), acc = 1;
  timers.push(setInterval(() => {
    const now = performance.now(), dt = Math.min(0.5, (now - last) / 1000) * S.sim.peek().x;
    last = now;
    const cur = S.active.peek();
    if (!S.sim.peek().play || !guide || !cur) return;
    const s = S.settings.peek();
    const lim = (m: number) => {
      const x = spanAt(cur.spans, m);
      return effective(x?.limit ?? 50, x?.cls ?? 'urban', s) ?? 50;
    };
    // frena in anticipo per il limite, le svolte e l'arrivo
    const nx = cur.steps.find((x) => x.along > along + 2 && x.kind !== 'cont' && x.kind !== 'keep');
    const slow = nx ? (['turn', 'round'].includes(nx.kind) ? 22 : 55) + (nx.along - along) * 0.45 : 200;
    const want = Math.max(6, Math.min(cur.foot ? 5 : Math.min(lim(along), lim(along + v * 4)) + S.sim.peek().over, slow)) / 3.6;
    v += Math.max(-4 * dt, Math.min(2.2 * dt, want - v));
    along = Math.min(cur.dist, along + v * dt);
    t += dt * 1000;
    if ((acc += dt) < 0.5 && S.sim.peek().x === 1) return;
    acc = 0;
    const p = pointAt(cur.pts, cur.cum, along);
    S.view.value = guide.update({ ...p.at, speed: v, heading: p.heading, acc: 4, t });
    if (along >= cur.dist - 1) S.sim.value = { ...S.sim.peek(), play: false };
  }, 100));
}

export function demo() {
  job.abort();
  job = new AbortController();
  const r = demoRoute();
  batch(() => {
    S.trip.value = { from: { title: 'Firenze', sub: '', at: r.pts[0] }, to: { title: 'Barberino di Mugello', sub: 'Percorso di prova', at: r.pts[r.pts.length - 1] }, stops: [] };
    S.problem.value = '';
    S.planning.value = false;
    S.more.value = false;
    S.mode.value = 'plan';
    S.routes.value = [r];
    S.activeId.value = r.id;
  });
}

/* ---------------------------- guida libera ---------------------------- */

let here_: Match | null = null;
let stillFrom = 0;
const freeTutor = new Tutor();
let odo = 0;
let sect: { id: string; from: number; to: number; limit: number }[] = [];
let prev: Fix | null = null;
const said = new Set<string>();
const near = new Map<string, Alert>();
const asked = new Set<string>();
let cams: Awaited<ReturnType<typeof loadCameras>> | null = null;
let overAt = 0;

function freeDrive(f: Fix) {
  if (prev) odo += dist(prev, f);
  prev = f;
  if (S.free.peek()) everyKm(odo);
  const on = S.free.peek();
  if (f.speed > 2.8) stillFrom = 0;
  else stillFrom ||= f.t;
  if (!on && f.speed < 4.2) return;
  if (on && stillFrom && f.t - stillFrom > 240_000) {
    S.free.value = null;
    awake(false);
    park(false);
    return;
  }
  if (!on) {
    awake(true);
    S.follow.value = true;
  }
  if (!cams) loadCameras().then((c) => (cams = c), () => {});
  const s = S.settings.peek();
  const h = f.speed > 1.5 ? f.heading : here_?.heading ?? f.heading;
  let ways = waysAround(f, h, f.speed);
  if (!ways.length) ways = wayHere(f, h);
  here_ = matchWay(f, h, ways, here_?.way);
  const w = here_?.way;
  const limit = effective(w?.limit ?? null, w?.cls ?? 'urban', s);
  const kmh = f.speed * 3.6;
  const over = limit !== null && kmh > limit + s.tolerance;
  if (over && !w?.guess && s.overspeedBeep && !s.muted && f.t - overAt > 6000) {
    overAt = f.t;
    beep('over');
  }
  const all = dedupe(visible([...reports(), ...(cams?.grid.near(f) ?? []), ...live]));
  const ahead = aheadFree(f, h, all, here_, ways);

  const far = Math.max(300, Math.min(1200, f.speed * 22 * s.lead));
  for (const a of ahead) {
    if (a.along < 150) near.set(a.id, a);
    if (a.along > far || a.cat === 'tutor_end' || said.has(a.id)) continue;
    said.add(a.id);
    if (!s.muted) beep('alert');
    const l = effective(a.limit || null, 'primary', s);
    const n = CAT[a.cat].say;
    say(`${a.cat === 'tutor_start' ? `Tra ${sayDist(a.along)} inizia il Tutor` : `${n[0].toUpperCase()}${n.slice(1)} tra ${sayDist(a.along)}`}${l ? `, limite ${l}` : ''}`, 8);
  }
  // Tutor senza percorso: si misura con i chilometri fatti
  const gate = ahead.find((a) => a.cat === 'tutor_start' && a.along < Math.max(30, f.speed * 1.2));
  if (gate && !sect.some((x) => x.id === gate.section)) {
    const end = cams?.grid && [...cams.grid.near(gate.at, 25)].find((x) => x.cat === 'tutor_end' && x.section === gate.section);
    if (end) sect = [{ id: gate.section!, from: odo + gate.along, to: odo + gate.along + dist(gate.at, end.at) * 1.04, limit: gate.limit || end.limit || 130 }];
  }
  const tutor = freeTutor.update(sect, odo, f.t, (n) => effective(n, n > 90 ? 'motorway' : 'primary', s) ?? n);
  if (sect.length && !tutor && odo > sect[0].to) sect = [];

  let ask: RouteAlert | null = null;
  for (const [id, a] of near) {
    const d = dist(f, a.at);
    if (asked.has(id) || d > 1500) near.delete(id);
    else if (TEMPORARY.has(a.cat) && d > 70 && !ahead.some((x) => x.id === id)) ask = { ...a, along: 0 };
  }
  S.free.value = { kmh, limit, guess: !!w?.guess, over, road: w?.name ?? '', cls: w?.cls ?? 'urban', ahead, tutor, ask, loading: !ways.length };
}

/* ---------------------------- segnalazioni ---------------------------- */

async function reloadAlerts() {
  const r = S.active.peek();
  if (r) patch(r.id, { alerts: await alertsFor(r) });
}
export function addReport(cat: Cat) {
  const v = S.view.peek(), f = v?.fix ?? S.fix.peek();
  if (!f) return S.notify('Mi serve la tua posizione per segnalare.');
  const a = report(cat, v?.snap?.at ?? f, v?.snap?.heading ?? f.heading, v?.limit ?? S.free.peek()?.limit);
  // l'hai appena vista tu: non te la devo annunciare né chiedere
  asked.add(a.id);
  said.add(a.id);
  guide?.asked.add(a.id);
  void reloadAlerts();
  S.notify(`${CAT[cat].name}: salvato`);
}
export function answer(a: Alert, there: boolean) {
  asked.add(a.id);
  guide?.asked.add(a.id);
  if (!there) {
    dismiss(a);
    void reloadAlerts();
    S.notify('Tolto dalla mappa');
  }
  if (S.view.peek()) S.view.value = { ...S.view.peek()!, ask: null };
  if (S.free.peek()) S.free.value = { ...S.free.peek()!, ask: null };
}

/* --------------------------- riprendi e link --------------------------- */

export function resumable(): S.Trip | null {
  const r = local.get<{ trip: S.Trip; t: number } | null>('drocu2.resume', null);
  return r?.trip && Date.now() - r.t < 4 * 36e5 ? r.trip : null;
}
export async function resume() {
  const t = resumable();
  if (!t) return;
  firstTouch();
  // si riparte col primo percorso utile, senza aspettare le alternative
  const off = S.active.subscribe((r) => {
    if (r && S.mode.peek() === 'plan') queueMicrotask(() => {
      off();
      if (S.mode.peek() === 'plan') start();
    });
  });
  await go(t.to, { stops: t.stops, foot: t.foot });
  off();
}
export const forgetResume = () => local.set('drocu2.resume', null);

/** Link apribili da Comandi rapidi o da un messaggio: #to=43.77,11.25&name=Casa */
export function fromLink(): Place | null {
  const q = new URLSearchParams(location.hash.slice(1));
  const m = /^(-?[\d.]+),(-?[\d.]+)$/.exec(q.get('to') ?? '');
  if (!m) return null;
  history.replaceState(null, '', location.pathname + location.search);
  const at = { lat: +m[1], lng: +m[2] };
  return Math.abs(at.lat) <= 90 && Math.abs(at.lng) <= 180 ? { title: (q.get('name') ?? 'Punto condiviso').slice(0, 80), sub: '', at } : null;
}
export const linkTo = (p: Place) => `${location.origin}${location.pathname}#to=${p.at.lat.toFixed(5)},${p.at.lng.toFixed(5)}&name=${encodeURIComponent(p.title)}`;

export async function share(text: string, url?: string) {
  try {
    if (navigator.share) await navigator.share({ text, url });
    else {
      await navigator.clipboard.writeText([text, url].filter(Boolean).join(' '));
      S.notify('Copiato negli appunti');
    }
  } catch {
    /* annullato */
  }
}
