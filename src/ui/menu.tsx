import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Settings } from '../core/types.ts';
import { clock, fmtTime, it } from '../core/format.ts';
import { fuelMeta, loadCameras } from '../data/bundle.ts';
import { exportReports, importReports, reports, unhideAll } from '../data/reports.ts';
import { favs } from '../data/search.ts';
import { hereKey, tomtomKey } from '../data/traffic.ts';
import * as S from '../nav/state.ts';
import * as N from '../nav/session.ts';
import { ABOUT, isWho, NAMES } from '../nav/recorded.ts';
import { about, foreign, hush, say, unlock, voices } from '../nav/voice.ts';
import type { IconName } from './icons.tsx';
import { Icon } from './icons.tsx';
import { WalkOptions } from './park.tsx';
import { Btn, FUEL, Seg, Slide, Switch } from './bits.tsx';

export type Page = 'mezzo' | 'percorsi' | 'avvisi' | 'voce' | 'mappa' | 'dati' | 'viaggi';
const PAGES: [Page, string, IconName][] = [['voce', 'Voce', 'sound'], ['mappa', 'Mappa', 'layers'], ['mezzo', 'Mezzo', 'car'], ['percorsi', 'Percorsi', 'road'], ['avvisi', 'Avvisi', 'flag'], ['dati', 'Dati e chiavi', 'bolt'], ['viaggi', 'I tuoi viaggi', 'clock']];
const VEHICLE: Record<Settings['vehicle'], string> = { car: 'Auto', moto: 'Moto', truck: 'Camion', ev: 'Elettrica' };

/** Su cosa sta girando l'app, per dire le cose col loro nome. */
export function device(ua = navigator.userAgent): { name: string; kind: 'ios' | 'android' | 'pc' } {
  if (/iPhone/.test(ua)) return { name: 'iPhone', kind: 'ios' };
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return { name: 'iPad', kind: 'ios' };
  if (/Android/.test(ua)) return { name: /SamsungBrowser|SM-/.test(ua) ? 'Samsung' : /Pixel/.test(ua) ? 'Pixel' : /Xiaomi|Redmi|POCO|MiuiBrowser/i.test(ua) ? 'Xiaomi' : /Huawei|HONOR/i.test(ua) ? 'Huawei' : 'telefono Android', kind: 'android' };
  return { name: /Macintosh/.test(ua) ? 'Mac' : 'computer', kind: 'pc' };
}

function save(name: string, text: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const day = (d: string) => d.split('-').reverse().join('/');
const set = S.set;

export function Menu({ onClose, setFav, start = null }: { onClose: () => void; setFav: (k: 'home' | 'work') => void; start?: Page | null }) {
  const [page, setPage] = useState<Page | null>(start);
  const box = useRef<HTMLDivElement>(null), rail = useRef<HTMLDivElement>(null);
  const s = S.settings.value, me = device();
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    box.current?.focus();
    return () => before?.focus?.();
  }, []);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && (page ? setPage(null) : onClose());
    addEventListener('keydown', k);
    rail.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ inline: 'center', block: 'nearest' });
    return () => removeEventListener('keydown', k);
  }, [page]);
  const keys = [tomtomKey(s) || hereKey(s), s.keys.fly].filter(Boolean).length;
  const phone = isWho(s.voice) ? null : [...voices(), ...foreign()].find((v) => v.voiceURI === s.voice);
  const now: Record<Page, string> = {
    voce: s.muted ? 'silenziata' : isWho(s.voice) ? NAMES[s.voice] : phone?.name ?? 'del telefono', mappa: `${s.look === 'neon' ? 'Neon' : 'Classica'}, ${s.view3d ? '3D' : 'piatta'}`,
    mezzo: s.vehicle === 'ev' ? VEHICLE.ev : `${VEHICLE[s.vehicle]}, ${FUEL[s.fuel].toLowerCase()}`, percorsi: [s.avoid.tolls && 'senza pedaggi', s.avoid.highways && 'senza autostrade', s.avoid.ztl && 'fuori dalle ZTL'].filter(Boolean).join(', ') || 'liberi',
    avvisi: s.rally ? 'con copilota curve' : 'normali', dati: keys === 2 ? 'tutto attivo' : keys ? 'una chiave su due' : 'chiavi da inserire', viaggi: S.logbook.value.length ? `${S.logbook.value.length} salvati` : 'ancora nessuno',
  };
  const P = page && { voce: Voce, mappa: Mappa, mezzo: Mezzo, percorsi: Percorsi, avvisi: Avvisi, dati: Dati, viaggi: Viaggi }[page];
  return (
    <div class="menu" ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Menu">
      <header>{page && <Btn n="back" label="Torna al menu" onClick={() => setPage(null)} />}<h2>{page ? PAGES.find(([p]) => p === page)![1] : 'Drocu'}</h2><Btn n="close" label="Chiudi" onClick={onClose} /></header>
      {!P ? (
        <div class="scroll hub">
          {S.engine.value === '3D' && <button class="hero" onClick={() => (onClose(), (S.maps.value = 'rain'))}><Icon n="layers" size={34} /><span class="grow"><b>Mappe dal vivo</b><small>pioggia, asfalto, vento, nubi, allerte, aerei</small></span><Icon n="next" /></button>}
          <nav>{PAGES.map(([p, t, n], i) => <button key={p} style={{ '--i': i }} onClick={() => setPage(p)}><Icon n={n} size={24} /><b>{t}</b><small>{now[p]}</small></button>)}</nav>
          {!S.driving.value && <button class="wide" onClick={() => (onClose(), N.demo())}><Icon n="play" />Prova da fermo, da Firenze a Barberino</button>}
          <p class="mute fine">Drocu mostra postazioni note, non rileva radar. Vale sempre il cartello sulla strada. Mappa e strade © OpenStreetMap, OpenMapTiles, OpenFreeMap; rilievo Terrain Tiles. Percorsi Valhalla e OSRM (FOSSGIS). Ricerca Photon e Nominatim. Meteo Open-Meteo e MET Norway, radar RainViewer, satellite EUMETSAT, allerte Protezione Civile. Aerei FlyItalyADSB (flyitalyadsb.com, CC BY-SA 4.0) e adsbdb. Prezzi MIMIT, licenza IODL 2.0. Voci incise con Kokoro (Apache 2.0). Stai usando un {me.name}.</p>
        </div>
      ) : (
        <>
          <div class="rail" ref={rail} role="tablist" aria-label="Sezioni">{PAGES.map(([p, t, n]) => <button key={p} role="tab" aria-selected={p === page} aria-label={t} onClick={() => setPage(p)}><Icon n={n} size={22} /></button>)}</div>
          <div class="scroll page" key={page}><P setFav={setFav} /></div>
        </>
      )}
    </div>
  );
}
type Props = { setFav: (k: 'home' | 'work') => void };

/* ------------------------------ voce ------------------------------ */

const TRY = 'Tra 400 metri tieni la destra, direzione Bologna. Autovelox fisso tra 600 metri, limite 70';
const LANG = (() => {
  try {
    const d = new Intl.DisplayNames(['it'], { type: 'language' });
    return (l: string) => d.of(l.replace('_', '-')) ?? l;
  } catch {
    return (l: string) => l;
  }
})();

function Voce(_: Props) {
  const s = S.settings.value, me = device();
  const [vs, setVs] = useState(voices);
  const [far, setFar] = useState(false);
  useEffect(() => {
    const h = () => setVs(voices());
    // Safari riempie l'elenco con calma, e senza sempre avvisare
    const t = [300, 1200, 3000].map((ms) => setTimeout(h, ms));
    globalThis.speechSynthesis?.addEventListener?.('voiceschanged', h);
    return () => (t.forEach(clearTimeout), globalThis.speechSynthesis?.removeEventListener?.('voiceschanged', h));
  }, []);
  const choose = (id: string) => (set({ voice: id, muted: false }), unlock(), hush(), say(TRY, 9));
  const row = (id: string, name: string, sub: string) => <button key={id} type="button" role="radio" aria-checked={s.voice === id} onClick={() => choose(id)}><i class="wave"><u /><u /><u /><u /></i><span class="grow"><b>{name}</b><small>{sub}</small></span><Icon n={s.voice === id ? 'check' : 'play'} size={20} /></button>;
  const short = (v: SpeechSynthesisVoice) => v.name.replace(/\s*\((Ital|Italy).*$/i, '').replace(/^(Microsoft|Google) /, '').replace(/ Online.*$/, '');
  const mine = me.kind === 'pc' ? `Voci del ${me.name}` : `Voci del tuo ${me.name}`;
  return (
    <>
      <p>Tocca una voce per sentirla e sceglierla.</p>
      <h3>Voci di Drocu</h3>
      <div class="voices" role="radiogroup" aria-label="Voci di Drocu">{(Object.keys(NAMES) as (keyof typeof NAMES)[]).map((k) => row(k, NAMES[k], ABOUT[k]))}</div>
      <h3>{mine}</h3>
      {vs.length ? <div class="voices" role="radiogroup" aria-label={mine}>{vs.map((v) => row(v.voiceURI, short(v), about(v)))}</div> : <p class="mute">Questo browser non mette a disposizione altre voci italiane.</p>}
      <p class="mute">{me.kind === 'ios' ? 'Per averne altre: Impostazioni, Accessibilità, Contenuto letto ad alta voce, Voci, Italiano. Safari non lascia usare ai siti le voci di Siri né tutte quelle scaricate: qui vedi quelle permesse.' : me.kind === 'android' ? 'Per averne altre: Impostazioni, cerca “Sintesi vocale”, poi installa i dati della voce italiana.' : 'Sono quelle installate nel sistema.'}</p>
      {!isWho(s.voice) && <Slide label="Velocità" value={s.rate} min={0.8} max={1.4} step={0.05} show={(v) => `${it(v, 2)}×`} set={(rate) => set({ rate })} />}
      <Switch label="Mostra anche le voci straniere" hint="Leggono l’italiano con il loro accento" on={far} set={setFar} />
      {far && <div class="voices" role="radiogroup" aria-label="Voci straniere">{foreign().map((v) => row(v.voiceURI, short(v), LANG(v.lang)))}</div>}
      <Switch label="Silenzia la voce" hint="Restano i suoni e quello che vedi sullo schermo" on={s.muted} set={(muted) => set({ muted })} />
      <Switch label="Parla anche in silenzioso" hint="Mette in pausa la musica di altre app: spegnilo se la ascolti dal telefono" on={s.loud} set={(loud) => set({ loud })} />
    </>
  );
}

/* ------------------------------ mappa ------------------------------ */

function Mappa(_: Props) {
  const s = S.settings.value;
  return (
    <>
      <Seg label="Stile" value={s.look} options={[['neon', 'Neon'], ['classic', 'Classico']]} set={(look) => set({ look })} />
      {s.look === 'classic' && <Seg label="Colori" value={s.theme} options={[['auto', 'Segue il sole'], ['day', 'Giorno'], ['night', 'Notte']]} set={(theme) => set({ theme })} />}
      <Switch label="Mappa in 3D" hint="Con due dita la ruoti e la inclini" on={s.view3d} set={(view3d) => set({ view3d })} />
      {s.view3d && <Switch label="Montagne in rilievo" hint="Bello sui passi, ma scalda di più il telefono" on={s.relief} set={(relief) => set({ relief })} />}
      <Switch label="Nord in alto" hint="Spento, la mappa gira con te" on={s.northUp} set={(northUp) => set({ northUp })} />
      <Switch label="Aerei ed elicotteri vicini" hint={s.keys.fly ? 'Sulla mappa anche mentre guidi' : 'Serve la chiave gratuita, nella sezione Dati e chiavi'} on={s.planes} set={(planes) => set({ planes })} />
    </>
  );
}

/* --------------------------- mezzo e percorsi --------------------------- */

function Mezzo(_: Props) {
  const s = S.settings.value;
  return (
    <>
      <Seg label="Tipo" value={s.vehicle} options={Object.entries(VEHICLE) as [Settings['vehicle'], string][]} set={(vehicle) => set({ vehicle, consumption: vehicle === 'ev' ? 17 : vehicle === 'truck' ? 28 : vehicle === 'moto' ? 4.2 : 6.2 })} />
      {s.vehicle === 'ev' ? <><Slide label="Consumo" value={s.consumption} min={10} max={30} step={0.5} show={(v) => `${it(v, 1)} kWh/100 km`} set={(consumption) => set({ consumption })} /><Slide label="Batteria" value={s.battery} min={20} max={120} step={1} show={(v) => `${v} kWh`} set={(battery) => set({ battery })} /><Slide label="Carica adesso" value={s.charge} min={5} max={100} step={5} show={(v) => `${v}%`} set={(charge) => set({ charge })} /></>
        : <><Seg label="Carburante" value={s.fuel} options={Object.entries(FUEL) as [Settings['fuel'], string][]} set={(fuel) => set({ fuel })} /><Slide label="Consumo medio" value={s.consumption} min={3} max={40} step={0.1} show={(v) => `${it(v, 1)} ${s.fuel === 'metano' ? 'kg' : 'l'}/100 km`} set={(consumption) => set({ consumption })} /></>}
      <Switch label="Neopatentato" hint="100 in autostrada, 90 sulle extraurbane principali" on={s.newDriver} set={(newDriver) => set({ newDriver })} />
    </>
  );
}

function Percorsi({ setFav }: Props) {
  const s = S.settings.value, f = favs.get();
  const row = (k: keyof Settings['avoid'], label: string, hint?: string) => <Switch label={label} hint={hint} on={s.avoid[k]} set={(v) => set({ avoid: { ...s.avoid, [k]: v } })} />;
  return (
    <>
      {row('ztl', 'Gira attorno alle ZTL', 'Se la destinazione non è dentro')}
      {row('tolls', 'Evita i pedaggi')}
      {row('highways', 'Evita le autostrade')}
      {row('ferries', 'Evita i traghetti')}
      <h3>A piedi</h3>
      <WalkOptions />
      <h3>I tuoi indirizzi</h3>
      <div class="links"><button onClick={() => setFav('home')}>Casa: {f.home?.title ?? 'imposta'}</button><button onClick={() => setFav('work')}>Lavoro: {f.work?.title ?? 'imposta'}</button></div>
    </>
  );
}

function Avvisi(_: Props) {
  const s = S.settings.value;
  return (
    <>
      <Seg label="Quando avvisarti" value={s.lead} options={[[0.7, 'Più tardi'], [1, 'Normale'], [1.4, 'Con anticipo']]} set={(lead) => set({ lead: lead as Settings['lead'] })} />
      <Slide label="Tolleranza sul limite" value={s.tolerance} min={0} max={15} step={1} show={(v) => `${v} km/h`} set={(tolerance) => set({ tolerance })} />
      <Switch label="Suono sopra il limite" on={s.overspeedBeep} set={(overspeedBeep) => set({ overspeedBeep })} />
      <Switch label="Limiti con la pioggia" hint="110 in autostrada e 90 sulle extraurbane principali quando piove dove sei" on={s.rainLimits} set={(rainLimits) => set({ rainLimits })} />
      <Switch label="Copilota nelle curve" hint="Te le dice prima: curva stretta a destra, scendi a 40" on={s.rally} set={(rally) => set({ rally })} />
      <div class="links"><button onClick={() => (unhideAll(), S.notify('Gli avvisi nascosti sono tornati'))}>Mostra gli avvisi che avevi tolto</button></div>
    </>
  );
}

/* ------------------------------ dati ------------------------------ */

function Key({ k, label, children, href }: { k: keyof Settings['keys']; label: string; children: ComponentChildren; href: string }) {
  const s = S.settings.value;
  return (
    <div class={`key ${s.keys[k] ? 'on' : ''}`}>
      <b>{label}</b><p>{children} <a href={href} target="_blank" rel="noreferrer">Prendila qui</a></p>
      <input type="password" autocomplete="off" aria-label={`Chiave: ${label}`} placeholder="Incolla la chiave" value={s.keys[k]} onChange={(e) => set({ keys: { ...s.keys, [k]: e.currentTarget.value.trim() } })} />
    </div>
  );
}

function Dati(_: Props) {
  const s = S.settings.value;
  const [cams, setCams] = useState('sto caricando…');
  const [fuel, setFuel] = useState('sto caricando…');
  const [mine, setMine] = useState(() => reports().length);
  const file = useRef<HTMLInputElement>(null);
  const read = () => {
    void loadCameras().then((c) => setCams(`${c.n.toLocaleString('it-IT')} punti, aggiornati il ${day(c.at)}`), () => setCams('non ancora scaricati'));
    void fuelMeta().then((m) => setFuel(`prezzi del ${day(m.at)}`), () => setFuel('non ancora scaricati'));
  };
  useEffect(read, []);
  const live = tomtomKey(s) || hereKey(s);
  return (
    <>
      <p>Due servizi in tempo reale chiedono una chiave personale. Sono gratuite e restano solo su questo telefono.</p>
      <Key k="tomtom" label="Code e incidenti" href="https://developer.tomtom.com/">Da TomTom: ti registri, copi la chiave, la incolli.</Key>
      <Key k="fly" label="Aerei ed elicotteri" href="https://flyitalyadsb.com/en/dati/api/">Da FlyItalyADSB, i ricevitori italiani: arriva per email.</Key>
      <details><summary>Ho già una chiave HERE</summary><Key k="here" label="Solo incidenti, al posto di TomTom" href="https://platform.here.com/">Funziona se la casella di TomTom è vuota.</Key></details>
      <h3>A che punto sono</h3>
      <dl><dt>Mappa</dt><dd>{S.engine.value || 'in caricamento'}</dd><dt>Autovelox, Tutor, semafori</dt><dd>{cams}</dd><dt>Distributori</dt><dd>{fuel}</dd><dt>Incidenti, code, lavori</dt><dd>{live ? `a ogni chilometro${S.liveAt.value ? `, ultimo controllo alle ${clock(S.liveAt.value)}` : ''}` : 'spenti, manca la chiave'}</dd><dt>Aerei</dt><dd>{!s.keys.fly ? 'spenti, manca la chiave' : S.craftNote.value || `${S.craft.value.length} qui attorno`}</dd><dt>Le tue segnalazioni</dt><dd>{mine} attive</dd></dl>
      <div class="links"><button onClick={() => void N.refreshData(true).then(() => (read(), S.notify('Dati ricontrollati')))}>Aggiorna adesso</button><button onClick={() => save('drocu-segnalazioni.json', exportReports())}>Salva le segnalazioni</button><button onClick={() => file.current?.click()}>Carica un file</button></div>
      <input ref={file} type="file" accept=".json,application/json" hidden onChange={(e) => {
        const x = e.currentTarget.files?.[0];
        void x?.text().then((t) => {
          try {
            const n = importReports(t);
            setMine(reports().length);
            S.notify(n === 1 ? 'Aggiunta 1 segnalazione' : `Aggiunte ${n} segnalazioni`);
          } catch {
            S.notify('Questo file non contiene segnalazioni di Drocu.');
          }
        });
      }} />
    </>
  );
}

function Viaggi(_: Props) {
  const l = S.logbook.value, sum = l.reduce((a, x) => a + x.km, 0);
  if (!l.length) return <p class="mute">Quando finisci un viaggio lo trovi qui, con chilometri, tempo e media.</p>;
  return <><div class="stats"><span><strong>{Math.round(sum).toLocaleString('it-IT')}</strong><small>km in tutto</small></span><span><strong>{fmtTime(l.reduce((a, x) => a + x.min, 0) * 60)}</strong><small>alla guida</small></span></div><ul class="log">{l.slice(0, 40).map((x) => <li key={x.t}><span class="grow"><b>{x.to || 'Viaggio'}</b><small>{new Date(x.t).toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric', month: 'short' })}, {clock(x.t)}</small></span><span class="num">{it(x.km, 1)} km<small>{fmtTime(x.min * 60)}, media {Math.round(x.avg)}</small></span></li>)}</ul></>;
}
