/** Mappa di riserva senza WebGL2: riquadri OpenStreetMap su canvas, orientata al nord. */
import { effect } from '@preact/signals';
import type { LL } from '../core/types.ts';
import { boxOf } from '../core/geo.ts';
import * as S from '../nav/state.ts';
import { inset } from './map-shared.ts';
import type { MapHandle } from './map-shared.ts';

const TONE = { red: '#e5352b', amber: '#f08a00', blue: '#1b62c4', violet: '#8a3fd1' };
const mx = (lng: number) => (lng + 180) / 360;
const my = (lat: number) => {
  const s = Math.sin((lat * Math.PI) / 180);
  return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
};

export function createLite(box: HTMLElement, tone: (c: string) => keyof typeof TONE): MapHandle {
  const c = document.createElement('canvas');
  c.style.cssText = 'width:100%;height:100%;touch-action:none;display:block';
  box.append(c);
  const g = c.getContext('2d')!;
  const start = S.fix.peek() ?? { lat: 42.6, lng: 12.2 };
  const cam = { x: mx(start.lng), y: my(start.lat), z: S.fix.peek() ? 15 : 6 };
  const tiles = new Map<string, HTMLImageElement>();
  let queued = false;
  const ask = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(paint);
  };

  function paint() {
    queued = false;
    const d = Math.min(2, devicePixelRatio), W = c.clientWidth, H = c.clientHeight;
    if (c.width !== W * d || c.height !== H * d) [c.width, c.height] = [W * d, H * d];
    g.setTransform(d, 0, 0, d, 0, 0);
    const night = S.night.peek();
    g.fillStyle = night ? '#0f1415' : '#e9ece8';
    g.fillRect(0, 0, W, H);
    const size = 256 * 2 ** cam.z, z = Math.min(19, Math.round(cam.z)), n = 2 ** z, ts = size / n;
    const ox = cam.x * size - W / 2, oy = cam.y * size - (inset.top + H - inset.bottom) / 2;
    g.filter = night ? 'invert(1) hue-rotate(180deg) brightness(.8) saturate(.5)' : 'saturate(.7)';
    for (let i = Math.floor(ox / ts); i * ts < ox + W; i++) for (let j = Math.floor(oy / ts); j * ts < oy + H; j++) {
      if (j < 0 || j >= n) continue;
      const k = `${z}/${((i % n) + n) % n}/${j}`;
      let im = tiles.get(k);
      if (!im) {
        im = new Image();
        im.onload = ask;
        im.src = `https://tile.openstreetmap.org/${k}.png`;
        tiles.set(k, im);
        if (tiles.size > 300) tiles.delete(tiles.keys().next().value!);
      }
      if (im.complete && im.naturalWidth) g.drawImage(im, i * ts - ox, j * ts - oy, ts + 0.5, ts + 0.5);
    }
    g.filter = 'none';
    const at = (p: LL): [number, number] => [mx(p.lng) * size - ox, my(p.lat) * size - oy];
    const act = S.active.peek();
    for (const r of [...S.routes.peek().filter((x) => x !== act && !S.driving.peek()), ...(act ? [act] : [])]) {
      g.beginPath();
      const step = Math.max(1, Math.floor(r.pts.length / 4000));
      for (let i = 0; i < r.pts.length; i += step) g.lineTo(...at(r.pts[i]));
      g.lineJoin = g.lineCap = 'round';
      for (const [col, lw] of r === act ? ([['#4a3a00', 9], ['#ffc800', 6]] as const) : ([['#5d6663', 7], ['#a7b0ac', 4.5]] as const)) {
        g.strokeStyle = col;
        g.lineWidth = lw;
        g.stroke();
      }
    }
    const dot = (p: LL, col: string, r: number) => {
      const [x, y] = at(p);
      if (x < -20 || y < -20 || x > W + 20 || y > H + 20) return;
      g.beginPath();
      g.arc(x, y, r, 0, 7);
      g.fillStyle = col;
      g.strokeStyle = '#fff';
      g.lineWidth = 2;
      g.fill();
      g.stroke();
    };
    for (const a of act?.alerts ?? S.free.peek()?.ahead ?? []) dot(a.at, TONE[tone(a.cat)], 7);
    for (const p of S.pois.peek()) dot(p.at, '#0a4b9e', 6);
    const t = S.trip.peek();
    if (t) dot(t.to.at, '#111615', 9);
    const f = S.view.peek()?.snap?.at ?? S.view.peek()?.fix ?? S.fix.peek();
    if (f) {
      const [x, y] = at(f), h = S.view.peek()?.snap?.heading ?? S.fix.peek()?.heading ?? 0;
      g.save();
      g.translate(x, y);
      g.rotate((h * Math.PI) / 180);
      g.beginPath();
      g.moveTo(0, -17);
      g.lineTo(13, 15);
      g.lineTo(0, 8);
      g.lineTo(-13, 15);
      g.closePath();
      g.fillStyle = '#ffc800';
      g.strokeStyle = '#111615';
      g.lineWidth = 3;
      g.fill();
      g.stroke();
      g.restore();
    }
  }

  const center = (p: LL, z?: number) => {
    [cam.x, cam.y] = [mx(p.lng), my(p.lat)];
    if (z) cam.z = z;
    ask();
  };
  const ptr = new Map<number, [number, number]>();
  let gap = 0;
  c.onpointerdown = (e) => {
    c.setPointerCapture(e.pointerId);
    ptr.set(e.pointerId, [e.clientX, e.clientY]);
    gap = 0;
  };
  c.onpointermove = (e) => {
    const p = ptr.get(e.pointerId);
    if (!p) return;
    const size = 256 * 2 ** cam.z;
    cam.x -= (e.clientX - p[0]) / size / ptr.size;
    cam.y -= (e.clientY - p[1]) / size / ptr.size;
    ptr.set(e.pointerId, [e.clientX, e.clientY]);
    if (ptr.size === 2) {
      const [a, b] = [...ptr.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (gap) cam.z = Math.max(4, Math.min(18.5, cam.z + Math.log2(d / gap)));
      gap = d;
    }
    S.follow.value = false;
    ask();
  };
  c.onpointerup = c.onpointercancel = (e) => void ptr.delete(e.pointerId);
  c.onwheel = (e) => {
    e.preventDefault();
    cam.z = Math.max(4, Math.min(18.5, cam.z - e.deltaY / 400));
    ask();
  };
  const ro = new ResizeObserver(ask);
  ro.observe(box);
  const off = [
    effect(() => {
      const v = S.view.value, f = v?.snap?.at ?? v?.fix ?? S.fix.value;
      void (S.night.value, S.pois.value, S.free.value, S.trip.value);
      if (f && S.follow.value && S.mode.value !== 'plan') center(f, S.driving.value || S.free.value ? 16.3 : Math.max(cam.z, 14));
      else ask();
    }),
    effect(() => {
      const l = S.routes.value;
      if (S.mode.value !== 'plan' || !l.length) return ask();
      const b = boxOf(l.flatMap((r) => r.pts));
      const w = mx(b.e) - mx(b.w), h = my(b.s) - my(b.n);
      const z = Math.log2(Math.min((c.clientWidth - 60) / w, Math.max(120, c.clientHeight - inset.top - inset.bottom - 60) / h) / 256);
      [cam.x, cam.y, cam.z] = [(mx(b.e) + mx(b.w)) / 2, (my(b.s) + my(b.n)) / 2, Math.min(16, z)];
      ask();
    }),
  ];
  return {
    recenter: () => (S.follow.value = true),
    fly: (p, z = 16) => {
      S.follow.value = false;
      center(p, z);
    },
    destroy: () => {
      off.forEach((f) => f());
      ro.disconnect();
      c.remove();
    },
  };
}
