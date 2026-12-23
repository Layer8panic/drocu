import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Route } from '../core/types.ts';
import { best, metrics } from '../core/metrics.ts';
import { CAT, clock, fmtDist, fmtTime, GOAL, it, LEVEL } from '../core/format.ts';
import { dist } from '../core/geo.ts';
import type { Goal, Cat } from '../core/types.ts';
import type { Place } from '../data/routing.ts';
import type { Poi } from '../data/bundle.ts';
import { fuelMeta, poisNear, poisOnRoute } from '../data/bundle.ts';
import { warm } from '../data/italia.ts';
import { favs, recents, search } from '../data/search.ts';
import { weatherLine } from '../data/weather.ts';
import { Strip } from './strip.tsx';
import { CarBanner } from './park.tsx';
import { walkS } from '../core/parking.ts';
import { tomtomKey } from '../data/traffic.ts';
import * as S from '../nav/state.ts';
import * as N from '../nav/session.ts';
import type { IconName } from './icons.tsx';
import { CatIcon, Icon } from './icons.tsx';
import { Btn, FUEL, Sheet } from './bits.tsx';

/** Il consiglio per il pieno: sempre in vista, tocchi e ci vai. */
export function Fill({ route }: { route?: boolean }) {
  const f = S.fill.value;
  if (!f) return null;
  const row = (p: Poi, t: string) => {
    const where = route ? `tra ${fmtDist(p.along - (S.view.value?.along ?? 0))}` : `a ${fmtDist(p.off)}`;
    const save = p === f.best && f.saving >= 0.5 && <em>risparmi circa {it(f.saving, 2)} €</em>;
    return (
      <button type="button" class={`fill ${route ? 'slim' : ''}`} key={p.id} onClick={() => void (route ? N.detour(asPlace(p)) : N.go(asPlace(p)))}>
        <span class="price">{it(p.value, 3)}<small>€</small></span>
        <span class="grow"><b>{t}: {p.title}</b><small>{where}{save && <> · {save}</>}{!route && p.sub && ` · ${p.sub}`}</small></span>
        <Icon n={route ? 'plus' : 'next'} size={18} />
      </button>
    );
  };
  return row(f.best, route ? 'Pieno qui' : 'Pieno più conveniente');
}

/* ------------------------------ schermata iniziale ------------------------------ */

export function Home({ open, setFav, openCar }: { open: () => void; openCar: () => void; setFav: (k: 'home' | 'work') => void }) {
  const f = favs.get();
  const usual = useMemo(() => recents.usual(), []);
  const [res, setRes] = useState(N.resumable);
  const tile = (n: IconName, t: string, sub: string, go: () => void) => <button class="tile" onClick={go}><Icon n={n} /><span><b>{t}</b><small>{sub}</small></span></button>;
  return (
    <div class="home" data-inset="bottom">
      {S.lastTrip.value && <div class="banner"><Icon n="flag" /><span class="grow"><b>{S.lastTrip.value.to || 'Viaggio finito'}</b><small>{it(S.lastTrip.value.km, 1)} km in {fmtTime(S.lastTrip.value.min * 60)}, media {Math.round(S.lastTrip.value.avg)} km/h</small></span><Btn n="close" label="Chiudi" onClick={() => (S.lastTrip.value = null)} /></div>}
      {res && <div class="banner"><Icon n="road" /><button class="grow" onClick={() => void N.resume()}><b>Riprendi il viaggio</b><small>verso {res.to.title}</small></button><Btn n="close" label="Lascia stare" onClick={() => (N.forgetResume(), setRes(null))} /></div>}
      <CarBanner open={openCar} />
      {(S.gps.value === 'denied' || S.gps.value === 'none') && <div class="banner warn"><Icon n="locate" /><span><b>Posizione spenta</b><small>Su iPhone: Impostazioni, App, Safari, Posizione, Consenti. Poi riapri Drocu.</small></span></div>}
      <button class="finder" onClick={open}><Icon n="search" /><span>Dove andiamo?</span></button>
      <Fill />
      <div class="tiles">
        {usual && usual.title !== f.home?.title && usual.title !== f.work?.title && tile('clock', usual.title, 'di solito a quest’ora', () => void N.go(usual))}
        {tile('home', 'Casa', f.home?.title ?? 'Imposta', () => (f.home ? void N.go(f.home) : setFav('home')))}
        {tile('work', 'Lavoro', f.work?.title ?? 'Imposta', () => (f.work ? void N.go(f.work) : setFav('work')))}
        {!S.parked.value && S.fix.value && tile('car', 'Auto qui', 'Segna il parcheggio', () => void N.parkHere())}
      </div>
    </div>
  );
}

/* ------------------------------------ ricerca ------------------------------------ */

export function Search({ title, onPick, onClose, allowHere }: { title: string; onPick: (p: Place | null) => void; onClose: () => void; allowHere?: boolean }) {
  const [q, setQ] = useState('');
  const [list, setList] = useState<Place[]>([]);
  const [state, setState] = useState<'' | 'busy' | 'none' | 'error'>('');
  const [near, setNear] = useState<'fuel' | 'ev' | null>(null);
  const [old, setOld] = useState(recents.all);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => (warm(), input.current?.focus()), []);
  useEffect(() => {
    if (q.trim().length < 3) {
      setList([]);
      setState('');
      return;
    }
    const c = new AbortController();
    const t = setTimeout(() => {
      setState('busy');
      search(q.trim(), S.fix.peek(), c.signal, (l) => (setList(l), setState(''))).then((r) => c.signal.aborted || (setList(r), setState(r.length ? '' : 'none')), () => !c.signal.aborted && setState('error'));
    }, 180);
    return () => (clearTimeout(t), c.abort());
  }, [q]);
  const here = S.fix.value;
  const row = (p: Place, n: IconName, extra?: preact.ComponentChild) => (
    <li key={p.title + p.sub + p.at.lat}><button onClick={() => onPick(p)}><Icon n={n} /><span class="grow"><b>{p.title}</b><small>{p.sub}</small></span>{here && <span class="num">{fmtDist(dist(here, p.at))}</span>}</button>{extra}</li>
  );
  if (near) return <NearPois kind={near} onClose={() => setNear(null)} onPick={onPick} />;
  return (
    <div class="searching" role="dialog" aria-label={title}>
      <form class="searchbar" onSubmit={(e) => (e.preventDefault(), list[0] && onPick(list[0]))}>
        <Btn n="back" label="Indietro" onClick={onClose} />
        <input ref={input} value={q} onInput={(e) => setQ(e.currentTarget.value)} placeholder={title} aria-label={title} autocomplete="off" autocorrect="off" enterkeyhint="search" />
        {q && <Btn n="close" label="Cancella" onClick={() => (setQ(''), input.current?.focus())} />}
      </form>
      <div class="scroll">
        <ul class="places">
          {allowHere && !q && <li><button onClick={() => onPick(null)}><Icon n="locate" /><span class="grow"><b>Dove sono adesso</b></span></button></li>}
          {!allowHere && !q && <><li><button onClick={() => setNear('fuel')}><Icon n="fuel" /><span class="grow"><b>{FUEL[S.settings.value.fuel]} meno cara qui vicino</b><small>Prezzi comunicati al Ministero</small></span></button></li><li><button onClick={() => setNear('ev')}><Icon n="bolt" /><span class="grow"><b>Colonnine qui vicino</b></span></button></li></>}
          {list.map((p) => row(p, 'pin'))}
        </ul>
        {state === 'busy' && !list.length && <p class="mute pad">Cerco…</p>}
        {state === 'none' && <p class="mute pad">Non trovo niente con questo nome. Prova con via, numero e città.</p>}
        {state === 'error' && <p class="mute pad">La ricerca non risponde. Controlla la rete, oppure tieni premuto un punto sulla mappa.</p>}
        {!q && old.length > 0 && <><h3>Recenti</h3><ul class="places">{old.map((p) => row(p, 'clock', <Btn n="trash" label={`Togli ${p.title}`} onClick={() => (recents.remove(p), setOld(recents.all()))} />))}</ul></>}
      </div>
    </div>
  );
}

/* ---------------------------- distributori e colonnine ---------------------------- */

const asPlace = (p: Poi): Place => ({ title: p.title, sub: p.sub, at: p.at });

function PoiRow({ p, where, action, go }: { p: Poi; where: string; action: string; go: () => void }) {
  return (
    <li class="poi"><span class="price">{p.kind === 'fuel' ? it(p.value, 3) : p.kind === 'ev' ? (p.value ? `${p.value}` : '?') : <Icon n="rest" />}<small>{p.kind === 'fuel' ? '€' : p.kind === 'ev' ? 'kW' : ''}</small></span><span class="grow"><b>{p.title}</b><small>{[p.motorway && 'in autostrada', where, p.kind === 'fuel' && p.sub].filter(Boolean).join(' · ')}</small></span><button class="mini" onClick={go}>{action}</button></li>
  );
}

function NearPois({ kind, onClose, onPick }: { kind: 'fuel' | 'ev'; onClose: () => void; onPick: (p: Place) => void }) {
  const [list, setList] = useState<Poi[] | null | 'error'>(null);
  const [at, setAt] = useState('');
  useEffect(() => {
    if (kind === 'fuel') void fuelMeta().then((m) => setAt(m.at), () => {});
    void N.here().then((p) => (p ? poisNear(kind, p, S.settings.peek(), kind === 'fuel' ? 6 : 10) : Promise.reject())).then((l) => setList(l.sort((a, b) => (kind === 'fuel' ? a.value + a.off / 1e5 - b.value - b.off / 1e5 : a.off - b.off)).slice(0, 25)), () => setList('error'));
  }, []);
  return (
    <Sheet full title={kind === 'fuel' ? `${FUEL[S.settings.value.fuel]} qui vicino` : 'Colonnine qui vicino'} onClose={onClose}>
      {list === null && <p class="mute">Cerco…</p>}
      {list === 'error' && <p class="mute">Mi manca la tua posizione oppure l’elenco non è ancora scaricato. Riprova tra poco.</p>}
      {Array.isArray(list) && !list.length && <p class="mute">Niente nel raggio di qualche chilometro.</p>}
      {Array.isArray(list) && <ul>{list.map((p) => <PoiRow key={p.id} p={p} where={`a ${fmtDist(p.off)}`} action="Vai" go={() => onPick(asPlace(p))} />)}</ul>}
      {at && <p class="mute">Prezzi del {at.split('-').reverse().join('/')}, dati MIMIT.</p>}
    </Sheet>
  );
}

export function AlongPois({ onClose }: { onClose: () => void }) {
  const r = S.active.value, s = S.settings.value;
  const [kind, setKind] = useState<Poi['kind']>(s.vehicle === 'ev' ? 'ev' : 'fuel');
  const [sort, setSort] = useState<'cheap' | 'near'>(kind === 'fuel' ? 'cheap' : 'near');
  const [list, setList] = useState<Poi[] | null | 'error'>(null);
  const along = S.view.value?.along ?? 0;
  useEffect(() => {
    if (!r) return;
    let on = true;
    setList(null);
    poisOnRoute(kind, r, s).then((l) => {
      if (!on) return;
      const left = l.filter((p) => p.along > (S.view.peek()?.along ?? 0) + 200);
      setList(left);
      S.pois.value = kind === 'fuel' ? [...left].sort((a, b) => a.value - b.value).slice(0, 30) : left;
    }, () => on && setList('error'));
    return () => void (on = false);
  }, [kind, r?.id]);
  const close = () => {
    if (S.driving.peek()) S.pois.value = [];
    onClose();
  };
  const shown = Array.isArray(list) ? [...list].sort((a, b) => (sort === 'cheap' && kind === 'fuel' ? a.value - b.value : sort === 'cheap' && kind === 'ev' ? b.value - a.value : a.along - b.along)).slice(0, 40) : [];
  return (
    <Sheet full title="Lungo la strada" onClose={close}>
      <div class="seg" role="radiogroup" aria-label="Cosa cerchi">{([['fuel', 'Carburante'], ['ev', 'Colonnine'], ['area', 'Aree di sosta']] as const).map(([k, t]) => <button key={k} role="radio" aria-checked={kind === k} onClick={() => setKind(k)}>{t}</button>)}</div>
      {kind !== 'area' && <div class="seg small" role="radiogroup" aria-label="Ordine">{([['cheap', kind === 'fuel' ? 'Prima i più economici' : 'Prima le più potenti'], ['near', 'In ordine di strada']] as const).map(([k, t]) => <button key={k} role="radio" aria-checked={sort === k} onClick={() => setSort(k)}>{t}</button>)}</div>}
      {list === null && <p class="mute">Cerco lungo il percorso…</p>}
      {list === 'error' && <p class="mute">Questo elenco non è ancora disponibile sul telefono. Serve la rete la prima volta.</p>}
      {Array.isArray(list) && !list.length && <p class="mute">Niente su questa strada.</p>}
      <ul>{shown.map((p) => <PoiRow key={p.id} p={p} where={`tra ${fmtDist(p.along - along)}${p.off > 150 && !p.motorway ? `, ${fmtDist(p.off)} fuori strada` : ''}`} action="Aggiungi" go={() => (close(), void N.detour(asPlace(p)))} />)}</ul>
    </Sheet>
  );
}

/* ------------------------------ scelta del percorso ------------------------------ */

function RouteRow({ r, on, fastest }: { r: Route; on: boolean; fastest: Route }) {
  const s = S.settings.value;
  const m = metrics(r, s, S.price.value ?? 1.8);
  const count = new Map<Cat, number>();
  for (const a of r.alerts) if (a.cat !== 'tutor_end' && a.cat !== 'ztl') count.set(a.cat, (count.get(a.cat) ?? 0) + 1);
  const extra = m.time - fastest.time - (fastest.delay ?? 0);
  return (
    <button class="route" role="radio" aria-checked={on} onClick={() => N.select(r.id)}>
      <span class="split"><strong>{fmtTime(m.time)}</strong><span class="num">{fmtDist(r.dist)}</span></span>
      <b>{r.foot ? 'A piedi' : r.name}</b>
      {r.foot && <small>{[`circa ${(Math.round(r.dist / 72) * 100).toLocaleString('it-IT')} passi`, r.climb && r.climb > 15 && `${r.climb} m di salita`, r.steps.some((x) => x.kind === 'stairs') && 'ci sono scale', `arrivi alle ${clock(Date.now() + r.time * 1000)}`].filter(Boolean).join(' · ')}</small>}
      {!r.foot && <small>{[extra > 90 && `${fmtTime(extra)} in più`, `circa ${it(m.cost, 2)} € di ${s.vehicle === 'ev' ? 'ricarica' : 'carburante'}`, r.toll ? 'pedaggio' : 'senza pedaggio', r.ferry && 'traghetto', r.climb && r.climb > 250 && `${r.climb} m di salita`].filter(Boolean).join(' · ')}</small>}
      {r.delay !== null && <small class={r.delay > 300 ? 'bad' : 'good'}>{r.delay > 60 ? `${fmtTime(r.delay)} di traffico` : 'Traffico scorrevole'}</small>}
      {r.ztl.length > 0 && <small class="bad">Entra in: {r.ztl.join(', ')}</small>}
      {count.size > 0 && <span class="counts">{[...count].map(([c, n]) => <span key={c} class={CAT[c].tone} title={CAT[c].name} aria-label={`${CAT[c].name}: ${n}`}><CatIcon c={c} size={17} />{n}</span>)}</span>}
    </button>
  );
}

export function Plan({ onEdit, onStops, onPois }: { onEdit: (w: 'from' | 'to') => void; onStops: () => void; onPois: () => void }) {
  const t = S.trip.value, s = S.settings.value, list = S.routes.value, act = S.active.value;
  if (!t) return null;
  const goal = (g: Goal) => (S.set({ goal: g }), N.pick());
  const fastest = best(list, 'fast', s, 1.8) ?? list[0];
  const wx = weatherLine(S.weather.value, act?.foot);
  const demo = act?.engine === 'demo';
  const ev = s.vehicle === 'ev' && act ? s.charge - (metrics(act, s, 0).use / s.battery) * 100 : null;
  return (
    <>
      <div class="tripbar" data-inset="top">
        <Btn n="back" label="Torna alla mappa" onClick={N.home} />
        <div class="grow">
          <button onClick={() => onEdit('from')}><i class="dot" /><span>{t.from?.title ?? 'La tua posizione'}</span></button>
          {t.stops.map((p, i) => <div class="stop" key={i}><i class="dot s" /><span class="grow">{p.title}</span><Btn n="close" label={`Togli la tappa ${p.title}`} onClick={() => void N.go(t.to, { from: t.from, foot: t.foot, stops: t.stops.filter((_, k) => k !== i) })} /></div>)}
          <button onClick={() => onEdit('to')}><i class="dot e" /><b>{t.to.title}</b></button>
        </div>
        {!demo && !S.toCar.value && <Btn n="plus" label="Aggiungi una tappa" onClick={onStops} />}
      </div>
      <div class="planner" data-inset="bottom">
        {S.problem.value ? <div class="problem"><p>{S.problem.value}</p><div class="btns"><button class="wide" onClick={() => void N.go(t.to, { from: t.from, stops: t.stops, foot: t.foot })}>Riprova</button><button class="wide" onClick={() => onEdit('from')}>Scegli la partenza</button></div></div> : (
          <>
            {!demo && !S.toCar.value && <div class="seg how" role="radiogroup" aria-label="Come ci vai">{([[false, 'car', s.vehicle === 'moto' ? 'In moto' : 'In auto'], [true, 'walk', 'A piedi']] as const).map(([w, n, x]) => <button key={n} role="radio" aria-checked={!!t.foot === w} onClick={() => !!t.foot !== w && void N.go(t.to, { from: t.from, stops: t.stops, foot: w })}><Icon n={n} size={20} />{x}</button>)}</div>}
            {!t.foot && list.length > 1 && <div class="chips" role="radiogroup" aria-label="Che percorso preferisci">{(Object.keys(GOAL) as Goal[]).map((g) => <button key={g} role="radio" aria-checked={s.goal === g} title={GOAL[g].hint} onClick={() => goal(g)}>{GOAL[g].name}</button>)}</div>}
            <div class="routes" role="radiogroup" aria-label="Percorsi">
              {S.planning.value && !list.length && <><div class="ghost" /><p class="mute">Calcolo la strada…</p></>}
              {list.map((r) => <RouteRow key={r.id} r={r} on={r.id === act?.id} fastest={fastest} />)}
              {S.more.value && list.length > 0 && <p class="mute">Cerco altre strade e i limiti veri…</p>}
              {act && !act.foot && !demo && !S.more.value && act.delay === null && !tomtomKey(s) && <p class="mute">Tempi senza traffico: per averlo serve una chiave gratuita, la trovi spiegata nel menu, Dati e chiavi.</p>}
              {act && <div class="info">
              {S.warning.value && <p class={`wx lv${S.warning.value.level}`}><Icon n="flag" size={18} />Allerta {LEVEL[S.warning.value.level]} per {S.warning.value.risk}, zona {S.warning.value.zone} (Protezione Civile)</p>}
              {wx && <button class="wx" onClick={() => (S.maps.value = act.foot ? 'rain' : 'road')}><Icon n={act.foot ? 'rain' : 'road'} size={18} /><span class="grow">{wx}</span><u>Mappa</u></button>}
              {!act.foot && <Strip />}
              {!act.foot && !demo && <Fill route />}
              {ev !== null && <p class="wx"><Icon n="bolt" size={18} />{ev > 5 ? `Arrivi con circa il ${Math.round(ev)}% di batteria` : 'Con questa carica non ci arrivi: aggiungi una colonnina'}</p>}
              </div>}
            </div>
            {act && <div class="go">
              <div class="btns">
                {!act.foot && <button class="wide" onClick={onPois}><Icon n={s.vehicle === 'ev' ? 'bolt' : 'fuel'} />Soste</button>}
                {demo ? <button class="cta" onClick={() => N.startSim()}>Guarda la prova</button> : <button class="cta" onClick={N.start}>Parti</button>}
              </div>
            </div>}
          </>
        )}
      </div>
    </>
  );
}

export function PinCard({ onStop }: { onStop?: (p: Place) => void }) {
  const p = S.pin.value;
  if (!p) return null;
  const here = S.fix.value, far = here && dist(here, p.at);
  return <div class="pincard" data-inset="bottom"><div class="split"><span><b>{p.title}</b><small>{p.sub}</small></span><Btn n="close" label="Chiudi" onClick={() => (S.pin.value = null)} /></div><div class="btns">{onStop && <button class="wide" onClick={() => onStop(p)}>Tappa</button>}<button class="wide" onClick={() => void N.share(p.title, N.linkTo(p))}><Icon n="share" />Invia</button><button class="cta" onClick={() => void N.go(p)}>Vai qui</button></div>{!onStop && <div class="btns"><button class="wide" onClick={() => (void N.parkHere(p.at), (S.pin.value = null))}><Icon n="car" size={20} />Auto qui</button><button class="wide" onClick={() => void N.go(p, { foot: true })}><Icon n="walk" size={20} />A piedi{far !== null && far < 15_000 ? `, ${fmtTime(walkS(far, S.settings.value.pace))}` : ''}</button></div>}</div>;
}
