// Prepara i dati statici che l'app si porta dietro (gira su GitHub Actions ogni notte).
// Se una fonte non risponde si tiene l'ultima versione già pubblicata sul sito.
import { execFileSync } from 'node:child_process';
import { access, copyFile, mkdir, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';

const OUT = process.env.OUT ?? 'public/data';
const LIVE = process.env.LIVE_URL ?? 'https://layer8panic.github.io/drocu/data';
const UA = { 'User-Agent': 'drocu-data/2 (+https://github.com/Layer8panic/drocu)' };
const OVERPASS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const e5 = (n) => Math.round(n * 1e5);
const today = new Date().toISOString().slice(0, 10);

async function get(url, init = {}, ms = 240_000) {
  const r = await fetch(url, { ...init, headers: { ...UA, ...init.headers }, signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`${new URL(url).host}: HTTP ${r.status}`);
  return r;
}

async function overpass(q) {
  let err;
  for (let round = 0; round < 3; round++) {
    if (round) await sleep(45_000);
    for (const url of OVERPASS) {
      try {
        const r = await get(url, { method: 'POST', body: new URLSearchParams({ data: q }) });
        const j = await r.json();
        if (j.remark && /error|timed out/i.test(j.remark)) throw new Error(j.remark);
        if (!j.elements?.length) throw new Error('risposta vuota');
        return j.elements;
      } catch (e) {
        err = e;
        console.warn('  ', new URL(url).host, String(e.message).slice(0, 120));
        await sleep(5000);
      }
    }
  }
  throw err;
}

const save = async (name, data) => {
  const s = JSON.stringify(data);
  await writeFile(`${OUT}/${name}`, s);
  return s.length;
};

const IT = 'area["ISO3166-1"="IT"]["admin_level"="2"]->.it;';

export function kmh(v) {
  const m = /^(\d+)(\s*mph)?/.exec(String(v ?? '').trim());
  return m ? Math.round(Number(m[1]) * (m[2] ? 1.609 : 1)) : 0;
}
const CARD = { N: 0, NNE: 22, NE: 45, ENE: 67, E: 90, ESE: 112, SE: 135, SSE: 157, S: 180, SSW: 202, SW: 225, WSW: 247, W: 270, WNW: 292, NW: 315, NNW: 337 };
export function dir(v) {
  if (v == null || v === '') return -1;
  const n = Number(v);
  if (Number.isFinite(n)) return Math.round(((n % 360) + 360) % 360);
  return CARD[String(v).toUpperCase()] ?? -1;
}
function bearing(a, b) {
  const r = Math.PI / 180;
  const y = Math.sin((b.lon - a.lon) * r) * Math.cos(b.lat * r);
  const x = Math.cos(a.lat * r) * Math.sin(b.lat * r) - Math.sin(a.lat * r) * Math.cos(b.lat * r) * Math.cos((b.lon - a.lon) * r);
  return Math.round((Math.atan2(y, x) / r + 360) % 360);
}

/** Righe [cat, lat, lng, direzione, limite, id tratto]. Categorie: 0 fisso, 1 inizio Tutor, 2 fine Tutor, 3 semaforo con telecamera. */
export function cameras(els) {
  const nodes = new Map();
  for (const e of els) if (e.type === 'node' && (e.tags || !nodes.has(e.id))) nodes.set(e.id, e);
  const out = [];
  const used = new Set();
  for (const r of els) {
    if (r.type !== 'relation' || !r.members) continue;
    const kind = r.tags?.enforcement;
    const limit = kmh(r.tags?.maxspeed);
    const role = (name) => r.members.filter((m) => m.type === 'node' && m.role === name).map((m) => nodes.get(m.ref)).filter((n) => n?.lat != null);
    const device = role('device');
    const from = role('from');
    const to = role('to');
    // la direzione controllata si ricava da come sono messi i punti "from" e "to"
    const heading = from[0] && to[0] ? bearing(from[0], to[0]) : from[0] && device[0] && from[0] !== device[0] ? bearing(from[0], device[0]) : -1;
    if (kind === 'average_speed') {
      const a = from[0] ?? device[0];
      const b = to[0] ?? device[1];
      if (!a || !b || a === b) continue;
      out.push([1, e5(a.lat), e5(a.lon), -1, limit, r.id], [2, e5(b.lat), e5(b.lon), -1, limit, r.id]);
      for (const n of [a, b, ...device]) used.add(n.id);
    } else if (kind === 'maxspeed' || kind === 'traffic_signals') {
      for (const d of device.length ? device.slice(0, 2) : from.slice(0, 1)) {
        used.add(d.id);
        out.push([kind === 'maxspeed' ? 0 : 3, e5(d.lat), e5(d.lon), heading, limit || kmh(d.tags?.maxspeed), 0]);
      }
    }
  }
  for (const n of nodes.values()) {
    if (used.has(n.id) || n.tags?.highway !== 'speed_camera') continue;
    out.push([n.tags.enforcement === 'traffic_signals' ? 3 : 0, e5(n.lat), e5(n.lon), dir(n.tags.direction ?? n.tags['camera:direction']), kmh(n.tags.maxspeed), 0]);
  }
  return out;
}

/** Unisce i segmenti di una relazione in anelli chiusi. */
export function rings(segs) {
  const same = (a, b) => a.lat === b.lat && a.lon === b.lon;
  const left = segs.filter((s) => s?.length > 1).map((s) => [...s]);
  const out = [];
  while (left.length) {
    const ring = left.shift();
    for (let ok = true; ok && !same(ring[0], ring.at(-1)); ) {
      ok = false;
      for (let i = 0; i < left.length; i++) {
        const s = left[i];
        const end = ring.at(-1);
        if (same(s[0], end)) ring.push(...s.slice(1));
        else if (same(s.at(-1), end)) ring.push(...s.reverse().slice(1));
        else continue;
        left.splice(i, 1);
        ok = true;
        break;
      }
    }
    if (ring.length > 3 && same(ring[0], ring.at(-1))) out.push(ring);
  }
  return out;
}

/** Douglas-Peucker con soglia crescente finché l'anello è abbastanza leggero. */
function thin(ring, max = 60) {
  const k = Math.cos((ring[0].lat * Math.PI) / 180);
  const dp = (pts, eps) => {
    if (pts.length < 3) return pts;
    const a = pts[0];
    const b = pts.at(-1);
    const dx = (b.lon - a.lon) * k;
    const dy = b.lat - a.lat;
    const l = Math.hypot(dx, dy);
    let best = 0;
    let at = 0;
    for (let i = 1; i < pts.length - 1; i++) {
      const px = (pts[i].lon - a.lon) * k;
      const py = pts[i].lat - a.lat;
      const d = l ? Math.abs(px * dy - py * dx) / l : Math.hypot(px, py);
      if (d > best) [best, at] = [d, i];
    }
    return best > eps ? [...dp(pts.slice(0, at + 1), eps).slice(0, -1), ...dp(pts.slice(at), eps)] : [a, b];
  };
  const half = ring.length >> 1;
  for (let eps = 0.00003; ; eps *= 1.6) {
    const r = [...dp(ring.slice(0, half + 1), eps).slice(0, -1), ...dp(ring.slice(half), eps)];
    if (r.length <= max || eps > 0.002) return r;
  }
}

/** Righe [nome, orari, [lat, lng, lat, lng, …]]. */
export function zones(els) {
  const out = [];
  for (const e of els) {
    const t = e.tags ?? {};
    const segs = e.type === 'way' ? [e.geometry] : (e.members ?? []).filter((m) => m.type === 'way' && m.role !== 'inner').map((m) => m.geometry);
    for (const r of rings(segs)) {
      const p = thin(r).slice(0, -1);
      if (p.length > 2) out.push([t.name ?? 'ZTL', t.opening_hours ?? '', p.flatMap((x) => [e5(x.lat), e5(x.lon)])]);
    }
  }
  return out;
}

/** CSV del Ministero: separatore "|" dal 10 febbraio 2026, ";" prima. Sopra l'intestazione c'è la data di estrazione. */
export function csv(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean);
  const h = lines.findIndex((l) => /idimpianto/i.test(l));
  if (h < 0) throw new Error('CSV senza intestazione');
  const sep = lines[h].includes('|') ? '|' : ';';
  return lines.slice(h + 1).map((l) => l.split(sep));
}

/** Righe [lat, lng, marchio, indirizzo, autostrada, benzina, gasolio, gpl, metano]: prezzi in millesimi di euro, 0 = assente. */
export function fuel(anag, prices, now = Date.now()) {
  const COL = { benzina: 0, gasolio: 1, gpl: 2, metano: 3 };
  const best = new Map();
  for (const [id, desc, price, , when] of prices) {
    const c = COL[desc?.trim().toLowerCase()];
    const p = Math.round(Number(String(price).replace(',', '.')) * 1000);
    if (c === undefined || !(p > 300 && p < 4000)) continue;
    const m = /(\d\d)\/(\d\d)\/(\d{4})/.exec(when ?? '');
    if (m && now - Date.UTC(+m[3], +m[2] - 1, +m[1]) > 14 * 864e5) continue; // prezzo fermo da più di due settimane
    const rec = best.get(id) ?? [0, 0, 0, 0];
    if (!rec[c] || p < rec[c]) rec[c] = p;
    best.set(id, rec);
  }
  const cells = {};
  let n = 0;
  for (const r of anag) {
    const rec = best.get(r[0]);
    const lng = Number(r.at(-1));
    const lat = Number(r.at(-2));
    if (!rec || !(lat > 35 && lat < 47.5 && lng > 6 && lng < 19)) continue;
    const addr = `${(r[5] ?? '').replace(/\s+\d{5}\s*$/, '').trim()}, ${(r[6] ?? '').trim()}`;
    (cells[`${Math.floor(lat)}_${Math.floor(lng)}`] ??= []).push([e5(lat), e5(lng), (r[2] ?? '').trim(), addr.slice(0, 70), /autostrad/i.test(r[3] ?? '') ? 1 : 0, ...rec]);
    n++;
  }
  return { cells, n };
}

/** Righe [livello 1-3, rischio, zona, anello] delle sole zone in allerta. */
export function warnings(geo) {
  const LV = { GIALLA: 1, ARANCIONE: 2, ROSSA: 3 };
  const RISK = { 'Per rischio temporali': 'temporali', 'Per rischio idrogeologico': 'frane e allagamenti', 'Per rischio idraulico': 'piena dei fiumi' };
  return geo.features.flatMap(({ properties: p, geometry: g }) => {
    const [level, risk] = Object.entries(RISK).map(([k, name]) => [LV[/ALLERTA (\w+)/.exec(p[k] ?? '')?.[1]] ?? 0, name]).sort((a, b) => b[0] - a[0])[0];
    if (!level) return [];
    return (g.type === 'Polygon' ? [g.coordinates] : g.coordinates).map(([ring]) => [level, risk, p['Nome zona'], thin(ring.map(([lon, lat]) => ({ lat, lon })), 120).slice(0, -1).flatMap((x) => [e5(x.lat), e5(x.lon)])]);
  });
}

const JOBS = {
  // voce italiana libera (Piper, archivio M-AILABS): non cambia, si scarica una volta e resta in cache
  'voce/riccardo.json': async () => {
    if (await has('voce/riccardo.json')) return 0;
    const m = 'it_IT-riccardo-x_low', dir = await mkdtemp(`${tmpdir()}/voce-`);
    await writeFile(`${dir}/v.tar.bz2`, Buffer.from(await (await get(`https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/vits-piper-${m}.tar.bz2`)).arrayBuffer()));
    execFileSync('tar', ['xjf', `${dir}/v.tar.bz2`, '-C', dir]);
    await mkdir(`${OUT}/voce`, { recursive: true });
    await copyFile(`${dir}/vits-piper-${m}/${m}.onnx`, `${OUT}/voce/riccardo.onnx`);
    const { phoneme_id_map } = JSON.parse(await readFile(`${dir}/vits-piper-${m}/${m}.onnx.json`, 'utf8'));
    await rm(dir, { recursive: true, force: true });
    return save('voce/riccardo.json', phoneme_id_map);
  },
  // bollettino della Protezione Civile (CC-BY 4.0): esce ogni giorno verso le 15 e copre oggi e domani
  'allerte.json': async () => {
    const repo = 'pcm-dpc/DPC-Bollettini-Criticita-Idrogeologica-Idraulica';
    const dir = await mkdtemp(`${tmpdir()}/dpc-`);
    const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 64e6, timeout: 180_000 });
    git('clone', '-q', '--depth', '1', '--filter=blob:none', '--no-checkout', `https://github.com/${repo}.git`, dir);
    const last = git('-C', dir, 'ls-tree', '--name-only', 'HEAD', 'files/geojson/').split('\n').map((x) => /(\d{8})_\d{4}_today\.json$/.exec(x)).filter(Boolean).sort((a, b) => (a[0] < b[0] ? -1 : 1)).at(-1);
    await rm(dir, { recursive: true, force: true });
    const d = Date.UTC(+last[1].slice(0, 4), +last[1].slice(4, 6) - 1, +last[1].slice(6));
    if (Date.now() - d > 3 * 864e5) throw new Error(`bollettino fermo al ${last[1]}`);
    const days = {};
    for (const [i, k] of ['today', 'tomorrow'].entries()) {
      const geo = await (await get(`https://raw.githubusercontent.com/${repo}/master/files/geojson/${last[0].replace('today', k)}`)).json();
      days[new Date(d + i * 864e5).toISOString().slice(0, 10)] = warnings(geo);
    }
    console.log('  zone in allerta:', Object.entries(days).map(([k, v]) => `${k} ${v.length}`).join(', '));
    return save('allerte.json', { at: new Date(d).toISOString().slice(0, 10), days });
  },
  'cameras.json': async () => {
    const c = cameras(await overpass(`[out:json][timeout:200];${IT}(node["highway"="speed_camera"](area.it);relation["type"="enforcement"](area.it););out body;>;out skel qt;`));
    if (c.length < 500) throw new Error(`solo ${c.length} postazioni`);
    console.log('  fissi, tutor in, tutor out, semafori:', [0, 1, 2, 3].map((k) => c.filter((x) => x[0] === k).length).join(', '));
    return save('cameras.json', { at: today, c });
  },
  'ztl.json': async () => {
    const z = zones(await overpass(`[out:json][timeout:200];${IT}(relation["boundary"="limited_traffic_zone"](area.it);way["boundary"="limited_traffic_zone"](area.it););out geom;`));
    if (z.length < 20) throw new Error(`solo ${z.length} zone`);
    console.log('  zone:', z.length);
    return save('ztl.json', { at: today, z });
  },
  'areas.json': async () => {
    const els = await overpass(`[out:json][timeout:200];${IT}nwr["highway"~"^(services|rest_area)$"](area.it);out center tags;`);
    const a = els.map((e) => ({ p: e.center ?? e, t: e.tags })).filter((x) => x.p.lat).map(({ p, t }) => [e5(p.lat), e5(p.lon), t.highway === 'services' ? 1 : 0, (t.name ?? '').slice(0, 40)]);
    console.log('  aree:', a.length);
    return save('areas.json', { at: today, a });
  },
  'ev.json': async () => {
    const els = await overpass(`[out:json][timeout:200];${IT}nwr["amenity"="charging_station"](area.it);out center tags;`);
    const a = els
      .map((e) => ({ p: e.center ?? e, t: e.tags }))
      .filter((x) => x.p.lat && x.t.access !== 'private')
      .map(({ p, t }) => {
        const kw = Object.entries(t)
          .filter(([k]) => /output$/.test(k))
          .map(([, v]) => parseFloat(v) / (/\d\s*W$/.test(v) ? 1000 : 1))
          .filter((n) => n > 0 && n < 1000);
        return [e5(p.lat), e5(p.lon), kw.length ? Math.round(Math.max(...kw)) : 0, (t.operator ?? t.brand ?? t.name ?? '').slice(0, 30)];
      });
    console.log('  colonnine:', a.length);
    return save('ev.json', { at: today, a });
  },
  'fuel.json': async () => {
    const base = 'https://www.mimit.gov.it/images/exportCSV';
    const [a, p] = await Promise.all(['anagrafica_impianti_attivi.csv', 'prezzo_alle_8.csv'].map((f) => get(`${base}/${f}`).then((r) => r.text())));
    const { cells, n } = fuel(csv(a), csv(p));
    if (n < 5000) throw new Error(`solo ${n} impianti`);
    await mkdir(`${OUT}/fuel`, { recursive: true });
    for (const [k, v] of Object.entries(cells)) await save(`fuel/${k}.json`, v);
    console.log('  impianti:', n, 'celle:', Object.keys(cells).length);
    return save('fuel.json', { at: /\d{4}-\d\d-\d\d/.exec(a.slice(0, 80))?.[0] ?? today, cells: Object.keys(cells) });
  },
};

const has = (f) => access(`${OUT}/${f}`).then(() => true, () => false);

if (import.meta.url === `file://${process.argv[1]}`) {
  // I dati di ieri restano al loro posto finché quelli nuovi non sono arrivati, fonte per fonte.
  await mkdir(OUT, { recursive: true });
  const bad = [];
  for (const [name, job] of Object.entries(JOBS)) {
    if (process.argv[2] && process.argv[2] !== name) continue;
    const old = await has(name);
    if (old && process.env.ONLY_MISSING) {
      console.log(name, 'già presente');
      continue;
    }
    console.log(name);
    try {
      console.log('  ok,', Math.round((await job()) / 1024), 'KB');
    } catch (e) {
      console.warn(`::warning::${name}: ${e.message}. ${old ? 'Tengo i dati precedenti.' : 'Provo la copia sul sito.'}`);
      if (old) continue;
      try {
        const live = await (await get(`${LIVE}/${name}`, {}, 30_000)).json();
        if (name === 'fuel.json') {
          await mkdir(`${OUT}/fuel`, { recursive: true });
          for (const c of live.cells) await save(`fuel/${c}.json`, await (await get(`${LIVE}/fuel/${c}.json`, {}, 30_000)).json());
        }
        await save(name, live);
      } catch {
        bad.push(name);
      }
    }
  }
  console.log(bad.length ? `::error::Dati mancanti: ${bad.join(', ')}` : 'tutte le fonti a posto');
}
