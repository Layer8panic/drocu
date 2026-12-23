/** Mappe dal vivo: radar, nubi, temperatura, vento, asfalto, allerte, aerei. Tutto sopra la stessa mappa della guida. */
import { effect } from '@preact/signals';
import * as gl from 'maplibre-gl';
import type { Feature } from 'geojson';
import type { LL } from '../core/types.ts';
import { boxOf, dist, move, pointAt } from '../core/geo.ts';
import { timeAt } from '../core/guide.ts';
import { clock } from '../core/format.ts';
import type { Field, FieldKind } from '../data/field.ts';
import { hourAt, loadField, paint, windAt } from '../data/field.ts';
import { hours } from '../data/weather.ts';
import type { Hour } from '../core/road.ts';
import { surface, SURFACE } from '../core/road.ts';
import { radar } from '../data/radar.ts';
import { warnings } from '../data/bundle.ts';
import { tomtomKey } from '../data/traffic.ts';
import type { Craft } from '../data/sky.ts';
import { eye, lookUp, nameOf } from '../nav/skywatch.ts';
import * as S from '../nav/state.ts';

const UNDER = 'river-name';
const FIELD: Partial<Record<S.Layer, FieldKind>> = { rain: 'rain', temp: 'temp', wind: 'wind', road: 'road' };
const html = (cls: string, inner: string) => Object.assign(document.createElement('div'), { className: cls, innerHTML: inner });
const esc = (t: string) => t.replace(/[<>&"]/g, '');
const xy = (p: LL): [number, number] => [p.lng, p.lat];

/** Le nubi del satellite arrivano in bianco e nero: il nero diventa trasparente. */
gl.addProtocol('nubi', async (q, abort) => {
  const r = await fetch(q.url.replace('nubi://', 'https://'), { signal: abort.signal });
  if (!r.ok) throw new Error(`satellite ${r.status}`);
  const im = await createImageBitmap(await r.blob()), c = document.createElement('canvas');
  [c.width, c.height] = [im.width, im.height];
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(im, 0, 0);
  const d = g.getImageData(0, 0, c.width, c.height), p = d.data;
  for (let i = 0; i < p.length; i += 4) {
    const v = p[i];
    p[i + 3] = Math.min(235, Math.max(0, v - 105) * 2);
    p[i] = p[i + 1] = p[i + 2] = Math.min(255, 150 + v / 2);
  }
  return { data: await createImageBitmap(d) };
});
const NUBI = `nubi://view.eumetsat.int/geoserver/wms?service=WMS&request=GetMap&version=1.3.0&layers=msg_fes:ir108&styles=&format=image/png&crs=EPSG:3857&width=256&height=256&bbox={bbox-epsg-3857}`;

const SHAPE: Record<Craft['kind'], string> = {
  jet: '<path d="M16 2c1.4 0 2 2 2 4v6l11 7v3l-11-3.4V25l3.5 2.6V30L16 28.4 10.5 30v-2.4L14 25v-6.4L3 22v-3l11-7V6c0-2 .6-4 2-4z"/>',
  mil: '<path d="M16 2l2.5 9L29 23v2l-9-1.5 2 5.5h-4l-2-3-2 3h-4l2-5.5L3 25v-2l10.5-12z"/>',
  light: '<path d="M16 4c1.3 0 1.8 1.5 1.8 3v3.5H30v3.5l-12.2 1.5L17 25l4 2v2H11v-2l4-2-.8-9.5L2 14v-3.5h12.2V7c0-1.5.5-3 1.8-3z"/>',
  glider: '<path d="M16 5c1 0 1.4 1.2 1.4 3v3L31 12.5v2L17.4 15 17 25l3 1.5V28h-8v-1.5l3-1.5-.4-10L1 14.5v-2L14.6 11V8c0-1.8.4-3 1.4-3z"/>',
  drone: '<path d="M8 4a4 4 0 1 1-1 7.9L12 16l-5 4.1A4 4 0 1 1 11 24l5-4 5 4a4 4 0 1 1 4-3.9L20 16l5-4.1A4 4 0 1 1 21 8l-5 4-5-4a4 4 0 0 0-3-4z"/>',
  heli: '<path d="M16 7c3 0 4.5 3 4.5 7 0 3-1.3 5-2.7 6.2V27h3.2v2H11v-2h3.2v-6.8C12.8 19 11.5 17 11.5 14c0-4 1.5-7 4.5-7z"/><g class="rotor"><path d="M15.2 0h1.6v28h-1.6z"/><path d="M2 13.2v1.6h28v-1.6z"/></g>',
};

export function attachLive(map: gl.Map, recenter: () => void) {
  const off: (() => void)[] = [];
  let styled = false, on: S.Layer | null = null, field: Field | null = null, load = 0, cam: gl.CameraOptions | null = null;
  const wipe = (id: string) => {
    if (map.getLayer(id)) map.removeLayer(id);
    if (map.getSource(id)) map.removeSource(id);
  };
  const box = () => {
    const b = map.getBounds();
    return { s: Math.max(-70, b.getSouth()), n: Math.min(70, b.getNorth()), w: b.getWest(), e: b.getEast() };
  };

  /* ---------- fotogrammi ---------- */
  const shots = new Set<string>();
  function clear() {
    if (map.style) for (const id of [...shots, 'field', 'clouds', 'warn-edge', 'warn', 'live-flow']) wipe(id);
    shots.clear();
    bubbles.forEach((b) => b.remove());
    bubbles = [];
    ghost?.remove();
    ghost = null;
    stopWind();
  }
  async function begin(layer: S.Layer) {
    const me = ++load;
    clear();
    on = layer;
    const now = Date.now(), h0 = Math.floor(now / 36e5) * 36e5;
    const ahead = (n: number) => Array.from({ length: n }, (_, i) => ({ t: i ? h0 + i * 36e5 : now }));
    S.mapsNote.value = '';
    S.frame.value = 0;
    S.frames.value = layer === 'warn' ? ahead(1).concat({ t: h0 + 864e5 }) : ['temp', 'wind', 'road'].includes(layer) ? ahead(25) : layer === 'rain' ? ahead(13) : [];
    if (layer === 'rain') {
      const past = await radar().catch(() => []);
      if (me !== load) return;
      if (past.length) S.frames.value = [...past.map((x) => ({ t: x.t, radar: x.url })), ...ahead(13).slice(1)];
      S.frame.value = Math.max(0, past.length - 1);
    }
    if (FIELD[layer]) return refresh(me);
    if (layer === 'clouds') {
      map.addSource('clouds', { type: 'raster', tiles: [NUBI], tileSize: 256, maxzoom: 7, attribution: '© EUMETSAT' });
      map.addLayer({ id: 'clouds', type: 'raster', source: 'clouds', paint: { 'raster-opacity': 0.85 } }, UNDER);
    }
    if (layer === 'traffic') {
      const k = tomtomKey(S.settings.peek());
      S.mapsNote.value = k ? '' : 'Il traffico dal vivo richiede la chiave gratuita di TomTom: la metti nel menu, Dati.';
      if (!k) return;
      map.addSource('live-flow', { type: 'raster', tiles: [`https://api.tomtom.com/traffic/map/4/tile/flow/relative0/{z}/{x}/{y}.png?tileSize=512&key=${encodeURIComponent(k)}`], tileSize: 512, maxzoom: 18 });
      map.addLayer({ id: 'live-flow', type: 'raster', source: 'live-flow' }, UNDER);
    }
    if (layer === 'sky') void lookUp();
    if (layer === 'warn') show();
  }
  /** Griglia di previsioni della zona inquadrata, più i valori esatti nelle città in vista. */
  async function refresh(me = load) {
    if (!on || !FIELD[on]) return;
    S.mapsNote.value ||= field ? '' : 'Scarico le previsioni…';
    try {
      const f = await loadField(box());
      if (me !== load) return;
      field = f;
      S.mapsNote.value = '';
    } catch {
      if (me !== load) return;
      field = null;
      S.mapsNote.value = on === 'rain' ? 'Vedi il radar: le previsioni adesso non rispondono.' : 'Le previsioni adesso non rispondono. Riprovo quando sposti la mappa.';
    }
    show();
    void cities(me);
  }

  /** Mostra il fotogramma scelto. */
  function show() {
    if (!on || !map.style) return;
    const f = S.frames.peek()[S.frame.peek()];
    const kind = FIELD[on];
    for (const id of shots) if (map.getLayer(id)) map.setPaintProperty(id, 'raster-opacity', 0);
    if (f?.radar) {
      const id = `radar${f.t}`;
      if (!map.getSource(id)) {
        map.addSource(id, { type: 'raster', tiles: [f.radar], tileSize: 512, maxzoom: 7, attribution: '<a href="https://www.rainviewer.com/">Weather data by RainViewer</a>' });
        map.addLayer({ id, type: 'raster', source: id, paint: { 'raster-opacity': 0, 'raster-opacity-transition': { duration: 0, delay: 0 }, 'raster-fade-duration': 0 } }, UNDER);
        shots.add(id);
      }
      map.setPaintProperty(id, 'raster-opacity', 0.8);
      if (map.getLayer('field')) map.setPaintProperty('field', 'raster-opacity', 0);
    } else if (kind && field && f) {
      const b = field.box, url = paint(field, kind, hourAt(field, f.t));
      const at = [[b.w, b.n], [b.e, b.n], [b.e, b.s], [b.w, b.s]] as [[number, number], [number, number], [number, number], [number, number]];
      const src = map.getSource('field') as gl.ImageSource | undefined;
      if (src) src.updateImage({ url, coordinates: at });
      else {
        map.addSource('field', { type: 'image', url, coordinates: at });
        map.addLayer({ id: 'field', type: 'raster', source: 'field', paint: { 'raster-fade-duration': 0 } }, UNDER);
      }
      map.setPaintProperty('field', 'raster-opacity', 1);
    }
    if (on === 'warn' && f) void zones(f.t);
    if (on === 'wind' && field) startWind();
    label();
    ghosts();
  }

  async function zones(t: number) {
    const me = load, list = await warnings(new Date(t).toLocaleDateString('sv')).catch(() => null);
    if (me !== load) return;
    S.mapsNote.value = !list ? 'Il bollettino di questo giorno non è ancora uscito.' : list.length ? '' : 'Nessuna allerta della Protezione Civile per questo giorno.';
    const data = { type: 'FeatureCollection' as const, features: (list ?? []).map<Feature>((z) => ({ type: 'Feature', properties: { level: z.level }, geometry: { type: 'Polygon', coordinates: [[...z.ring, z.ring[0]].map(xy)] } })) };
    const src = map.getSource('warn') as gl.GeoJSONSource | undefined;
    if (src) return void src.setData(data);
    const color = ['match', ['get', 'level'], 1, '#ffd84a', 2, '#ff9b3d', '#ff3b3b'] as unknown as string;
    map.addSource('warn', { type: 'geojson', data });
    map.addLayer({ id: 'warn', type: 'fill', source: 'warn', paint: { 'fill-color': color, 'fill-opacity': 0.4 } }, UNDER);
    map.addLayer({ id: 'warn-edge', type: 'line', source: 'warn', paint: { 'line-color': color, 'line-width': 1.6 } }, UNDER);
  }

  /* ---------- bolle: le città che si vedono, e dove sarai tu a quell'ora ---------- */
  let bubbles: gl.Marker[] = [], ghost: gl.Marker | null = null;
  let spots: { h: Hour[]; box: HTMLElement }[] = [];
  const known = new Map<string, { t: number; h: Hour[] }>();
  async function cities(me: number) {
    const seen: { p: LL; me?: boolean; x: number; y: number }[] = [], here = S.fix.peek();
    if (here) seen.push({ p: here, me: true, ...map.project(xy(here)) });
    const layers = ['place-city', 'place-town'].filter((l) => map.getLayer(l));
    for (const f of map.queryRenderedFeatures({ layers })) {
      if (f.geometry.type !== 'Point' || seen.length >= 10) continue;
      const [lng, lat] = f.geometry.coordinates, q = map.project([lng, lat]), w = map.getContainer();
      if (q.x < 70 || q.x > w.clientWidth - 70 || q.y < 90 || q.y > w.clientHeight - 200 || seen.some((s) => Math.hypot(s.x - q.x, (s.y - q.y) * 1.4) < 105)) continue;
      seen.push({ p: { lat, lng }, x: q.x, y: q.y });
    }
    const id = (p: LL) => `${p.lat.toFixed(2)},${p.lng.toFixed(2)}`;
    const miss = seen.filter((s) => !(Date.now() - (known.get(id(s.p))?.t ?? 0) < 30 * 60_000));
    if (miss.length) try {
      (await hours(miss.map((s) => s.p))).forEach((h, i) => known.set(id(miss[i].p), { t: Date.now(), h }));
    } catch {
      /* si mostrano quelle già note */
    }
    if (me !== load) return;
    bubbles.forEach((b) => b.remove());
    spots = [];
    bubbles = seen.flatMap((s) => {
      const k = known.get(id(s.p));
      if (!k) return [];
      const e = html(`bubble${s.me ? ' me-here' : ''}`, '<b></b>'); // il nome c'è già, è quello della mappa
      spots.push({ h: k.h, box: e.firstElementChild as HTMLElement });
      return new gl.Marker({ element: e, anchor: 'bottom', offset: [0, s.me ? -20 : -12] }).setLngLat(xy(s.p)).addTo(map);
    });
    label();
  }
  function label() {
    const t = S.frames.peek()[S.frame.peek()]?.t ?? Date.now();
    for (const { h, box } of spots) {
      const i = Math.max(0, h.findIndex((x) => x.t + 36e5 > t)), x = h[i];
      const mm = x.rain + x.snow;
      box.textContent = on === 'wind' ? `${Math.round(x.gust)}` : on === 'rain' ? (mm >= 0.1 ? `${mm.toFixed(1).replace('.', ',')} mm` : `${Math.round(x.temp) || 0}°`) : on === 'road' ? SURFACE[surface(h.slice(Math.max(0, i - 8), i + 1))].name : `${Math.round(x.temp) || 0}°`;
    }
  }
  /** Con un percorso scelto, un segno mostra dove sarai all'ora del cursore. */
  function ghosts() {
    const r = S.active.peek(), t = S.frames.peek()[S.frame.peek()]?.t;
    ghost?.remove();
    ghost = null;
    if (!r || !t || !on || on === 'sky') return;
    const from = S.view.peek()?.along ?? 0, go = Date.now() + (S.driving.peek() ? 0 : S.departIn.peek() * 36e5), s = (t - go) / 1000 + timeAt(r, from);
    if (s < 0 || s > r.time) return;
    let lo = from, hi = r.dist;
    for (let i = 0; i < 24; i++) timeAt(r, (lo + hi) / 2) < s ? (lo = (lo + hi) / 2) : (hi = (lo + hi) / 2);
    ghost = new gl.Marker({ element: html('ghost-me', `<i></i><small>Tu alle ${clock(t)}</small>`) }).setLngLat(xy(pointAt(r.pts, r.cum, lo).at)).addTo(map);
  }

  /* ---------- vento: fili che scorrono nella direzione vera ---------- */
  let wind: { c: HTMLCanvasElement; raf: number } | null = null;
  function stopWind() {
    if (!wind) return;
    cancelAnimationFrame(wind.raf);
    wind.c.remove();
    wind = null;
  }
  function startWind() {
    if (wind || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const c = document.createElement('canvas'), g = c.getContext('2d')!, w = map.getContainer().clientWidth, h = map.getContainer().clientHeight;
    [c.width, c.height] = [w, h];
    c.className = 'wind';
    map.getCanvasContainer().appendChild(c);
    const born = () => ({ x: Math.random() * w, y: Math.random() * h, life: 20 + Math.random() * 60 });
    const list = Array.from({ length: Math.round((w * h) / 1300) }, born);
    let last = 0;
    const step = (now: number) => {
      if (!wind) return;
      wind.raf = requestAnimationFrame(step);
      if (now - last < 33 || document.visibilityState !== 'visible') return;
      last = now;
      if (map.isMoving()) return g.clearRect(0, 0, w, h);
      g.globalCompositeOperation = 'destination-in';
      g.fillStyle = 'rgb(0 0 0 / .92)';
      g.fillRect(0, 0, w, h);
      g.globalCompositeOperation = 'source-over';
      g.strokeStyle = '#c9f8ff';
      g.lineWidth = 1.3;
      g.beginPath();
      const f = S.frames.peek()[S.frame.peek()], k = field && f ? hourAt(field, f.t) : 0;
      for (const p of list) {
        const at = map.unproject([p.x, p.y]), v = field && windAt(field, at.lat, at.lng, k);
        if (!v || --p.life < 0) Object.assign(p, born());
        else {
          g.moveTo(p.x, p.y);
          p.x += v[0] * 0.09;
          p.y -= v[1] * 0.09;
          g.lineTo(p.x, p.y);
        }
      }
      g.stroke();
    };
    wind = { c, raf: 0 };
    wind.raf = requestAnimationFrame(step);
  }

  /* ---------- aerei: anche in guida, non solo qui ---------- */
  const craft = new Map<string, { m: gl.Marker; c: Craft; ico: HTMLElement; tag: HTMLElement }>();
  function planes() {
    const want = new Map(S.craft.value.map((c) => [c.id, c]));
    if (S.maps.value ? S.maps.value !== 'sky' : S.mode.value === 'plan') want.clear();
    for (const [id, x] of craft) if (!want.has(id)) (x.m.remove(), craft.delete(id));
    for (const [id, c] of want) {
      let x = craft.get(id);
      if (!x) {
        const e = html(`craft k-${c.kind}`, `<svg viewBox="0 0 32 32" width="34" height="34">${SHAPE[c.kind]}</svg><small></small>`);
        e.setAttribute('role', 'button');
        e.addEventListener('click', (ev) => (ev.stopPropagation(), (S.plane.value = id)));
        craft.set(id, (x = { m: new gl.Marker({ element: e }).setLngLat(xy(c.at)).addTo(map), c, ico: e.querySelector('svg')! as unknown as HTMLElement, tag: e.querySelector('small')! }));
      }
      x.c = c;
      x.tag.textContent = c.alt === null ? 'a terra' : `${esc(c.call || nameOf(c))} ${Math.round(c.alt / 10) * 10} m`;
      x.m.getElement().classList.toggle('sel', S.plane.value === id);
      x.m.getElement().classList.toggle('sos', !!c.alert);
    }
  }
  const glide = () => {
    const turn = map.getBearing();
    for (const { m, c, ico } of craft.values()) {
      m.setLngLat(xy(move(c.at, (c.kmh / 3.6) * Math.min(60, (Date.now() - c.seen) / 1000), c.heading)));
      ico.style.transform = `rotate(${c.heading - turn}deg)`;
    }
  };
  const gt = setInterval(() => craft.size && document.visibilityState === 'visible' && glide(), 120);

  /* ---------- apertura, chiusura, spostamenti ---------- */
  const settle = () => {
    if (!on) return;
    const c = map.getCenter(), b = box();
    eye.at = { lat: c.lat, lng: c.lng };
    eye.km = Math.max(20, Math.min(250, dist(eye.at, { lat: b.n, lng: b.e }) / 1000));
    if (on === 'sky') void lookUp();
    else if (FIELD[on]) void refresh();
  };
  let st = 0;
  map.on('moveend', () => {
    clearTimeout(st);
    if (on) st = setTimeout(settle, 500) as unknown as number;
  });
  map.on('style.load', () => {
    styled = true;
    if (on) void begin(on);
  });
  off.push(
    effect(() => {
      const l = S.maps.value;
      if (l && !on) {
        cam = { center: map.getCenter(), zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() };
        S.follow.value = false;
        S.pin.value = null;
        const f = S.fix.peek(), r = S.active.peek(), flat = { pitch: 0, bearing: 0, duration: 700 };
        map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 });
        if (r && !S.driving.peek()) {
          const b = boxOf(r.pts);
          map.fitBounds([[b.w, b.s], [b.e, b.n]], { ...flat, padding: { top: 110, bottom: 250, left: 60, right: 60 }, maxZoom: 9.5 });
        } else map.easeTo({ ...flat, center: f ? xy(f) : [12.5, 42.2], zoom: f ? 7.8 : 5.2 });
      }
      if (l === on) return;
      if (l && styled) queueMicrotask(() => void begin(l));
      else if (l) on = l;
      else {
        load++;
        on = null;
        clear();
        S.frames.value = [];
        S.plane.value = null;
        if (S.mode.peek() === 'home' || S.driving.peek()) recenter();
        else if (cam) map.easeTo({ ...cam, duration: 500 });
      }
    }),
    effect(() => void (S.frame.value, S.frames.value.length && show())),
    effect(() => {
      planes();
      glide();
    }),
    // il radar cambia ogni dieci minuti: si tiene aggiornato finché la mappa è aperta
    (() => {
      const t = setInterval(() => on === 'rain' && S.frame.peek() === S.frames.peek().findLastIndex((x) => x.radar) && void begin('rain'), 5 * 60_000);
      return () => clearInterval(t);
    })(),
  );
  return () => {
    clearInterval(gt);
    clearTimeout(st);
    load++;
    stopWind();
    off.forEach((f) => f());
  };
}
