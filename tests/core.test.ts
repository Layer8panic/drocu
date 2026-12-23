import test from 'node:test';
import { crosswind, surface } from '../src/core/road.ts';
import type { Hour } from '../src/core/road.ts';
import { betterLater, forecast } from '../src/data/weather.ts';
import { aim, Parker, reminder, walkS } from '../src/core/parking.ts';
import { service, toCraft } from '../src/data/sky.ts';
import assert from 'node:assert/strict';
import type { Alert, Fix, Route, Settings } from '../src/core/types.ts';
import { angle, bearing, decode, dist, encode, inside, move, pointAt, snap } from '../src/core/geo.ts';
import { dedupe, matchWay, onRoute, sections, Tutor, zonesOnRoute } from '../src/core/alerts.ts';
import { effective, parseMaxspeed } from '../src/core/limits.ts';
import { instruction, sayDist, sayRoad } from '../src/core/format.ts';
import { edgeClass, parseEdges, roadName, similar } from '../src/core/parse.ts';
import { Guide, timeAt } from '../src/core/guide.ts';
import { curveNote, findCurves } from '../src/core/curves.ts';
import { cumulative } from '../src/core/geo.ts';
import { driveZoom, speedZoom } from '../src/core/camera.ts';
import { bucket, fixed, split } from '../src/core/clips.ts';
import { inStreets } from '../src/data/italia.ts';
import { advise, sayPrice } from '../src/core/refuel.ts';
import { sun } from '../src/core/sun.ts';
import { best, metrics } from '../src/core/metrics.ts';
import { demoRoute } from '../src/data/demo.ts';

const FI = { lat: 43.7731, lng: 11.2558 };
const S: Settings = {
  vehicle: 'car', fuel: 'benzina', consumption: 6.2, battery: 60, charge: 90, goal: 'fast', avoid: { tolls: false, highways: false, ferries: false, ztl: true },
  newDriver: false, rainLimits: true, tolerance: 5, overspeedBeep: true, lead: 1, rally: false, muted: false, voice: '', rate: 1, loud: true, theme: 'auto', look: 'classic', northUp: false, view3d: true, planes: true, pace: 5, noStairs: false, relief: false, keys: { tomtom: '', here: '', fly: '' },
};
const alert = (x: Partial<Alert>): Alert => ({ id: 'a', cat: 'fixed_camera', at: FI, sources: ['osm'], updated: 0, ...x });

/** Percorre tutto il percorso alla velocità chiesta e registra voce e viste. */
function drive(r: Route, kmh: (along: number) => number, s = S, dt = 1) {
  const said: { text: string; at: number }[] = [], beeps: string[] = [], reroutes: number[] = [];
  let along = 0, t = 1e12;
  const g = new Guide(r, s, { say: (text) => said.push({ text, at: along }), beep: (k) => beeps.push(k), reroute: () => reroutes.push(along) });
  const views = [];
  while (along < r.dist) {
    const v = kmh(along) / 3.6;
    const p = pointAt(r.pts, r.cum, along);
    // rumore GPS realistico, ripetibile
    const n = move(p.at, 5 * Math.abs(Math.sin(along)), (along * 37) % 360);
    const fix: Fix = { ...n, speed: v, heading: p.heading, acc: 6, t };
    views.push(g.update(fix));
    along += v * dt;
    t += dt * 1000;
  }
  return { said, beeps, reroutes, views, g };
}

test('geometria di base', () => {
  assert.ok(Math.abs(dist(FI, move(FI, 1000, 90)) - 1000) < 2);
  assert.ok(Math.abs(bearing(FI, move(FI, 500, 135)) - 135) < 0.5);
  assert.equal(angle(350, 10), 20);
  const line = [FI, move(FI, 300, 40), move(FI, 900, 60)];
  decode(encode(line)).forEach((p, i) => assert.ok(dist(p, line[i]) < 0.2));
  const sq = [move(FI, 100, 0), move(FI, 100, 90), move(FI, 100, 180), move(FI, 100, 270)];
  assert.ok(inside(FI, sq));
  assert.ok(!inside(move(FI, 200, 45), sq));
});

test('aggancio: andata e ritorno sulla stessa strada non si confondono', () => {
  const far = move(FI, 2000, 90);
  const pts = [FI, far, move(far, 12, 0), move(FI, 12, 0)];
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + dist(pts[i - 1], pts[i]));
  const p = move(move(FI, 1000, 90), 6, 0);
  assert.ok(Math.abs(snap(p, pts, cum, undefined, 90)!.along - 1000) < 5);
  assert.ok(snap(p, pts, cum, undefined, 270)!.along > 2900);
});

test('percorso di prova: manovre, corsie e rotonde', () => {
  const r = demoRoute();
  assert.ok(Math.abs(r.dist - 31_900) < 200);
  assert.ok(r.toll);
  assert.equal(r.steps.at(-1)!.kind, 'arrive');
  assert.ok(r.steps.every((s, i, a) => !i || s.along >= a[i - 1].along));
  const a1 = r.steps.find((s) => s.lanes)!;
  assert.deepEqual(a1.lanes!.map((l) => l.on), [false, false, true]);
  assert.match(instruction(a1), /Prendi l’uscita, direzione Bologna, Roma/);
  const round = r.steps.find((s) => s.kind === 'round' && s.exit === 3)!;
  assert.match(instruction(round, true), /terza uscita/);
  assert.ok(round.angle !== undefined);
});

test('voce: testi che si possono dire', () => {
  assert.equal(sayDist(1000), 'un chilometro');
  assert.equal(sayDist(1500), '1 virgola 5 chilometri');
  assert.equal(sayDist(430), '450 metri');
  assert.equal(sayRoad('Via del Lago (SP131)'), 'Via del Lago (provinciale 131)');
  assert.deepEqual(roadName(['A1', 'E 35', 'Autostrada del Sole']), { road: 'A1', ref: 'A1' });
});

test('limiti: veicolo, neopatentato, pioggia', () => {
  assert.equal(effective(130, 'motorway', S), 130);
  assert.equal(effective(130, 'motorway', S, true), 110);
  assert.equal(effective(130, 'motorway', { ...S, newDriver: true }), 100);
  assert.equal(effective(110, 'trunk', { ...S, newDriver: true }), 90);
  assert.equal(effective(130, 'motorway', { ...S, vehicle: 'truck' }), 80);
  assert.equal(effective(50, 'urban', { ...S, newDriver: true }, true), 50);
  assert.equal(parseMaxspeed('IT:rural'), 90);
  assert.equal(parseMaxspeed('signals'), null);
});

test('attributi strada da Valhalla (risposta reale A11 → A1)', () => {
  const spans = parseEdges([
    { speed_limit: 100, road_class: 'motorway', names: ['A11', 'Autostrada Firenze-Mare'], use: 'road', density: 8, begin_shape_index: 0, end_shape_index: 1 },
    { speed_limit: 100, road_class: 'motorway', names: ['A11'], use: 'road', density: 8, begin_shape_index: 1, end_shape_index: 2 },
    { speed_limit: 60, road_class: 'motorway', use: 'ramp', density: 7, begin_shape_index: 2, end_shape_index: 3 },
    { road_class: 'motorway', use: 'ramp', density: 7, begin_shape_index: 3, end_shape_index: 4 },
  ], [0, 500, 900, 1200, 1300]);
  assert.deepEqual(spans.map((s) => [s.from, s.to, s.limit, s.guess]), [[0, 900, 100, false], [900, 1200, 60, false], [1200, 1300, null, true]]);
  assert.equal(edgeClass({ road_class: 'secondary', density: 9, begin_shape_index: 0, end_shape_index: 0 }), 'urban');
});

test('doppioni fusi, sensi opposti no', () => {
  const l = dedupe([alert({ heading: 10, limit: 90 }), alert({ id: 'b', at: move(FI, 40, 0), heading: 20, limit: 70, sources: ['user'] }), alert({ id: 'c', heading: 190 })]);
  assert.equal(l.length, 2);
  assert.equal(l[0].limit, 70);
  assert.deepEqual(l[0].sources, ['osm', 'user']);
});

test('avvisi sul percorso: niente carreggiata opposta, niente Tutor a metà', () => {
  const r = demoRoute();
  assert.equal(r.alerts.filter((a) => a.cat === 'fixed_camera').length, 1);
  assert.equal(sections(r.alerts).length, 1);
  const only = onRoute([alert({ cat: 'tutor_start', at: pointAt(r.pts, r.cum, 12_000).at, section: 'x' })], r);
  assert.equal(only.length, 0);
});

test('Tutor: media e velocità per rientrare', () => {
  const t = new Tutor();
  const s = [{ id: 'a', from: 1000, to: 11_000, limit: 130 }];
  assert.equal(t.update(s, 900, 0, (n) => n), null);
  t.update(s, 1000, 0, (n) => n);
  const v = t.update(s, 6000, 120_000, (n) => n)!; // 5 km in 2 minuti = 150 km/h
  assert.equal(Math.round(v.avg), 150);
  assert.ok(v.over);
  assert.ok(Math.abs(v.max! - 114.7) < 1);
  assert.equal(t.update(s, 11_050, 200_000, (n) => n), null);
});

test('ZTL: attraversarla conta, sfiorarla no', () => {
  const r = demoRoute();
  const c = pointAt(r.pts, r.cum, 5000);
  const ring = [45, 135, 225, 315].map((b) => move(c.at, 250, b));
  assert.equal(zonesOnRoute([{ name: 'ZTL', hours: '', ring }], r).length, 1);
  const away = [45, 135, 225, 315].map((b) => move(move(c.at, 600, c.heading + 90), 250, b));
  assert.equal(zonesOnRoute([{ name: 'ZTL', hours: '', ring: away }], r).length, 0);
  const start = [45, 135, 225, 315].map((b) => move(r.pts[0], 250, b));
  assert.equal(zonesOnRoute([{ name: 'ZTL', hours: '', ring: start }], r).length, 0);
});

test('guida completa ai limiti: ogni cosa detta una volta, al momento giusto', () => {
  const r = demoRoute();
  const { said, beeps, reroutes, views } = drive(r, (m) => r.spans.find((s) => m >= s.from && m < s.to)!.limit!);
  const texts = said.map((s) => s.text);
  assert.equal(reroutes.length, 0);
  assert.equal(beeps.filter((b) => b === 'over').length, 0);
  assert.equal(new Set(said.map((s) => `${s.text}${Math.round(s.at / 200)}`)).size, said.length, 'ripetizioni ravvicinate');
  for (const w of [/Semaforo con telecamera/, /Autovelox fisso/, /inizia il Tutor/, /Sei nel Tutor/, /Fine del Tutor/, /Autovelox mobile/, /Sei arrivato/]) assert.ok(texts.some((t) => w.test(t)), String(w));
  assert.ok(!texts.some((t) => /Rallenta, (?!lavori)|Media \d/.test(t)), texts.filter((t) => /Rallenta|Media/.test(t)).join(' / '));
  const cam = r.alerts.find((a) => a.cat === 'fixed_camera')!;
  const at = said.find((s) => /Autovelox fisso/.test(s.text))!.at;
  assert.ok(cam.along - at > 250 && cam.along - at < 1200);
  // il tempo rimanente scende sempre e finisce a zero
  assert.ok(views.every((v, i) => !i || v.leftS <= views[i - 1].leftS + 3));
  assert.ok(views.at(-1)!.arrived);
});

test('guida troppo veloce: allarme, richiamo sull’autovelox e media Tutor', () => {
  const r = demoRoute();
  const { said, beeps } = drive(r, (m) => r.spans.find((s) => m >= s.from && m < s.to)!.limit! + 20);
  assert.ok(beeps.includes('over'));
  assert.ok(said.some((s) => /Rallenta, autovelox/.test(s.text)));
  assert.ok(said.some((s) => /^Media 1\d\d, scendi a/.test(s.text)));
});

test('fuori percorso: ricalcola dopo tre posizioni, non per un salto del GPS', () => {
  const r = demoRoute();
  let n = 0;
  const g = new Guide(r, S, { say() {}, beep() {}, reroute: () => n++ });
  const p = pointAt(r.pts, r.cum, 8000);
  const fix = (off: number, i: number): Fix => ({ ...move(p.at, off, p.heading + 90), speed: 20, heading: p.heading, acc: 8, t: 1e12 + i * 1000 });
  g.update(fix(0, 0));
  g.update(fix(120, 1));
  g.update(fix(2, 2));
  assert.equal(n, 0);
  for (let i = 3; i < 6; i++) g.update(fix(120, i));
  assert.equal(n, 1);
});

test('tempi: il minutaggio segue le manovre', () => {
  const r = demoRoute();
  assert.equal(Math.round(timeAt(r, 0)), 0);
  assert.ok(Math.abs(timeAt(r, r.dist) - r.time) < 2);
});

test('guida libera: sceglie la strada nel senso giusto', () => {
  const a = { name: 'A1', cls: 'motorway' as const, limit: 130, guess: false, oneway: true, pts: [FI, move(FI, 500, 0)] };
  const b = { name: 'SP8', cls: 'secondary' as const, limit: 70, guess: false, oneway: false, pts: [move(FI, 15, 90), move(move(FI, 15, 90), 500, 0)] };
  const p = move(move(FI, 200, 0), 5, 90);
  assert.equal(matchWay(p, 2, [a, b])!.way, a);
  assert.equal(matchWay(p, 180, [a, b])!.way, b);
});

test('sole: mezzogiorno a sud, notte sotto l’orizzonte', () => {
  const noon = sun(Date.UTC(2026, 5, 21, 11, 15), FI);
  assert.ok(Math.abs(noon.az - 180) < 6 && noon.el > 68);
  assert.ok(sun(Date.UTC(2026, 11, 21, 23), FI).el < -40);
});

test('criteri: una ZTL fa perdere il percorso, similar riconosce i gemelli', () => {
  const a = demoRoute();
  const b = { ...demoRoute(), ztl: ['ZTL'], time: a.time - 300 };
  assert.equal(best([b, a], 'fast', S, 1.8), a);
  assert.ok(similar(a, b));
  const m = metrics(a, S, 1.8);
  assert.ok(m.use > 1.2 && m.use < 3 && m.cost > 2);
});

/** Strada di montagna: [gradi totali, raggio] oppure metri di rettilineo. */
function mountain(...parts: (number | [number, number])[]): Route {
  let at = { lat: 44, lng: 11 }, h = 0;
  const pts = [at];
  const go = (m: number, bend = 0) => { for (let x = 0; x < m; x += 5) { h += bend * 5; at = move(at, 5, (h + 720) % 360); pts.push(at); } };
  for (const p of parts) typeof p === 'number' ? go(p) : go((Math.abs(p[0]) * Math.PI * p[1]) / 180, (Math.sign(p[0]) * 180) / (Math.PI * p[1]));
  const cum = cumulative(pts), d = cum[cum.length - 1];
  return { ...demoRoute(), pts, cum, dist: d, time: d / 15, alerts: [], steps: [], spans: [{ ...demoRoute().spans[0], from: 0, to: d, limit: 90, cls: 'secondary' }] };
}

test('copilota: parole normali, sempre nello stesso ordine, in anticipo', () => {
  const r = mountain(500, [90, 50], 200, [-170, 18], 15, [80, 35], 250, [60, 85], 300, [-150, 60], 500);
  const c = findCurves(r);
  const heard = drive(r, () => 65, { ...S, rally: true }).said, said = heard.map((x) => x.text);
  assert.ok(c.every((x) => !x.tightens));
  assert.ok(findCurves(mountain(500, [50, 130], [70, 45], 500))[0].tightens);
  const all = said.join(' | ');
  assert.match(all, /curva stretta a destra.*scendi a 40/i);
  assert.match(all, /tornante a sinistra.*subito dopo curva stretta a destra.*scendi a 20/i);
  assert.doesNotMatch(all, /destra \d|sinistra \d|si apre/);
  assert.equal(new Set(said).size, said.length);
  // in un rettilineo dritto non c'è niente da dire, e a passo giusto non dice di scendere
  assert.equal(findCurves(mountain(1500)).length, 0);
  assert.doesNotMatch(curveNote(c, 0, 100, 40).text, /scendi/);
});

test('zoom: si allarga con la velocità, si stringe alle manovre, senza scatti', () => {
  for (let k = 0; k < 170; k++) assert.ok(speedZoom(k + 1) <= speedZoom(k) && speedZoom(k) - speedZoom(k + 1) < 0.05);
  assert.ok(speedZoom(20) - speedZoom(130) > 2.5);
  assert.equal(driveZoom(36, 5000), driveZoom(36, null));
  assert.ok(driveZoom(36, 150) >= 17.3);
  for (let d = 900; d > 0; d -= 5) assert.ok(Math.abs(driveZoom(30, d) - driveZoom(30, d - 5)) < 0.06);
});

test('voce registrata: ogni frase della guida è coperta, i nomi sono riconosciuti', () => {
  const r = demoRoute(), F = fixed();
  const lines = [...drive(r, () => 100, { ...S, rally: true }).said, ...drive(r, () => 155).said, ...drive(mountain(500, [90, 50], 200, [-170, 18], 15, [80, 35], 250, [50, 130], [70, 45], 500), () => 65, { ...S, rally: true }).said].map((x) => x.text);
  assert.ok(lines.length > 40);
  for (const t of [...lines, 'Ricalcolo', 'Partiamo da Via Roma', 'Allerta rossa della Protezione Civile per frane e allagamenti', 'Attenzione, tra 300 metri entri in una zona a traffico limitato', 'Temporale tra 12 chilometri', 'Guidi da più di due ore. Fai una pausa'])
    for (const p of split(t)) {
      if (!p.name) assert.ok(F.has(p.key), `${t} → ${p.key}`);
      else assert.match(p.key, /^(direzione|via|viale|piazza|corso|a \d|statale|provinciale|raccordo|largo|piazzale|ponte|lungarno|roma$|firenze$|barberino|strada )/, `${t} → ${p.key}`);
    }
  assert.deepEqual(split('Tra 300 metri svolta a destra in Via Roma, poi tieni la destra').map((p) => p.key), ['tra 300 metri', 'svolta a destra', 'via roma', 'poi tieni la destra']);
  assert.deepEqual(split('Alla rotonda prendi la terza uscita per Via del Lago (provinciale 131)').map((p) => p.key), ['alla rotonda prendi la terza uscita', 'via del lago']);
  assert.equal(bucket('via roma').length, 3);
});

test('ricerca dentro l’app: via, civico, abbreviazioni', () => {
  const list = [['Via Roma', 4377200, 1125200, '12', 10, 10, '14/a', 20, 20], ['Via Romagna', 4377000, 1125000], ['Viale Europa', 4376000, 1124000]] as Parameters<typeof inStreets>[0];
  const a = inStreets(list, ['via', 'roma', '12'], 'Firenze');
  assert.equal(a[0].title, 'Via Roma 12');
  assert.ok(a[0].exact && Math.abs(a[0].at.lat - 43.7721) < 1e-6);
  assert.equal(inStreets(list, ['via', 'roma', '13'], 'Firenze')[0].title, 'Via Roma, vicino al 12');
  assert.equal(inStreets(list, ['vle', 'europa'], 'Firenze')[0].title, 'Viale Europa');
  assert.equal(inStreets(list, ['via', 'rom'], 'Firenze').length, 2);
});

test('pieno: conviene il prezzo basso, ma non se è troppo lontano', () => {
  const p = (id: string, value: number, off: number, along: number) => ({ id, value, off, along, title: id });
  const s = { vehicle: 'car' as const, consumption: 6 };
  assert.equal(advise([p('vicino', 1.75, 100, 5000), p('economico', 1.65, 400, 40_000), p('caro', 1.9, 0, 9000)], s)!.best.id, 'economico');
  assert.equal(advise([p('vicino', 1.7, 100, 0), p('lontano', 1.69, 6000, 0)], s)!.best.id, 'vicino');
  const a = advise([p('vicino', 1.75, 100, 5000), p('economico', 1.65, 400, 40_000), p('passato', 1.4, 0, 100)], s, 1000)!;
  assert.equal(a.soon!.id, 'vicino');
  assert.ok(a.saving > 2);
  assert.equal(sayPrice(1.689), 'un euro e 69 al litro');
  for (const x of split('Distributore più economico tra 3 chilometri, un euro e 69 al litro')) assert.ok(fixed().has(x.key), x.key);
});

test('asfalto: acqua che resta, ghiaccio, neve, vento di traverso', () => {
  const h = (o: Partial<Hour> = {}): Hour => ({ t: 0, temp: 12, road: 11, dew: 5, rain: 0, snow: 0, sun: 0, wind: 10, gust: 15, dir: 0, code: 0, vis: 9e4, ...o });
  assert.equal(surface([h(), h()]), 'dry');
  assert.equal(surface([h({ rain: 2 }), h()]), 'wet', 'ha appena smesso: ancora bagnato');
  assert.equal(surface([h({ rain: 1 }), ...Array.from({ length: 6 }, () => h({ sun: 400 }))]), 'dry', 'dopo ore di sole è asciutto');
  assert.equal(surface([h({ rain: 5 })]), 'pool');
  assert.equal(surface([h({ rain: 1, road: 3 }), h({ road: -1, temp: 0 })]), 'ice', 'bagnato che gela');
  assert.equal(surface([h({ road: -2, temp: -1, dew: -3 })]), 'dry', 'freddo ma senza acqua');
  assert.equal(surface([h({ snow: 2, road: 0, temp: -1 })]), 'snow');
  assert.equal(Math.round(crosswind(60, 270, 0).cross), 60);
  assert.equal(crosswind(60, 270, 0).side, 'left', 'vento da ovest andando a nord: arriva da sinistra');
  assert.ok(crosswind(60, 0, 0).cross < 1);
});

test('meteo sul percorso: conta l’ora in cui ci passi, e aspettare può convenire', () => {
  const r = demoRoute(), hour = Math.floor(Date.now() / 36e5) * 36e5;
  const rainy = (k: number): Hour => ({ t: hour + k * 36e5, temp: 10, road: 10, dew: 5, rain: k <= 1 ? 3 : 0, snow: 0, sun: 500, wind: 20, gust: 25, dir: 90, code: k <= 1 ? 61 : 0, vis: 9e4 });
  const s = { from: 0, at: [0, r.dist], h: [0, 1].map(() => Array.from({ length: 38 }, (_, i) => rainy(i - 8))) };
  assert.ok(forecast(r, s).every((w) => w.surface !== 'dry'));
  assert.ok(forecast(r, s, Date.now() + 10 * 36e5).every((w) => w.surface === 'dry'));
  const later = betterLater(r, s);
  assert.ok(later && later >= 2 && later <= 10, `${later}`);
});

test('aerei: elicottero di soccorso riconosciuto, quote in metri, vecchi scartati', () => {
  const c = toCraft({ hex: 'a', flight: 'PELIC1 ', t: 'A139', category: 'A7', alt_baro: 1000, gs: 100, track: 90, lat: 43.8, lon: 11.2 }, { lat: 43.8, lng: 11.21 })!;
  assert.equal(c.kind, 'heli');
  assert.equal(service(c), 'Elisoccorso');
  assert.equal(Math.round(c.alt!), 305);
  assert.equal(Math.round(c.kmh), 185);
  assert.ok(c.far > 700 && c.far < 900);
  assert.equal(toCraft({ hex: 'b', lat: 43, lon: 11, seen_pos: 120 }, c.at), null);
  assert.equal(toCraft({ hex: 'c', lat: 43, lon: 11, alt_baro: 'ground' }, c.at)!.alt, null);
});

test('parcheggio: resta dove si ferma l’auto, non dove arrivi camminando', () => {
  const k = new Parker();
  const f = (m: number, speed: number, t: number, o: Partial<Fix> = {}): Fix => ({ ...move(FI, m, 90), speed, heading: 90, acc: 10, t: t * 1000, ...o });
  for (let i = 0; i <= 60; i++) k.update(f(i * 12, 12, i));
  k.update(f(740, 0.3, 65, { acc: 6 }));
  for (let i = 0; i < 200; i++) k.update(f(740 + i * 1.4, 1.4, 70 + i));
  const s = k.take()!;
  assert.ok(Math.abs(dist(FI, s.at) - 740) < 2, `${dist(FI, s.at)}`);
  assert.equal(k.take(), null, 'non si riparcheggia senza ripartire');
  const w = new Parker();
  for (let i = 0; i < 900; i++) w.update(f(i * 1.4, 1.4, i));
  assert.equal(w.take(), null, 'una passeggiata non è un parcheggio');
});

test('verso l’auto: direzione rispetto a dove guardi, tempi, promemoria', () => {
  const east = move(FI, 100, 90);
  assert.equal(aim(FI, east, 90).words, 'davanti a te');
  assert.equal(aim(FI, east, 0).words, 'a destra');
  assert.equal(aim(FI, east, 180).words, 'a sinistra');
  assert.equal(aim(FI, east, 270).words, 'dietro di te');
  assert.equal(aim(FI, east, null).deg, null);
  assert.ok(Math.abs(walkS(1000, 5) - 957) < 2);
  const ics = reminder(Date.UTC(2026, 11, 24, 17, 30), 20, 'Via Roma, 3');
  assert.match(ics, /DTSTART:20261224T173000Z/);
  assert.match(ics, /TRIGGER:-PT20M/);
  assert.match(ics, /LOCATION:Via Roma\\, 3/);
});

test('a piedi: scale dette, freccia d’arrivo per l’auto', () => {
  assert.equal(instruction({ along: 0, t: 0, road: '', kind: 'stairs', dir: 'straight', force: 1 }, true), 'Prendi le scale');
  for (const t of ['La tua auto è qui vicino', 'Torna all’auto, la sosta sta per scadere', 'Prendi le scale, poi prendi l’ascensore']) assert.ok(split(t).every((x) => fixed().has(x.key)), t);
});

test('a piedi in un piazzale: niente ricalcolo a pochi passi dall’auto, arrivo sul punto vero', () => {
  const r = { ...demoRoute(), foot: true }, car = move(r.pts[r.pts.length - 1], 90, 90);
  let again = 0;
  const g = new Guide(r, S, { say() {}, beep() {}, reroute: () => again++ });
  g.goal = car;
  const end = r.pts[r.pts.length - 1];
  let v = g.update({ ...end, speed: 1.4, heading: 90, acc: 8, t: 1 });
  assert.equal(v.arrived, false, 'la strada è finita, l’auto no');
  for (let m = 5; m <= 88; m += 2) v = g.update({ ...move(end, m, 90), speed: 1.4, heading: 90, acc: 8, t: m * 1000 });
  assert.equal(v.arrived, true);
  assert.equal(again, 0);
});
