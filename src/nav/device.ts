import type { Fix } from '../core/types.ts';
import { bearing, dist } from '../core/geo.ts';

export type Gps = 'off' | 'wait' | 'ok' | 'weak' | 'lost' | 'denied' | 'none';

/** GPS del telefono, con velocità e direzione ricavate quando il telefono non le dà. */
export class Locator {
  private id: number | null = null;
  private last: Fix | null = null;
  private onFix: (f: Fix) => void;
  private onState: (s: Gps) => void;
  constructor(onFix: (f: Fix) => void, onState: (s: Gps) => void) {
    this.onFix = onFix;
    this.onState = onState;
  }
  start() {
    if (this.id !== null) return;
    if (!('geolocation' in navigator)) return this.onState('none');
    this.onState('wait');
    this.id = navigator.geolocation.watchPosition((p) => this.push(p), (e) => {
      if (e.code === e.PERMISSION_DENIED) {
        this.stop();
        this.onState('denied');
      } else if (!this.last || Date.now() - this.last.t > 6000) this.onState('lost');
    }, { enableHighAccuracy: true, maximumAge: 0, timeout: 15_000 });
  }
  stop() {
    if (this.id !== null) navigator.geolocation.clearWatch(this.id);
    this.id = null;
  }
  private push({ coords: c, timestamp }: GeolocationPosition) {
    const p = { lat: c.latitude, lng: c.longitude };
    const l = this.last, dt = l ? (timestamp - l.t) / 1000 : 0;
    if (l && dt <= 0) return;
    const d = l ? dist(l, p) : 0;
    // salto impossibile (oltre 300 km/h): è un riflesso, si ignora
    if (l && dt < 8 && d / dt > 84 && c.accuracy > 20) return;
    const speed = c.speed !== null && c.speed >= 0 ? c.speed : l && dt < 10 && d > Math.min(4, c.accuracy / 2) ? d / dt : 0;
    const heading = c.heading !== null && c.heading >= 0 && speed > 0.8 ? c.heading : l && d > 6 && speed > 1 ? bearing(l, p) : l?.heading ?? null;
    this.last = { ...p, speed: speed < 0.6 ? 0 : speed, heading, acc: c.accuracy, t: timestamp, alt: c.altitude ?? undefined, altAcc: c.altitudeAccuracy ?? undefined };
    this.onState(c.accuracy > 60 ? 'weak' : 'ok');
    this.onFix(this.last);
  }
}

/** Schermo acceso durante la guida, riattivato quando si torna sull'app. */
let lock: WakeLockSentinel | null = null;
let want = false;
async function grab() {
  if (!want || lock || document.visibilityState !== 'visible') return;
  try {
    lock = await navigator.wakeLock.request('screen');
    lock.addEventListener('release', () => (lock = null));
  } catch {
    /* non supportato o batteria scarica */
  }
}
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => void grab());
export function awake(on: boolean) {
  want = on;
  if (on) void grab();
  else void lock?.release();
}

/** Bussola, per girare la freccia da fermo. Su iPhone va chiesta dopo un tocco. */
export async function compass(cb: (deg: number) => void): Promise<boolean> {
  const D = (globalThis as { DeviceOrientationEvent?: typeof DeviceOrientationEvent & { requestPermission?: () => Promise<string> } }).DeviceOrientationEvent;
  if (!D) return true;
  try {
    if (D.requestPermission && (await D.requestPermission()) !== 'granted') return true;
  } catch {
    return false; // non era un tocco valido: si riprova al prossimo
  }
  let t = 0;
  addEventListener('deviceorientation', (e) => {
    const x = e as DeviceOrientationEvent & { webkitCompassHeading?: number };
    const h = x.webkitCompassHeading ?? (x.absolute && x.alpha !== null ? 360 - x.alpha : undefined);
    if (h === undefined || Date.now() - t < 200) return;
    t = Date.now();
    cb((h + (screen.orientation?.angle ?? 0)) % 360);
  });
  return true;
}
