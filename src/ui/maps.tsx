import { useEffect, useState } from 'preact/hooks';
import { clock, fmtDist } from '../core/format.ts';
import { dist } from '../core/geo.ts';
import { LEGEND } from '../data/field.ts';
import type { Craft, Flight } from '../data/sky.ts';
import { flight, KIND, owner, service } from '../data/sky.ts';
import { favs, recents } from '../data/search.ts';
import { nameOf, overhead } from '../nav/skywatch.ts';
import * as S from '../nav/state.ts';
import type { IconName } from './icons.tsx';
import { Icon } from './icons.tsx';
import { Btn, Sheet } from './bits.tsx';
import type { MapHandle } from './map-shared.ts';

const LAYERS: [S.Layer, string, IconName][] = [['rain', 'Pioggia', 'rain'], ['road', 'Asfalto', 'road'], ['temp', 'Temperatura', 'temp'], ['wind', 'Vento', 'wind'], ['clouds', 'Nubi', 'cloud'], ['warn', 'Allerte', 'flag'], ['traffic', 'Traffico', 'car'], ['sky', 'Aerei', 'plane']];
const SIDE: Partial<Record<S.Layer, { title: string; marks: [string, string][] }>> = {
  rain: { title: 'Pioggia', marks: LEGEND.rain.marks }, temp: { title: '°C', marks: LEGEND.temp.marks }, wind: { title: 'Raffiche km/h', marks: LEGEND.wind.marks }, road: { title: 'Asfalto', marks: LEGEND.road.marks },
  warn: { title: 'Allerta', marks: [['Gialla', '#ffd84a'], ['Arancione', '#ff9b3d'], ['Rossa', '#ff3b3b']] }, traffic: { title: 'Traffico', marks: [['Fermo', '#c0162c'], ['Lento', '#ff9b3d'], ['Scorre', '#2dffa8']] },
};
const FROM: Partial<Record<S.Layer, string>> = { clouds: 'Satellite EUMETSAT, ultima immagine', traffic: 'TomTom, adesso', sky: 'FlyItalyADSB, ogni 15 secondi' };

export function Maps({ map, onMenu }: { map: () => MapHandle | null; onMenu: () => void }) {
  const l = S.maps.value!, frames = S.frames.value, i = S.frame.value, f = frames[i];
  const [play, setPlay] = useState(false);
  const [places, setPlaces] = useState(false);
  useEffect(() => {
    if (!play || frames.length < 2) return;
    // il radar scorre veloce, le ore di previsione si lasciano leggere
    const t = setTimeout(() => (S.frame.value = (i + 1) % frames.length), i === frames.length - 1 ? 1300 : f?.radar ? 380 : 700);
    return () => clearTimeout(t);
  }, [play, i, frames]);
  useEffect(() => setPlay(false), [l]);
  const side = SIDE[l], live = frames.findLastIndex((x) => x.radar);
  const when = !f ? (S.mapsNote.value ? '' : FROM[l] ?? '') : l === 'warn' ? (i ? 'Domani' : 'Oggi') : f.radar ? (i === live ? `Radar delle ${clock(f.t)}, l’ultimo` : `Radar delle ${clock(f.t)}`) : i === 0 ? 'Adesso' : `Previsione, ${new Date(f.t).getDate() === new Date().getDate() ? 'oggi' : 'domani'} alle ${clock(f.t)}`;
  return (
    <div class="live">
      <div class="live-top"><Btn n="close" label="Chiudi le mappe" onClick={() => (S.maps.value = null)} />
        {side && <div class="scale" aria-label={`Legenda: ${side.title}`}><b>{side.title}</b>{[...side.marks].reverse().map(([t, c]) => <span key={t}><i style={{ background: c }} />{t}</span>)}</div>}
      </div>
      <div class="corner">
        <Btn n="locate" label="Vai dove sono" onClick={() => S.fix.value ? map()?.fly(S.fix.value, 8.5) : S.notify('Non ho ancora la tua posizione.')} />
        <Btn n="list" label="I tuoi luoghi" onClick={() => setPlaces(true)} />
      </div>
      {S.plane.value ? <PlaneCard /> : (
        <div class="deckbar" data-inset="bottom">
          {(S.mapsNote.value || (l === 'sky' && S.craftNote.value)) && <p class="live-note">{S.mapsNote.value || S.craftNote.value}</p>}
          {l === 'sky' && !S.settings.value.keys.fly ? <SkyKey onMenu={onMenu} /> : <>
            {l === 'sky' && <p class="live-note">{S.craft.value.length ? `${S.craft.value.length} in volo qui attorno. Toccane uno per sapere chi è.` : 'Nessun velivolo segnalato in questa zona.'}</p>}
            {when && <div class="when"><b>{when}</b>{frames.length > 1 && i !== Math.max(0, live) && <button class="mini" onClick={() => (setPlay(false), (S.frame.value = Math.max(0, live)))}>Adesso</button>}</div>}
            {frames.length > 1 && <div class="timeline"><Btn n={play ? 'pause' : 'play'} label={play ? 'Ferma' : 'Fai scorrere il tempo'} onClick={() => setPlay(!play)} />
              <div class="track"><input type="range" min={0} max={frames.length - 1} step={1} value={i} aria-label="Ora" aria-valuetext={when} onInput={(e) => (setPlay(false), (S.frame.value = Number(e.currentTarget.value)))} />
                <div class="ticks">{frames.map((x, k) => <i key={x.t} class={x.radar ? 'past' : ''}>{k % Math.ceil(frames.length / 5) === 0 && <em>{l === 'warn' ? (k ? 'domani' : 'oggi') : clock(x.t)}</em>}</i>)}</div></div></div>}
          </>}
          <div class="chips layers" role="radiogroup" aria-label="Che mappa vuoi vedere">{LAYERS.map(([k, t, n]) => <button key={k} role="radio" aria-checked={k === l} onClick={() => (S.maps.value = k)}><Icon n={n} size={18} />{t}</button>)}</div>
        </div>
      )}
      {places && <Places onClose={() => setPlaces(false)} go={(p) => (setPlaces(false), map()?.fly(p, 9))} />}
    </div>
  );
}

function SkyKey({ onMenu }: { onMenu: () => void }) {
  return <div class="need"><b>Per vedere gli aerei serve una chiave gratuita</b><p>La dà FlyItalyADSB, la rete italiana di ricevitori: su flyitalyadsb.com chiedi la chiave API, arriva per email in un minuto. Poi la incolli nel menu, alla voce Dati.</p><div class="btns"><a class="wide" href="https://flyitalyadsb.com/en/dati/api/" target="_blank" rel="noreferrer">Prendi la chiave</a><button class="cta" onClick={onMenu}>Inseriscila</button></div></div>;
}

function Places({ onClose, go }: { onClose: () => void; go: (p: { lat: number; lng: number }) => void }) {
  const f = favs.get(), t = S.trip.value;
  const list = [t && { ...t.to, title: `Arrivo: ${t.to.title}` }, f.home && { ...f.home, title: `Casa: ${f.home.title}` }, f.work && { ...f.work, title: `Lavoro: ${f.work.title}` }, ...recents.all()].filter((x) => !!x);
  return <Sheet title="I tuoi luoghi" onClose={onClose}>{list.length ? <ul class="places">{list.map((p) => <li key={p.title + p.at.lat}><button onClick={() => go(p.at)}><Icon n="pin" /><span class="grow"><b>{p.title}</b><small>{p.sub}</small></span></button></li>)}</ul> : <p class="mute">Qui trovi casa, lavoro e le ultime destinazioni, per guardare che tempo fa lì.</p>}</Sheet>;
}

/* ------------------------------ aerei ------------------------------ */

const WIND = ['nord', 'nord-est', 'est', 'sud-est', 'sud', 'sud-ovest', 'ovest', 'nord-ovest'];
const toward = (d: number) => WIND[Math.round(d / 45) % 8];

export function PlaneCard() {
  const c = S.craft.value.find((x) => x.id === S.plane.value);
  const [more, setMore] = useState<{ id: string; f: Flight | null; who: string } | null>(null);
  useEffect(() => {
    if (!c) return;
    let on = true;
    void Promise.all([flight(c.call), owner(c.id)]).then(([f, who]) => on && setMore({ id: c.id, f, who }));
    return () => void (on = false);
  }, [c?.id, c?.call]);
  if (!c) return <div class="pincard" data-inset="bottom"><div class="split"><span><b>Uscito dal raggio</b><small>I ricevitori non lo sentono più.</small></span><Btn n="close" label="Chiudi" onClick={() => (S.plane.value = null)} /></div></div>;
  const m = more?.id === c.id ? more : null, at = S.fix.value, who = service(c);
  const trend = Math.abs(c.climb) < 1 ? 'in quota' : c.climb > 0 ? 'sale' : 'scende';
  return (
    <div class="pincard craft-card" data-inset="bottom">
      <div class="split"><span><small>{KIND[c.kind]}{who && ` · ${who}`}</small><b>{m?.f?.airline || who || m?.who || c.model || c.call || 'Non si identifica'}</b></span><Btn n="close" label="Chiudi" onClick={() => (S.plane.value = null)} /></div>
      {c.alert && <p class="bad">{c.alert}</p>}
      {m?.f && <p class="leg"><b>{m.f.from}</b><Icon n="next" size={16} /><b>{m.f.to}</b></p>}
      <div class="stats">
        <span><strong>{c.alt === null ? 'a terra' : `${(Math.round(c.alt / 10) * 10).toLocaleString('it-IT')} m`}</strong><small>quota{c.alt !== null && `, ${trend}`}</small></span>
        <span><strong>{Math.round(c.kmh)}</strong><small>km/h verso {toward(c.heading)}</small></span>
        {at && <span><strong>{fmtDist(dist(at, c.at))}</strong><small>da te</small></span>}
      </div>
      <dl>{c.model && <><dt>Modello</dt><dd>{c.model}</dd></>}{c.reg && <><dt>Marche</dt><dd>{c.reg}</dd></>}{c.call && <><dt>Nominativo radio</dt><dd>{c.call}</dd></>}{m?.who && <><dt>Proprietario</dt><dd>{m.who}</dd></>}</dl>
    </div>
  );
}

/** In guida: solo chi passa basso e vicino. */
export function Overhead() {
  const s = S.settings.value, at = S.view.value?.fix ?? S.fix.value;
  const c: Craft | null = s.planes && s.keys.fly ? overhead(S.craft.value, at) : null;
  if (!c || !at) return null;
  return <button class="overhead" onClick={() => !S.driving.peek() && (S.plane.value = c.id)}><Icon n="plane" size={18} /><b>{nameOf(c)}</b><span>{fmtDist(c.far)}, {Math.round(c.alt! / 50) * 50} m</span></button>;
}
