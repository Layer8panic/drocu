import { useEffect, useRef, useState } from 'preact/hooks';
import type { RoadClass, RouteAlert, Step } from '../core/types.ts';
import type { TutorView } from '../core/alerts.ts';
import type { Tip, View } from '../core/guide.ts';
import { CAT, clock, fmtDist, fmtTime, instruction, it, SOURCE } from '../core/format.ts';
import { spanAt } from '../core/limits.ts';
import * as S from '../nav/state.ts';
import * as N from '../nav/session.ts';
import type { IconName } from './icons.tsx';
import { Arrow, CatIcon, Icon, LaneArrow } from './icons.tsx';
import { Btn, CatBadge, HereChip, Limit } from './bits.tsx';
import { Overhead } from './maps.tsx';
import { CarFound, CarHint, Pointer } from './park.tsx';

/** Verde in autostrada, blu fuori città, bianco in centro: come i cartelli che hai davanti. */
export const signTone = (cls: RoadClass, ref = '') => (/^A\d/i.test(ref) || (cls === 'motorway' && !ref) ? 'green' : cls === 'urban' && !/^(SS|SP|SR|RA|SGC)/i.test(ref) ? 'white' : cls === 'motorway' ? 'green' : 'blue');

function Sign({ v }: { v: View }) {
  const s = v.step;
  if (!s) return null;
  const next = spanAt(S.active.value?.spans ?? [], s.along + 40);
  const tone = signTone(next?.cls ?? v.cls, s.ref ?? s.road);
  const title = s.toward ?? s.road;
  return (
    <div class={`sign ${tone} ${v.stepIn < 160 ? 'near' : ''}`} role="status">
      <div class="main">
        <Arrow s={s} size={76} />
        <div class="grow">
          <div class="dist">{fmtDist(v.stepIn)}</div>
          <div class="to">{s.kind === 'round' && s.exit ? `${s.exit}ª uscita${title ? ` · ${title}` : ''}` : title || instruction(s)}</div>
        </div>
        {s.ref && s.ref !== title && /^(A|SS|SP|SR|RA|\d)/i.test(s.ref) && !title.includes(s.ref) && <span class="plate">{s.ref}</span>}
      </div>
      {s.lanes && v.stepIn < 1200 && <div class="lanes" aria-label="Corsie">{s.lanes.map((l, i) => <span key={i} class={l.on ? 'on' : ''}>{(l.dirs.length ? l.dirs : ['through']).slice(0, 2).map((d) => <LaneArrow key={d} dir={d} />)}</span>)}</div>}
      {v.after && <div class="after">poi <Arrow s={v.after} size={26} /> {fmtDist(v.after.along - s.along)}</div>}
    </div>
  );
}

export function AlertCard({ a, d, more }: { a: RouteAlert; d: number; more: number }) {
  return (
    <div class={`alert ${CAT[a.cat].tone}`} role="status">
      <CatBadge c={a.cat} size={48} />
      <div class="grow">
        <b>{CAT[a.cat].name}</b>
        <small>{a.note ?? a.sources.map((x) => SOURCE[x]).join(', ')}{more > 0 ? ` · altri ${more} più avanti` : ''}</small>
      </div>
      {a.limit ? <Limit v={a.limit} size={42} /> : null}
      <div class="num">{fmtDist(d)}</div>
    </div>
  );
}

const TIP: Record<Tip['kind'], IconName> = { curve: 'curve', limit: 'down', sun: 'sun', weather: 'rain', break: 'rest' };
const TipLine = ({ t }: { t: Tip }) => (
  <div class={`tip ${t.strong ? 'strong' : ''}`} role="status"><span class={t.dir === 'left' ? 'flip' : ''}><Icon n={t.hairpin ? 'hairpin' : TIP[t.kind]} size={t.dir ? 34 : 24} /></span><span class="grow"><b>{t.text}</b>{t.sub && <small>{t.sub}</small>}</span>{t.d !== undefined && <span class="num">{fmtDist(t.d)}</span>}</div>
);

/** Quando il distributore consigliato si avvicina: un tocco e ci passi. */
function FillLine({ along }: { along: number }) {
  const b = S.fill.value?.best, d = b ? b.along - along : -1;
  const [no, setNo] = useState('');
  if (!b || no === b.id || d < 150 || d > 6000 || S.trip.value?.stops.some((x) => x.at.lat === b.at.lat)) return null;
  return <div class="tip fuel"><Icon n="fuel" size={24} /><span class="grow"><b>{it(b.value, 3)} € · {b.title}</b><small>il più conveniente, tra {fmtDist(d)}</small></span><button class="mini" onClick={() => void N.detour({ title: b.title, sub: b.sub, at: b.at })}>Vai</button><Btn n="close" label="Lascia stare" onClick={() => setNo(b.id)} /></div>;
}

export function TutorCard({ t }: { t: TutorView }) {
  return (
    <div class={`tutor ${t.over ? 'over' : ''}`}>
      <div class="split"><b>Tutor</b><span>ancora {fmtDist(t.left)}</span></div>
      <div class="cols">
        <div><strong>{t.avg ? Math.round(t.avg) : '–'}</strong><small>la tua media</small></div>
        <div><strong>{t.limit}</strong><small>massima</small></div>
        <div><strong>{t.max === null ? '–' : Math.min(199, Math.floor(t.max))}</strong><small>{t.over ? 'per rientrare' : 'da qui alla fine'}</small></div>
      </div>
      <div class="bar"><i style={{ width: `${Math.min(100, t.pct * 100)}%` }} /></div>
    </div>
  );
}

export function Ask({ a }: { a: RouteAlert }) {
  return <div class="ask"><CatIcon c={a.cat} /><b class="grow">{CAT[a.cat].name}: c’era?</b><button onClick={() => N.answer(a, true)}>Sì</button><button onClick={() => N.answer(a, false)}>No</button></div>;
}

export function Speed({ kmh, limit, guess, over }: { kmh: number; limit: number | null; guess: boolean; over: boolean }) {
  return <div class={`speed ${over ? 'over' : ''}`}><div class="kmh"><strong>{Math.round(kmh)}</strong><small>km/h</small></div><Limit v={limit} guess={guess} size={70} /></div>;
}

/**
 * Il nastro: i prossimi chilometri srotolati in verticale, tu in basso.
 * La scala si allarga vicino a te, così ciò che conta adesso ha più spazio.
 */
function Ribbon({ v }: { v: View }) {
  const box = useRef<HTMLDivElement>(null);
  const [h, setH] = useState(0);
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setH(e.contentRect.height));
    ro.observe(box.current!);
    return () => ro.disconnect();
  }, []);
  const r = S.active.value;
  const max = Math.max(1500, Math.min(8000, v.kmh * 55));
  const y = (d: number) => h * (1 - Math.sqrt(Math.max(0, Math.min(1, d / max))));
  const taken: number[] = [];
  const free = (p: number, gap: number) => p > 14 && p < h - 18 && taken.every((t) => Math.abs(t - p) >= gap) && !!taken.push(p);
  const alerts = v.ahead.filter((a) => a.along > v.along && a.along - v.along < max && a.cat !== 'tutor_end').map((a) => ({ a, p: y(a.along - v.along) })).filter((x) => free(x.p, 34));
  const spans = r?.spans.filter((s) => s.to > v.along && s.from < v.along + max) ?? [];
  let last = v.limit;
  const limits = spans.flatMap((s) => {
    if (s.from <= v.along || s.guess || s.limit === null || s.limit === last) return [];
    last = s.limit;
    const p = y(s.from - v.along);
    return free(p, 32) ? [{ p, l: s.limit }] : [];
  });
  const ticks = [500, 1000, 2000, 5000].filter((d) => d < max * 0.95);
  return (
    <div class="ribbon" ref={box} aria-hidden="true">
      <div class="lane" />
      {spans.filter((s) => s.tunnel).map((s) => <div key={s.from} class="tunnel" style={{ top: `${y(s.to - v.along)}px`, height: `${y(Math.max(0, s.from - v.along)) - y(s.to - v.along)}px` }} />)}
      {ticks.map((d) => <span key={d} class="tick" style={{ top: `${y(d)}px` }}>{d < 1000 ? d : `${d / 1000} km`}</span>)}
      {v.step && v.stepIn < max && <span class="turn" style={{ top: `${y(v.stepIn)}px` }} />}
      {limits.map((x) => <span key={x.p} class="at" style={{ top: `${x.p}px` }}><Limit v={x.l} size={27} /></span>)}
      {alerts.map(({ a, p }) => <span key={a.id} class="at" style={{ top: `${p}px` }}><CatBadge c={a.cat} size={32} /></span>)}
    </div>
  );
}

export function Drive({ onReport, onMenu }: { onReport: () => void; onMenu: () => void }) {
  const v = S.view.value;
  const s = S.settings.value, foot = S.active.value?.foot, to = S.trip.value?.to.at, car = S.toCar.value;
  if (!v) return <div class="hud-wait"><p>Aspetto la tua posizione…</p><button class="wide" onClick={() => N.stop()}>Annulla</button></div>;
  const near = Math.max(700, (v.kmh / 3.6) * 26);
  const next = v.ahead.filter((a) => a.along > v.along && a.cat !== 'tutor_end');
  const alert = !v.off && next[0] && next[0].along - v.along < near ? next[0] : null;
  return (
    <div class="drive">
      <div class="top" data-inset="top">
        {v.off || S.rerouting.value ? <div class="sign white wait"><b>{S.rerouting.value ? 'Ricalcolo il percorso…' : 'Sei fuori percorso'}</b></div> : <Sign v={v} />}
        {v.tutor ? <TutorCard t={v.tutor} /> : null}
        {alert ? <AlertCard a={alert} d={alert.along - v.along} more={next.length - 1} /> : v.ask ? <Ask a={v.ask} /> : v.tip?.strong ? <TipLine t={v.tip} /> : <><FillLine along={v.along} />{v.tip && <TipLine t={v.tip} />}</>}
        {v.fix.guess && <div class="note">Segnale GPS perso, posizione stimata</div>}
      </div>
      {!foot && !v.off && <Ribbon v={v} />}
      <div class="bottom" data-inset="bottom">
        <div class="deck">
          <div class="left"><Overhead />{foot ? <>{car && v.left < 120 && <CarHint />}{to && <Pointer to={to} label={car ? 'dall’auto' : undefined} />}</> : <><HereChip /><Speed kmh={v.kmh} limit={v.limit} guess={v.guess} over={v.over} /></>}</div>
          <div class="stack">
            {!S.follow.value && <Btn n="locate" label="Torna alla tua posizione" onClick={() => map()?.recenter()} />}
            <Btn n={s.muted ? 'mute' : 'sound'} label={s.muted ? 'Riattiva la voce' : 'Silenzia'} tone={s.muted ? 'red' : undefined} onClick={() => S.set({ muted: !s.muted })} />
            {!foot && <Btn n="plus" label="Segnala" tone="gold" onClick={onReport} />}
          </div>
        </div>
        {S.mode.value === 'sim' && <SimBar />}
        <div class="foot">
          <Btn n="close" label="Termina" onClick={() => N.stop()} />
          <button class="eta" onClick={onMenu} aria-label="Opzioni di viaggio"><strong>{clock(v.eta)}</strong><span>{fmtTime(v.leftS)} · {fmtDist(v.left)}</span></button>
          <Btn n="more" label="Opzioni" onClick={onMenu} />
        </div>
      </div>
      {v.arrived && <Arrived />}
    </div>
  );
}

function Arrived() {
  const t = S.trip.value;
  const [hid, setHid] = useState(false);
  if (hid) return null;
  if (S.toCar.value) return <CarFound hide={() => setHid(true)} />;
  return (
    <div class="veil mid"><div class="card done"><Icon n="flag" size={40} /><h2>Sei arrivato</h2><p>{t?.to.title}</p>{S.parked.value && !t?.foot && S.mode.value === 'drive' && <p class="mute">Ho segnato dove hai lasciato l’auto.</p>}<button class="cta" onClick={() => N.stop()}>Fine</button></div></div>
  );
}

function SimBar() {
  const s = S.sim.value, up = (p: Partial<S.Sim>) => (S.sim.value = { ...s, ...p });
  return (
    <div class="simbar">
      <Btn n={s.play ? 'pause' : 'play'} label={s.play ? 'Pausa' : 'Vai'} onClick={() => up({ play: !s.play })} />
      <div class="seg">{([1, 2, 5, 10] as const).map((x) => <button key={x} aria-pressed={s.x === x} aria-checked={s.x === x} onClick={() => up({ x })}>{x}×</button>)}</div>
      <label class="grow"><small>{s.over === 0 ? 'Al limite' : `${s.over > 0 ? '+' : ''}${s.over} km/h`}</small><input type="range" min={-30} max={40} step={5} value={s.over} aria-label="Velocità rispetto al limite" onInput={(e) => up({ over: Number(e.currentTarget.value) })} /></label>
    </div>
  );
}

/** Senza destinazione: solo la strada su cui sei, il limite e cosa c'è davanti. */
export function FreeDrive({ onReport, search }: { onReport: () => void; search: () => void }) {
  const f = S.free.value!, s = S.settings.value;
  const a = f.ahead[0];
  const ref = f.road.match(/^[A-Z]{1,3}\d+/)?.[0];
  return (
    <div class="drive free">
      <div class="top" data-inset="top">
        <div class={`sign mini ${signTone(f.cls, ref)}`}><b>{f.road || (f.loading ? 'Carico la strada…' : 'Strada senza nome')}</b></div>
        {f.tutor && <TutorCard t={f.tutor} />}
        {a && a.along < Math.max(700, f.kmh * 8) ? <AlertCard a={a} d={a.along} more={f.ahead.length - 1} /> : f.ask ? <Ask a={f.ask} /> : null}
      </div>
      <div class="bottom" data-inset="bottom">
        <div class="deck">
          <div class="left"><HereChip /><Speed kmh={f.kmh} limit={f.limit} guess={f.guess} over={f.over} /></div>
          <div class="stack">
            {!S.follow.value && <Btn n="locate" label="Torna alla tua posizione" onClick={() => map()?.recenter()} />}
            <Btn n={s.muted ? 'mute' : 'sound'} label={s.muted ? 'Riattiva la voce' : 'Silenzia'} tone={s.muted ? 'red' : undefined} onClick={() => S.set({ muted: !s.muted })} />
            <Btn n="plus" label="Segnala" tone="gold" onClick={onReport} />
          </div>
        </div>
        <button class="finder" onClick={search}><Icon n="search" /><span>Dove andiamo?</span></button>
      </div>
    </div>
  );
}

/** Riflesso sul parabrezza: nero pieno, poche cose, specchiate. */
export function Hud({ onExit }: { onExit: () => void }) {
  const [flip, setFlip] = useState(true);
  const v = S.view.value;
  if (!v) return null;
  const a = v.ahead.find((x) => x.along > v.along && x.cat !== 'tutor_end');
  const near = a && a.along - v.along < 1500 ? a : null;
  return (
    <div class="hud">
      <div class={flip ? 'flip' : ''}>
        <div class="line"><strong class={v.over ? 'hot' : ''}>{Math.round(v.kmh)}</strong>{v.limit !== null && <Limit v={v.limit} size={120} />}</div>
        {v.step && <div class="line gold"><Arrow s={v.step} size={104} /><b>{fmtDist(v.stepIn)}</b></div>}
        {v.tutor && <div class={`line sm ${v.tutor.over ? 'hot' : ''}`}>Tutor {Math.round(v.tutor.avg)} su {v.tutor.limit}</div>}
        {near && <div class="line sm warm"><CatIcon c={near.cat} size={44} />{fmtDist(near.along - v.along)}</div>}
      </div>
      <footer><button onClick={() => setFlip(!flip)}>{flip ? 'Raddrizza' : 'Specchia'}</button><button onClick={onExit}>Esci</button></footer>
    </div>
  );
}

export function Steps({ from = 0 }: { from?: number }) {
  const r = S.active.value;
  if (!r) return null;
  return <ol class="steps">{r.steps.filter((s) => s.along >= from).map((s: Step) => <li key={s.along + s.kind}><Arrow s={s} size={34} /><span class="grow">{instruction(s)}</span><span class="num">{fmtDist(s.along - from)}</span></li>)}</ol>;
}

let map: () => import('./map-shared.ts').MapHandle | null = () => null;
export const useMap = (f: typeof map) => (map = f);
