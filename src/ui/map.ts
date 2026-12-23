import { effect } from '@preact/signals';
import * as gl from 'maplibre-gl';
import type { Feature, FeatureCollection } from 'geojson';
import 'maplibre-gl/dist/maplibre-gl.css';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import type { Fix, LL, Route } from '../core/types.ts';
import { driveZoom, nearTurn, walkZoom } from '../core/camera.ts';
import { angle, boxOf, lerp, move, pointAt, segAt, turn } from '../core/geo.ts';
import { CAT, it } from '../core/format.ts';
import * as S from '../nav/state.ts';
import { reverse } from '../data/search.ts';
import { tomtomKey } from '../data/traffic.ts';
import { mapStyle, neonStyle } from './mapstyle.ts';
import { attachLive } from './live.ts';
import { inset } from './map-shared.ts';
import type { MapHandle } from './map-shared.ts';
import type { IconName } from './icons.tsx';
import { catSvg, iconSvg } from './icons.tsx';

gl.setWorkerUrl(workerUrl);

type Pt = [number, number];
const xy = (p: LL): Pt => [p.lng, p.lat];
const styleNow = () => (S.neon.peek() ? neonStyle() : mapStyle(S.night.peek()));
const fc = (features: Feature[]): FeatureCollection => ({ type: 'FeatureCollection', features });
const lineOf = (c: Pt[], properties = {}): Feature => ({ type: 'Feature', properties, geometry: { type: 'LineString', coordinates: c } });

/** Pezzo di percorso tra due distanze. */
function slice(r: Route, a: number, b: number): Pt[] {
  if (b <= a) return [];
  const i = segAt(r.cum, a), j = segAt(r.cum, b);
  return [xy(pointAt(r.pts, r.cum, a).at), ...r.pts.slice(i + 1, j + 1).map(xy), xy(pointAt(r.pts, r.cum, b).at)];
}

const el = (cls: string, html: string, label?: string) => {
  const d = document.createElement('div');
  d.className = cls;
  d.innerHTML = html;
  if (label) d.setAttribute('aria-label', label);
  return d;
};

type Img = ImageData;
const PLACES: Record<string, { name: string; icon: IconName; color: string; of: string[] }> = {
  fuel: { name: 'Distributore', icon: 'fuel', color: '#fff200', of: ['fuel', 'charging_station'] },
  health: { name: 'Salute', icon: 'health', color: '#2bff9e', of: ['hospital', 'pharmacy', 'doctors', 'clinic', 'dentist', 'veterinary'] },
  parking: { name: 'Parcheggio', icon: 'parking', color: '#3aa0ff', of: ['parking'] },
  food: { name: 'Mangiare e bere', icon: 'food', color: '#ff4fa3', of: ['restaurant', 'fast_food', 'cafe', 'bar', 'beer', 'ice_cream', 'bakery'] },
  shop: { name: 'Negozio', icon: 'shop', color: '#ff9a2e', of: ['shop', 'grocery', 'clothing_store', 'alcohol_shop', 'furniture', 'hairdresser', 'laundry', 'car', 'bicycle', 'books'] },
  bed: { name: 'Dormire', icon: 'bed', color: '#b78bff', of: ['lodging', 'campsite'] },
  see: { name: 'Da vedere', icon: 'see', color: '#19e6ff', of: ['museum', 'attraction', 'castle', 'monument', 'place_of_worship', 'theatre', 'cinema', 'art_gallery', 'music', 'stadium', 'zoo', 'historic'] },
  bank: { name: 'Banca', icon: 'euro', color: '#c6ff3d', of: ['bank', 'atm'] },
  police: { name: 'Uffici e sicurezza', icon: 'police', color: '#ff5a5a', of: ['police', 'fire_station', 'town_hall', 'post', 'office'] },
  school: { name: 'Scuola', icon: 'school', color: '#ffd36b', of: ['school', 'college', 'library'] },
  bus: { name: 'Trasporti', icon: 'bus', color: '#7cc7ff', of: ['bus', 'railway', 'aerialway', 'harbor', 'airport'] },
  tree: { name: 'Verde e sport', icon: 'tree', color: '#5dffb0', of: ['park', 'garden', 'playground', 'sports_centre', 'swimming', 'golf', 'pitch'] },
};
/** Targhetta ad angoli tagliati con bordo acceso; in stile classico un cerchio pieno. */
async function tag(icon: IconName, color: string, neon: boolean): Promise<Img> {
  const N = 84, c = document.createElement('canvas');
  c.width = c.height = N;
  const g = c.getContext('2d')!;
  g.beginPath();
  if (neon) for (const [i, [x, y]] of [[14, 14], [58, 14], [70, 26], [70, 70], [26, 70], [14, 58]].entries()) i ? g.lineTo(x, y) : g.moveTo(x, y);
  else g.arc(42, 42, 27, 0, 7);
  g.closePath();
  g.fillStyle = neon ? '#0b0712' : color;
  g.fill();
  if (neon) {
    g.strokeStyle = g.shadowColor = color;
    g.shadowBlur = 11;
    g.lineWidth = 3.5;
    g.stroke();
    g.stroke();
    g.shadowBlur = 0;
    g.fillStyle = color;
    g.fillRect(14, 74, 22, 3); // tacca sotto, come un'etichetta di bordo
  }
  const im = new Image();
  im.src = `data:image/svg+xml,${encodeURIComponent(iconSvg(icon, 40).replace('<svg', `<svg xmlns="http://www.w3.org/2000/svg" color="${neon ? color : '#1a1a1a'}"`))}`;
  await im.decode().catch(() => {});
  if (im.width) g.drawImage(im, 23, 23, 38, 38);
  return g.getImageData(0, 0, N, N);
}

/** Tocco sulla mappa: quattro angoli che si stringono sul punto, come un mirino, e un'onda. */
function tapFx(map: gl.Map, p: LL) {
  const m = new gl.Marker({ element: el('tapfx', '<i></i><b></b>') }).setLngLat(xy(p)).addTo(map);
  setTimeout(() => m.remove(), 750);
}

export function createMap(box: HTMLElement, onPick: (id: string) => void): MapHandle {
  const start = S.fix.peek();
  const map = new gl.Map({
    container: box, style: styleNow(), center: start ? xy(start) : [12.2, 42.6], zoom: start ? 14 : 5.3,
    maxPitch: 75, pitch: start && S.settings.peek().view3d ? 58 : 0, attributionControl: false, fadeDuration: 150,
    pixelRatio: Math.min(devicePixelRatio, 2), // a 3 un iPhone disegna più del doppio dei punti senza che si veda
    maxTileCacheZoomLevels: 3, refreshExpiredTiles: false,
  });
  let ready = false;
  const off: (() => void)[] = [];
  const src = (id: string) => map.getSource(id) as gl.GeoJSONSource | undefined;

  const shield = (fill: string) => {
    const c = document.createElement('canvas');
    c.width = c.height = 32;
    const g = c.getContext('2d')!;
    g.fillStyle = fill;
    g.strokeStyle = '#fff';
    g.lineWidth = 2;
    g.beginPath();
    g.roundRect(2, 2, 28, 28, 6);
    g.fill();
    g.stroke();
    return g.getImageData(0, 0, 32, 32);
  };

  /** Facciate a linee luminose e griglia a terra, disegnate al volo. */
  const paintImg = (w: number, h: number, f: (g: CanvasRenderingContext2D) => void) => {
    const c = document.createElement('canvas');
    [c.width, c.height] = [w, h];
    const g = c.getContext('2d')!;
    f(g);
    return g.getImageData(0, 0, w, h);
  };
  map.on('style.load', () => {
    if (S.neon.peek()) {
      // facciate con le finestre accese: più il palazzo è alto, più è illuminato. Il disegno è sempre lo stesso, non lampeggia
      for (const [n, wall, lit, edge] of [['holo-low', '#150a18', 0.16, '#6d1638'], ['holo-mid', '#170b20', 0.32, '#c22650'], ['holo-high', '#120d26', 0.46, '#19c8f0']] as const) if (!map.hasImage(n)) map.addImage(n, paintImg(64, 64, (g) => {
        g.fillStyle = wall;
        g.fillRect(0, 0, 64, 64);
        let r = n.length * 7919;
        const rnd = () => (r = (r * 16807) % 2147483647) / 2147483647;
        for (let y = 5; y < 64; y += 10) for (let x = 4; x < 64; x += 8) {
          const on = rnd() < lit;
          g.fillStyle = on ? ['#ffe95c', '#8df3ff', '#ff7a9c'][Math.floor(rnd() * 3)] : '#2a1430';
          g.globalAlpha = on ? 0.55 + rnd() * 0.45 : 1;
          g.fillRect(x, y, 4, 5);
        }
        g.globalAlpha = 1;
        g.fillStyle = edge;
        g.fillRect(0, 0, 64, 2);
        g.fillRect(0, 32, 64, 1);
      }), { pixelRatio: 2 });
      if (!map.hasImage('grid')) map.addImage('grid', paintImg(128, 128, (g) => {
        g.fillStyle = '#19d3ff';
        g.globalAlpha = 0.07;
        g.fillRect(0, 0, 128, 1);
        g.fillRect(0, 0, 1, 128);
        g.globalAlpha = 0.28;
        g.fillRect(0, 0, 7, 1);
        g.fillRect(0, 0, 1, 7);
      }), { pixelRatio: 2 });
      if (!map.hasImage('chevron')) map.addImage('chevron', paintImg(32, 32, (g) => {
        g.strokeStyle = '#0a0710';
        g.lineWidth = 5;
        g.beginPath();
        g.moveTo(11, 7);
        g.lineTo(21, 16);
        g.lineTo(11, 25);
        g.stroke();
      }), { pixelRatio: 2 });
    }
    for (const [n, f] of S.neon.peek() ? [['green', '#00583a'], ['blue', '#0b3f8f']] : [['green', '#00693e'], ['blue', '#0a4b9e']]) if (!map.hasImage(`shield-${n}`)) map.addImage(`shield-${n}`, shield(f), { pixelRatio: 2, stretchX: [[10, 22]], stretchY: [[10, 22]], content: [6, 6, 26, 26] });
    for (const id of ['others', 'line', 'done', 'state']) map.addSource(id, { type: 'geojson', data: fc([]) });
    const night = S.night.peek();
    const under = 'river-name';
    const l = { 'line-cap': 'round', 'line-join': 'round' } as const;
    const wd = (k: number) => ['interpolate', ['exponential', 1.4], ['zoom'], 6, 3 * k, 14, 7 * k, 18, 17 * k] as unknown as number;
    const key = tomtomKey(S.settings.peek());
    if (key) {
      map.addSource('flow', { type: 'raster', tiles: [`https://api.tomtom.com/traffic/map/4/tile/flow/relative0/{z}/{x}/{y}.png?tileSize=512&key=${encodeURIComponent(key)}`], tileSize: 512, maxzoom: 18 });
      map.addLayer({ id: 'flow', type: 'raster', source: 'flow', minzoom: 9, paint: { 'raster-opacity': 0.75 } }, under);
    }
    map.addLayer({ id: 'others-edge', type: 'line', source: 'others', layout: l, paint: { 'line-color': night ? '#05080a' : '#5d6663', 'line-width': wd(1.25) } }, under);
    map.addLayer({ id: 'others', type: 'line', source: 'others', layout: l, paint: { 'line-color': night ? '#7b8784' : '#a7b0ac', 'line-width': wd(0.85) } }, under);
    const neon = S.neon.peek();
    if (neon) map.addLayer({ id: 'line-glow', type: 'line', source: 'line', layout: l, paint: { 'line-color': '#fff200', 'line-width': wd(4.2), 'line-blur': wd(3.2), 'line-opacity': 0.42 } }, under);
    map.addLayer({ id: 'line-edge', type: 'line', source: 'line', layout: l, paint: { 'line-color': night ? '#1a1400' : '#4a3a00', 'line-width': wd(1.5) } }, under);
    map.addLayer({ id: 'line', type: 'line', source: 'line', layout: l, paint: { 'line-color': ['match', ['get', 'k'], 'jam', '#f0442f', 'work', '#ff8a1f', neon ? '#fff200' : '#ffc800'] as unknown as string, 'line-width': wd(1) } }, under);
    map.addLayer({ id: 'state', type: 'line', source: 'state', layout: l, paint: { 'line-color': ['match', ['get', 's'], 'damp', '#3cbeff', 'wet', '#1f5bff', 'pool', '#a02cff', 'snow', '#ffffff', '#ff2f5f'] as unknown as string, 'line-width': wd(0.42) } }, under);
    if (neon) map.addLayer({ id: 'line-dir', type: 'symbol', source: 'line', minzoom: 13, layout: { 'symbol-placement': 'line', 'symbol-spacing': 60, 'icon-image': 'chevron', 'icon-size': 0.9, 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-rotation-alignment': 'map', 'icon-pitch-alignment': 'map' } }, under);
    map.addLayer({ id: 'done', type: 'line', source: 'done', layout: l, paint: { 'line-color': night ? '#59635f' : '#9aa39f', 'line-width': wd(1.1) } }, under);
    ready = true;
    relief();
    draw();
    void addPlaces();
  });

  /** Montagne vere sotto la strada. Costa memoria, quindi si accende dalle impostazioni. */
  function relief() {
    if (!map.getSource('dem')) return;
    map.setTerrain(S.settings.peek().relief && S.settings.peek().view3d ? { source: 'dem', exaggeration: 1.3 } : null);
  }
  /* ---------- punti di interesse: targhette luminose, una tinta per genere ---------- */
  async function addPlaces() {
    const neon = S.neon.peek();
    for (const [id, g] of Object.entries(PLACES)) {
      const img = await tag(g.icon, g.color, neon);
      if (!map.style || S.neon.peek() !== neon) return;
      if (!map.hasImage(`poi-${id}`)) map.addImage(`poi-${id}`, img, { pixelRatio: 3 });
    }
    if (map.getLayer('poi') || !map.getSource('omt')) return;
    const kind = ['match', ['get', 'class'], ...Object.entries(PLACES).flatMap(([id, g]) => [g.of, id]), ''];
    const color = ['match', ['get', 'class'], ...Object.values(PLACES).flatMap((g) => [g.of, neon ? g.color : S.night.peek() ? '#dfe6e3' : '#2b3432']), '#fff'];
    map.addLayer({
      id: 'poi', type: 'symbol', source: 'omt', 'source-layer': 'poi', minzoom: 14.2,
      filter: ['all', ['in', ['get', 'class'], ['literal', Object.values(PLACES).flatMap((g) => g.of)]], ['<=', ['coalesce', ['get', 'rank'], 1], ['step', ['zoom'], 6, 15, 14, 16, 40, 17, 500]]] as never,
      layout: {
        'icon-image': ['concat', 'poi-', kind] as never, 'icon-size': ['interpolate', ['linear'], ['zoom'], 14, 0.72, 17, 1] as never, 'icon-padding': 5, 'symbol-sort-key': ['match', ['get', 'class'], PLACES.fuel.of, 0, PLACES.health.of, 1, ['coalesce', ['get', 'rank'], 50]] as never,
        'text-field': ['step', ['zoom'], '', 15.6, neon ? ['upcase', ['coalesce', ['get', 'name:it'], ['get', 'name'], '']] : ['coalesce', ['get', 'name:it'], ['get', 'name'], '']] as never,
        'text-font': ['Barlow Semi Condensed SemiBold'], 'text-size': 11.5, 'text-letter-spacing': neon ? 0.08 : 0, 'text-anchor': 'top', 'text-offset': [0, 1.35], 'text-max-width': 9, 'text-optional': true,
      },
      paint: { 'text-color': color as never, 'text-halo-color': S.night.peek() ? '#07050b' : '#ffffff', 'text-halo-width': 1.6 },
    });
  }
  map.on('click', 'poi', (e) => {
    const f = e.features?.[0];
    if (!f || S.driving.peek() || S.maps.peek() || f.geometry.type !== 'Point') return;
    const [lng, lat] = f.geometry.coordinates;
    tapFx(map, { lat, lng });
    const g = Object.values(PLACES).find((x) => x.of.includes(String(f.properties.class)));
    S.pin.value = { title: String(f.properties['name:it'] ?? f.properties.name ?? g?.name ?? 'Luogo'), sub: g?.name ?? '', at: { lat, lng } };
  });

  /* ---------- percorsi ---------- */
  let doneAt = -1;
  function draw() {
    if (!ready) return;
    const r = S.active.peek(), all = S.routes.peek();
    src('others')?.setData(fc(S.driving.peek() ? [] : all.filter((x) => x !== r).map((x) => lineOf(x.pts.map(xy), { id: x.id }))));
    const parts: Feature[] = r ? [lineOf(r.pts.map(xy), { k: '' })] : [];
    // il centro della linea dice com'è l'asfalto dove non è asciutto
    const wx = S.weather.peek();
    src('state')?.setData(fc(r ? wx.flatMap((w, i) => (w.surface && w.surface !== 'dry' ? lineOf(slice(r, i ? (wx[i - 1].along + w.along) / 2 : w.along, i < wx.length - 1 ? (w.along + wx[i + 1].along) / 2 : r.dist), { s: w.surface }) : [])) : []));
    for (const a of r?.alerts ?? []) {
      if (a.cat === 'congestion') parts.push(lineOf(slice(r!, a.along, Math.min(r!.dist, a.along + 600)), { k: 'jam' }));
      if (a.cat === 'roadwork') parts.push(lineOf(slice(r!, a.along, Math.min(r!.dist, a.along + 300)), { k: 'work' }));
    }
    src('line')?.setData(fc(parts));
    doneAt = -1;
    if (!S.driving.peek()) src('done')?.setData(fc([]));
  }
  map.on('click', 'others', (e) => {
    const id = e.features?.[0]?.properties?.id;
    if (id) (tapFx(map, { lat: e.lngLat.lat, lng: e.lngLat.lng }), onPick(String(id)));
  });

  /* ---------- segnalini ---------- */
  const marks = new Map<string, gl.Marker>();
  function syncMarks() {
    const want = new Map<string, () => gl.Marker>();
    const r = S.active.value, trip = S.trip.value, pin = S.pin.value, park = S.parked.value, driving = S.driving.value;
    const live = !!S.maps.value; // nelle mappe dal vivo restano solo partenza, arrivo e auto
    const list = live ? [] : r ? r.alerts : S.free.value?.ahead ?? [];
    for (const a of list.slice(0, 250)) want.set(`a${a.id}`, () => new gl.Marker({ element: el(`mk mk-${CAT[a.cat].tone}`, a.limit && a.cat === 'fixed_camera' ? `${catSvg(a.cat, 16)}<b>${a.limit}</b>` : catSvg(a.cat, 17), CAT[a.cat].name) }).setLngLat(xy(a.at)));
    // distributori consigliati: sul percorso il migliore, da fermo quelli attorno con il prezzo
    const fill = S.fill.value;
    if (fill && !live) for (const p of [fill.best, ...(fill.soon ? [fill.soon] : []), ...fill.near]) {
      const top = p.id === fill.best.id, id = `f${top ? 1 : 0}${p.id}`;
      if (!want.has(id) && !(p.id === fill.best.id && !top)) want.set(id, () => {
        const d = el(`mk mk-price${top ? ' best' : ''}`, `${iconSvg('fuel', 15)}<b>${it(p.value, 3)}</b>`, `${p.title}, ${it(p.value, 3)} euro`);
        d.addEventListener('click', (e) => (e.stopPropagation(), S.driving.peek() || (tapFx(map, p.at), S.pin.value = { title: p.title, sub: `${it(p.value, 3)} €/l · ${p.sub}`, at: p.at })));
        return new gl.Marker({ element: d, anchor: 'bottom' }).setLngLat(xy(p.at));
      });
    }
    for (const p of live ? [] : S.pois.value.slice(0, 120)) want.set(`p${p.id}`, () => new gl.Marker({ element: el(`mk mk-poi`, `${iconSvg(p.kind === 'fuel' ? 'fuel' : p.kind === 'ev' ? 'bolt' : 'rest', 15)}${p.kind === 'fuel' ? `<b>${it(p.value, 3)}</b>` : p.kind === 'ev' && p.value ? `<b>${p.value} kW</b>` : ''}`, p.title) }).setLngLat(xy(p.at)));
    if (trip) {
      want.set(`end${trip.to.at.lat}${trip.to.at.lng}`, () => new gl.Marker({ element: el('spot', `<i class="mk-end">${iconSvg('flag', 20)}</i>`, 'Arrivo'), anchor: 'bottom' }).setLngLat(xy(trip.to.at)));
      trip.stops.forEach((s, i) => want.set(`st${i}${s.at.lat}`, () => new gl.Marker({ element: el('mk-stop', String(i + 1), `Tappa ${i + 1}`) }).setLngLat(xy(s.at))));
    }
    if (pin) want.set(`pin${pin.at.lat}${pin.at.lng}`, () => new gl.Marker({ element: el('spot lock', `<i class="mk-end">${iconSvg('pin', 20)}</i>`, 'Punto scelto'), anchor: 'bottom' }).setLngLat(xy(pin.at)));
    if (park && (!driving || r?.foot)) want.set(`car${park.t}${park.at.lat}${park.at.lng}`, () => new gl.Marker({ element: el('mk mk-car', iconSvg('car', 18), 'La tua auto') }).setLngLat(xy(park.at)));
    for (const [k, m] of marks) if (!want.has(k)) (m.remove(), marks.delete(k));
    for (const [k, f] of want) if (!marks.has(k)) marks.set(k, f().addTo(map));
  }

  /* ---------- veicolo: tra una posizione GPS e l'altra si muove da solo ---------- */
  const me = el('me', '<i></i><svg viewBox="0 0 48 48" width="48" height="48"><path d="M24 5 39 41 24 33 9 41z"/></svg>', 'La tua posizione');
  const meMark = new gl.Marker({ element: me, rotationAlignment: 'map', pitchAlignment: 'map' });
  let shown = false;
  const pose = { lat: 0, lng: 0, h: 0, cam: 0, zoom: 15, pitch: 0, along: 0 };
  let base: { f: Fix; along: number | null; r: Route | null; at: number } | null = null;
  let pace = 0, lastTick = 0;
  let raf = 0, lastFrame = 0, idle = 0;

  function target(now: number): { p: LL; h: number | null } | null {
    if (!base) return null;
    const { f, along, r, at } = base;
    const x = S.mode.peek() === 'sim' ? (S.sim.peek().play ? S.sim.peek().x : 0) : 1;
    const dt = Math.min(1.6, (now - at) / 1000) * x;
    if (r && along !== null) {
      const q = pointAt(r.pts, r.cum, along + f.speed * dt);
      // a piedi conta dove guardi, non dove va la strada
      return { p: q.at, h: r.foot ? S.compassDeg.peek() ?? (f.speed > 0.7 ? f.heading : null) ?? q.heading : q.heading };
    }
    const h = f.speed > 1.5 ? f.heading : S.compassDeg.peek() ?? f.heading;
    return { p: f.speed > 1.5 && f.heading !== null ? move(f, f.speed * dt, f.heading) : f, h };
  }

  // se il telefono non sta dietro si abbassa un po' la nitidezza, non la fluidità
  let slowRun = 0, sharp = Math.min(devicePixelRatio, 2);
  function pacing(ms: number) {
    slowRun = ms > 55 && ms < 400 ? slowRun + 1 : Math.max(0, slowRun - 0.5);
    if (slowRun < 40 || sharp <= 1) return;
    slowRun = 0;
    map.setPixelRatio((sharp = Math.max(1, sharp - 0.5)));
  }

  function frame(now: number) {
    raf = requestAnimationFrame(frame);
    if (idle === 0) pacing(now - lastTick);
    lastTick = now;
    const dt = Math.min(0.1, (now - lastFrame) / 1000);
    if (dt < (S.active.peek()?.foot ? 1 / 24 : 1 / 45)) return; // a piedi bastano meno fotogrammi e la batteria ringrazia
    lastFrame = now;
    const t = target(performance.now());
    if (!t) return;
    const s = S.settings.peek(), nav = S.driving.peek() || !!S.free.peek();
    const jump = !shown || Math.hypot(t.p.lat - pose.lat, t.p.lng - pose.lng) > 0.004;
    const k = jump ? 1 : 1 - Math.exp(-dt * 7);
    const before = pose.lat + pose.lng + pose.h;
    pose.lat += (t.p.lat - pose.lat) * k;
    pose.lng += (t.p.lng - pose.lng) * k;
    if (t.h !== null) pose.h = (pose.h + turn(pose.h, t.h) * (jump ? 1 : 1 - Math.exp(-dt * 6)) + 360) % 360;
    meMark.setLngLat([pose.lng, pose.lat]).setRotation(pose.h);
    if (!shown) {
      meMark.addTo(map);
      shown = true;
    }
    if (!S.follow.peek() || S.mode.peek() === 'plan') return;
    const v = S.view.peek();
    const walk = S.active.peek()?.foot;
    const speed = base?.f.speed ?? 0, moving = nav || speed > 2.5;
    // la velocità del GPS balla: si usa una media, così lo zoom respira invece di scattare
    pace += (speed - pace) * (jump ? 1 : 1 - Math.exp(-dt * 0.8));
    const turnIn = nav && v?.step && !v.off ? v.stepIn : null, near = turnIn === null ? 0 : nearTurn(turnIn, pace);
    const zoom = walk && nav ? walkZoom(turnIn) : moving ? driveZoom(pace, turnIn) : s.view3d ? 16.3 : 15.2;
    const pitch = !s.view3d ? 0 : walk ? 40 : lerp(S.neon.peek() ? 62 : 56, 45, near);
    const cam = moving && !s.northUp ? pose.h : 0;
    const slow = 1 - Math.exp(-dt * 1.6);
    pose.zoom += (zoom - pose.zoom) * (jump ? 1 : slow);
    pose.pitch += (pitch - pose.pitch) * slow;
    pose.cam = (pose.cam + turn(pose.cam, cam) * (1 - Math.exp(-dt * 3.2)) + 360) % 360;
    const still = Math.abs(before - pose.lat - pose.lng - pose.h) < 1e-7 && Math.abs(zoom - pose.zoom) < 0.01 && Math.abs(pitch - pose.pitch) < 0.2 && angle(pose.cam, cam) < 0.2;
    idle = still ? idle + 1 : 0;
    if (idle > 20) return; // fermo: niente ridisegni, meno batteria
    const h = map.getContainer().clientHeight;
    // chi guida deve vedere la strada davanti: l'auto sta in basso
    const top = moving && !s.northUp ? Math.max(inset.top, h - inset.bottom - 150) : inset.top;
    map.jumpTo({ center: [pose.lng, pose.lat], zoom: pose.zoom, pitch: pose.pitch, bearing: pose.cam, padding: { top, bottom: inset.bottom, left: inset.left * 0.6, right: 0 } });
    pose.along = v?.along ?? 0;
    if (ready && S.driving.peek() && Math.abs(pose.along - doneAt) > 25) {
      doneAt = pose.along;
      const r = S.active.peek();
      if (r) src('done')?.setData(fc([lineOf(slice(r, 0, pose.along))]));
    }
  }
  raf = requestAnimationFrame(frame);

  off.push(
    effect(() => {
      const v = S.view.value, f = v?.fix ?? S.fix.value;
      if (!f) return;
      base = v && !v.off && v.snap ? { f, along: v.along, r: S.active.peek(), at: performance.now() } : { f, along: null, r: null, at: performance.now() };
      idle = 0;
      me.classList.toggle('guess', !!f.guess);
      me.classList.toggle('still', f.speed < 0.8 && f.heading === null && S.compassDeg.peek() === null);
    }),
    effect(() => void (S.compassDeg.value, (idle = 0))),
    effect(() => void (S.follow.value, S.settings.value.northUp, S.settings.value.view3d, S.mode.value, (idle = 0))),
    effect(() => {
      void (S.routes.value, S.active.value, S.driving.value, S.weather.value);
      draw();
    }),
    effect(syncMarks),
    (() => {
      let first = true;
      return effect(() => {
        void (S.night.value, S.neon.value);
        void S.settings.value.keys.tomtom;
        if (first) return void (first = false);
        ready = false;
        map.setStyle(styleNow(), { diff: false });
      });
    })(),
    // in pianificazione si inquadrano tutti i percorsi
    effect(() => {
      const list = S.routes.value;
      if (S.mode.value !== 'plan' || !list.length) return;
      const b = boxOf(list.flatMap((r) => r.pts));
      const h = map.getContainer().clientHeight;
      pose.pitch = pose.cam = 0;
      // fitBounds somma i margini a quelli già in uso: prima si azzerano
      setTimeout(() => map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 }).fitBounds([[b.w, b.s], [b.e, b.n]], { padding: { top: inset.left ? 40 : Math.max(90, inset.top + 24), bottom: Math.min(h * 0.7, inset.bottom + 40), left: inset.left + 40, right: 40 }, pitch: 0, bearing: 0, duration: 700, maxZoom: 16 }), 60);
    }),
  );

  const recenter = () => {
    S.follow.value = true;
    pose.zoom = map.getZoom();
    pose.pitch = map.getPitch();
    pose.cam = (map.getBearing() + 360) % 360;
    idle = 0;
  };
  off.push(attachLive(map, recenter));
  // spostare, ruotare, inclinare, zoomare: comandano le dita. In guida dopo 12 secondi torna a seguirti
  let back = 0;
  const hands = (e: { originalEvent?: unknown }) => {
    if (!e.originalEvent) return;
    S.follow.value = false;
    clearTimeout(back);
  };
  const letGo = (e: { originalEvent?: unknown }) => {
    if (!e.originalEvent) return;
    clearTimeout(back);
    back = setTimeout(() => !S.follow.peek() && !S.maps.peek() && (S.driving.peek() || S.free.peek()) && recenter(), 12_000) as unknown as number;
  };
  for (const ev of ['dragstart', 'rotatestart', 'pitchstart', 'zoomstart'] as const) map.on(ev, hands);
  map.on('moveend', letGo);
  let was3d = S.settings.peek().view3d;
  off.push(effect(() => {
    const on = S.settings.value.view3d;
    if (on === was3d) return;
    was3d = on;
    if (S.maps.peek()) return;
    if (!S.follow.peek() || S.mode.peek() === 'plan') map.easeTo({ pitch: on ? 58 : 0, duration: 500 });
  }));
  let hills = S.settings.peek().relief;
  off.push(effect(() => {
    const r = S.settings.value.relief && S.settings.value.view3d;
    if (r !== hills && ready) (hills = r), relief();
  }));
  let press = 0, pressAt: { x: number; y: number } | null = null;
  const cancel = () => clearTimeout(press);
  const down = (e: gl.MapTouchEvent | gl.MapMouseEvent) => {
    cancel();
    if ('points' in e && e.points.length > 1) return;
    pressAt = { x: e.point.x, y: e.point.y };
    const at = { lat: e.lngLat.lat, lng: e.lngLat.lng };
    press = setTimeout(() => {
      if (S.driving.peek() || S.maps.peek()) return;
      navigator.vibrate?.(15);
      tapFx(map, at);
      S.pin.value = { title: 'Punto sulla mappa', sub: 'Cerco l’indirizzo…', at };
      void reverse(at).then((p) => S.pin.peek()?.at === at && (S.pin.value = p));
    }, 550) as unknown as number;
  };
  map.on('touchstart', down);
  map.on('mousedown', down);
  map.on('touchmove', (e) => (!pressAt || Math.hypot(e.point.x - pressAt.x, e.point.y - pressAt.y) > 12) && cancel());
  map.on('mousemove', (e) => pressAt && Math.hypot(e.point.x - pressAt.x, e.point.y - pressAt.y) > 6 && cancel());
  for (const ev of ['touchend', 'touchcancel', 'mouseup', 'dragstart', 'zoomstart'] as const) map.on(ev, cancel);

  return {
    recenter,
    fly: (p, zoom = 16) => {
      S.follow.value = false;
      map.easeTo({ center: xy(p), zoom, duration: 600 });
    },
    destroy: () => {
      clearTimeout(back);
      cancelAnimationFrame(raf);
      off.forEach((f) => f());
      map.remove();
    },
    lost: () => !!map.getCanvas().getContext('webgl2')?.isContextLost(),
  };
}
