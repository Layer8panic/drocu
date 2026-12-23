import { useEffect, useRef, useState } from 'preact/hooks';
import { effect } from '@preact/signals';
import { CAT } from '../core/format.ts';
import type { Cat } from '../core/types.ts';
import type { Place } from '../data/routing.ts';
import { fuelMeta, loadCameras, loadZones } from '../data/bundle.ts';
import { favs } from '../data/search.ts';
import * as S from '../nav/state.ts';
import * as N from '../nav/session.ts';
import { Btn, HereChip } from './bits.tsx';
import { Drive, FreeDrive, Hud, useMap } from './drive.tsx';
import { AlongPois, Home, PinCard, Plan, Search } from './plan.tsx';
import { Report, TripMenu } from './sheets.tsx';
import { Menu } from './menu.tsx';
import { ParkSheet } from './park.tsx';
import { Maps, Overhead, PlaneCard } from './maps.tsx';
import { inset } from './map-shared.ts';
import type { MapHandle } from './map-shared.ts';

type Finder = 'to' | 'from' | 'stop' | 'home' | 'work';
type Panel = 'settings' | 'keys' | 'report' | 'menu' | 'pois' | 'hud' | 'car' | null;
const TITLE: Record<Finder, string> = { to: 'Dove andiamo?', from: 'Da dove parti?', stop: 'Aggiungi una tappa', home: 'Indirizzo di casa', work: 'Indirizzo del lavoro' };

let handle: MapHandle | null = null;
useMap(() => handle);

function MapBox() {
  const [life, setLife] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let dead = false;
    void (async () => {
      const can = !!document.createElement('canvas').getContext('webgl2');
      try {
        if (!can) throw new Error('niente WebGL2');
        const m = await import('./map.ts');
        if (dead) return;
        handle = m.createMap(box.current!, N.select);
        S.engine.value = '3D';
      } catch (e) {
        console.error(e);
        S.engine.value = `semplice, senza 3D (${e instanceof Error ? e.message.slice(0, 120) : 'errore'})`;
        box.current!.textContent = '';
        const m = await import('./lite.ts');
        if (!dead) handle = m.createLite(box.current!, (c) => CAT[c as Cat].tone);
      }
    })();
    return () => {
      dead = true;
      handle?.destroy();
      handle = null;
    };
  }, [life]);
  useEffect(() => {
    // iOS può liberare la memoria grafica quando cambi app: al rientro la mappa sarebbe nera, si rifà
    const back = () => document.visibilityState === 'visible' && setTimeout(() => handle?.lost?.() && setLife((n) => n + 1), 1200);
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, []);
  return <><div key={life} class="map" ref={box} role="application" aria-label="Mappa" /><div class="haze" /></>;
}

export function App() {
  const [find, setFind] = useState<Finder | null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const root = useRef<HTMLDivElement>(null);
  const mode = S.mode.value, free = !!S.free.value, live = !!S.maps.value;

  useEffect(() => {
    N.locate();
    addEventListener('click', N.firstTouch);
    // i dati notturni si scaricano a telefono tranquillo, così ci sono anche senza rete
    const warm = setTimeout(() => void Promise.allSettled([loadCameras(), loadZones(), fuelMeta()]), 4000);
    const p = N.fromLink();
    if (p) void N.go(p);
    const onHash = () => {
      const q = N.fromLink();
      if (q && !S.driving.peek()) void N.go(q);
    };
    addEventListener('hashchange', onHash);
    const off = effect(() => {
      const n = S.night.value;
      document.documentElement.dataset.theme = n ? 'night' : 'day';
      document.documentElement.dataset.look = S.settings.value.look;
      document.querySelector('meta[name=theme-color]')?.setAttribute('content', n ? '#0f1415' : '#e9ece8');
    });
    return () => (clearTimeout(warm), removeEventListener('hashchange', onHash), removeEventListener('click', N.firstTouch), off());
  }, []);

  // la mappa deve sapere quanto spazio le rubano i pannelli
  useEffect(() => {
    const measure = () => {
      const h = innerHeight;
      inset.top = inset.bottom = inset.left = 0;
      const side = matchMedia('(orientation: landscape) and (max-height: 560px)').matches;
      for (const e of root.current!.querySelectorAll<HTMLElement>('[data-inset]')) {
        const r = e.getBoundingClientRect();
        if (side) inset.left = Math.max(inset.left, r.right);
        else if (e.dataset.inset === 'top') inset.top = Math.max(inset.top, r.bottom);
        else inset.bottom = Math.max(inset.bottom, h - r.top);
      }
    };
    measure();
    const t = setInterval(measure, 400);
    return () => clearInterval(t);
  }, [mode, free, live]);

  const setFav = (k: 'home' | 'work') => (setPanel(null), setFind(k));
  const pick = (p: Place | null) => {
    const w = find, t = S.trip.peek();
    setFind(null);
    if (w === 'from') return t && void N.go(t.to, { from: p, stops: t.stops, foot: t.foot });
    if (!p) return;
    if (w === 'home' || w === 'work') {
      favs.set({ ...favs.get(), [w]: p });
      S.notify(w === 'home' ? 'Casa salvata' : 'Lavoro salvato');
    } else if (w === 'stop' && t) void N.go(t.to, { from: t.from, stops: [...t.stops, p], foot: t.foot });
    else if (t && mode === 'plan') void N.go(p, { from: t.from, stops: t.stops, foot: t.foot });
    else void N.go(p);
  };

  return (
    <div class={`app m-${mode}`} ref={root}>
      <MapBox />
      {live && <Maps map={() => handle} onMenu={() => setPanel('keys')} />}
      {!live && mode === 'home' && <Overhead />}
      {!live && mode === 'home' && !free && <>
        <HereChip /><div class="corner"><Btn n="menu" label="Menu" onClick={() => setPanel('settings')} />{S.engine.value === '3D' && <Btn n="layers" label="Mappe dal vivo" onClick={() => (S.maps.value = 'rain')} />}{S.engine.value === '3D' && <button type="button" class="round flat" onClick={() => S.set({ view3d: !S.settings.value.view3d })} aria-label={S.settings.value.view3d ? 'Passa alla mappa piatta' : 'Passa alla mappa in 3D'}>{S.settings.value.view3d ? '2D' : '3D'}</button>}{(!S.follow.value || S.gps.value !== 'ok') && <Btn n="locate" label="Dove sono" onClick={() => (N.locate(), handle?.recenter())} />}</div>
        {S.plane.value ? <PlaneCard /> : S.pin.value ? <PinCard /> : <Home open={() => setFind('to')} openCar={() => setPanel('car')} setFav={setFav} />}
      </>}
      {!live && mode === 'home' && free && <><div class="corner low"><Btn n="menu" label="Menu" onClick={() => setPanel('settings')} /></div><FreeDrive onReport={() => setPanel('report')} search={() => setFind('to')} /></>}
      {!live && mode === 'plan' && (S.pin.value ? <PinCard onStop={(p) => { const t = S.trip.peek()!; void N.go(t.to, { from: t.from, stops: [...t.stops, p], foot: t.foot }); }} /> : <Plan onEdit={setFind} onStops={() => setFind('stop')} onPois={() => setPanel('pois')} />)}
      {!live && S.driving.value && <Drive onReport={() => setPanel('report')} onMenu={() => setPanel('menu')} />}

      {(panel === 'settings' || panel === 'keys') && <Menu start={panel === 'keys' ? 'dati' : null} onClose={() => setPanel(null)} setFav={setFav} />}
      {panel === 'car' && <ParkSheet onClose={() => setPanel(null)} />}
      {panel === 'report' && <Report onClose={() => setPanel(null)} />}
      {panel === 'menu' && S.driving.value && <TripMenu onClose={() => setPanel(null)} onHud={() => setPanel('hud')} onPois={() => setPanel('pois')} onSettings={() => setPanel('settings')} />}
      {panel === 'pois' && <AlongPois onClose={() => setPanel(null)} />}
      {panel === 'hud' && S.driving.value && <Hud onExit={() => setPanel(null)} />}
      {find && <Search title={TITLE[find]} allowHere={find === 'from'} onPick={pick} onClose={() => setFind(null)} />}
      {!S.online.value && !S.driving.value && <div class="offline">Sei senza rete</div>}
      <div class="toast" role="status" aria-live="polite">{S.toast.value && <span>{S.toast.value}</span>}</div>
    </div>
  );
}
