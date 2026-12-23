import { useEffect, useRef, useState } from 'preact/hooks';
import type { Cat, Settings } from '../core/types.ts';
import { CAT, clock, fmtDist, fmtTime, it } from '../core/format.ts';
import { fuelMeta, loadCameras } from '../data/bundle.ts';
import { exportReports, importReports, reports, unhideAll } from '../data/reports.ts';
import { favs } from '../data/search.ts';
import * as S from '../nav/state.ts';
import * as N from '../nav/session.ts';
import { hereKey, tomtomKey } from '../data/traffic.ts';
import * as speaker from '../nav/speaker.ts';
import { say, unlock, voices } from '../nav/voice.ts';
import { Icon } from './icons.tsx';
import { CatBadge, FUEL, Seg, Sheet, Slide, Switch } from './bits.tsx';
import { Steps } from './drive.tsx';

const REPORTS: Cat[] = ['mobile_camera', 'fixed_camera', 'police_check', 'accident', 'hazard', 'roadwork', 'congestion'];
export function Report({ onClose }: { onClose: () => void }) {
  return (
    <Sheet title="Cosa c’è qui?" onClose={onClose}>
      <div class="grid">{REPORTS.map((c) => <button key={c} onClick={() => (N.addReport(c), onClose())}><CatBadge c={c} size={56} />{CAT[c].name}</button>)}</div>
      <p class="mute">Resta su questo telefono e scade da sola. Se guidi, falla fare a chi è con te.</p>
    </Sheet>
  );
}

export function TripMenu({ onClose, onHud, onPois, onSettings }: { onClose: () => void; onHud: () => void; onPois: () => void; onSettings: () => void }) {
  const v = S.view.value, t = S.trip.value, s = S.settings.value;
  const at = t?.to.at;
  const eta = () => N.share(`Arrivo a ${t?.to.title ?? 'destinazione'} verso le ${clock(v?.eta ?? Date.now())}. Mancano ${fmtDist(v?.left ?? 0)}.`);
  return (
    <Sheet title="Viaggio" onClose={onClose}>
      <div class="grid two">
        <button onClick={onPois}><Icon n={s.vehicle === 'ev' ? 'bolt' : 'fuel'} size={26} />Soste sulla strada</button>
        <button onClick={() => void eta()}><Icon n="share" size={26} />Invia quando arrivo</button>
        <button onClick={onHud}><Icon n="hud" size={26} />Proietta sul vetro</button>
        <button onClick={onSettings}><Icon n="gear" size={26} />Impostazioni</button>
      </div>
      <Switch label="Copilota nelle curve" hint="Te le dice prima: curva stretta a destra, scendi a 40" on={s.rally} set={(rally) => S.set({ rally })} />
      <Switch label="Mappa in 3D" on={s.view3d} set={(view3d) => S.set({ view3d })} />
      <Switch label="Nord in alto" on={s.northUp} set={(northUp) => S.set({ northUp })} />
      <h3>Svolte</h3>
      <Steps from={v?.along ?? 0} />
      {at && <><h3>Continua con un’altra app</h3><div class="links"><a href={`https://maps.apple.com/?daddr=${at.lat},${at.lng}&dirflg=d`}>Apple Mappe</a><a href={`https://www.google.com/maps/dir/?api=1&destination=${at.lat},${at.lng}`} target="_blank" rel="noreferrer">Google Maps</a><a href={`https://waze.com/ul?ll=${at.lat},${at.lng}&navigate=yes`} target="_blank" rel="noreferrer">Waze</a></div></>}
    </Sheet>
  );
}

function save(name: string, text: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const day = (d: string) => d.split('-').reverse().join('/');

function VoiceCard() {
  const st = speaker.state.value;
  if (st === 'ready') return null;
  if (st === 'load') return <p class="mute">Accendo la voce Riccardo…</p>;
  if (st === 'down') return <div class="field" role="status"><span class="split"><b>Scarico la voce</b><output>{Math.round(speaker.progress.value * 100)}%</output></span><progress value={speaker.progress.value} /></div>;
  return (
    <>
      <button class="wide" onClick={() => (unlock(), void speaker.download())}><Icon n="sound" />Scarica la voce Riccardo</button>
      <p class="mute">{st === 'error' ? 'Non sono riuscito a scaricarla o ad accenderla. Riprova con il Wi-Fi. ' : ''}Maschile, profonda e calma. Circa {speaker.MB} MB, una volta sola: poi funziona anche senza rete.</p>
    </>
  );
}

export function SettingsSheet({ onClose, setFav }: { onClose: () => void; setFav: (k: 'home' | 'work') => void }) {
  const s = S.settings.value, set = S.set;
  const [vs, setVs] = useState(voices);
  const [cams, setCams] = useState('sto caricando…');
  const [fuel, setFuel] = useState('sto caricando…');
  const [mine, setMine] = useState(() => reports().length);
  const file = useRef<HTMLInputElement>(null);
  const f = favs.get();
  useEffect(() => {
    void loadCameras().then((c) => setCams(`${c.n.toLocaleString('it-IT')} punti, aggiornati il ${day(c.at)}`), () => setCams('non ancora scaricati'));
    void fuelMeta().then((m) => setFuel(`prezzi del ${day(m.at)}`), () => setFuel('non ancora scaricati'));
    const h = () => setVs(voices());
    const t = setTimeout(h, 400);
    globalThis.speechSynthesis?.addEventListener?.('voiceschanged', h);
    return () => (clearTimeout(t), globalThis.speechSynthesis?.removeEventListener?.('voiceschanged', h));
  }, []);
  const avoid = (k: keyof Settings['avoid']) => (v: boolean) => set({ avoid: { ...s.avoid, [k]: v } });
  const ev = s.vehicle === 'ev';
  return (
    <Sheet full title="Impostazioni" onClose={onClose}>
      <h3>Il tuo mezzo</h3>
      <Seg label="Tipo" value={s.vehicle} options={[['car', 'Auto'], ['moto', 'Moto'], ['truck', 'Camion'], ['ev', 'Elettrica']]} set={(vehicle) => set({ vehicle, consumption: vehicle === 'ev' ? 17 : vehicle === 'truck' ? 28 : vehicle === 'moto' ? 4.2 : 6.2 })} />
      {ev ? <><Slide label="Consumo" value={s.consumption} min={10} max={30} step={0.5} show={(v) => `${it(v, 1)} kWh/100 km`} set={(consumption) => set({ consumption })} /><Slide label="Batteria" value={s.battery} min={20} max={120} step={1} show={(v) => `${v} kWh`} set={(battery) => set({ battery })} /><Slide label="Carica adesso" value={s.charge} min={5} max={100} step={5} show={(v) => `${v}%`} set={(charge) => set({ charge })} /></>
        : <><Seg label="Carburante" value={s.fuel} options={Object.entries(FUEL) as [Settings['fuel'], string][]} set={(x) => set({ fuel: x })} /><Slide label="Consumo medio" value={s.consumption} min={3} max={40} step={0.1} show={(v) => `${it(v, 1)} ${s.fuel === 'metano' ? 'kg' : 'l'}/100 km`} set={(consumption) => set({ consumption })} /></>}
      <Switch label="Neopatentato" hint="100 in autostrada, 90 sulle extraurbane principali" on={s.newDriver} set={(newDriver) => set({ newDriver })} />

      <h3>Percorsi</h3>
      <Switch label="Gira attorno alle ZTL" hint="Se la destinazione non è dentro" on={s.avoid.ztl} set={avoid('ztl')} />
      <Switch label="Evita i pedaggi" on={s.avoid.tolls} set={avoid('tolls')} />
      <Switch label="Evita le autostrade" on={s.avoid.highways} set={avoid('highways')} />
      <Switch label="Evita i traghetti" on={s.avoid.ferries} set={avoid('ferries')} />
      <div class="links"><button onClick={() => setFav('home')}>Casa: {f.home?.title ?? 'imposta'}</button><button onClick={() => setFav('work')}>Lavoro: {f.work?.title ?? 'imposta'}</button></div>

      <h3>Avvisi</h3>
      <Seg label="Quando avvisarti" value={s.lead} options={[[0.7, 'Più tardi'], [1, 'Normale'], [1.4, 'Con anticipo']]} set={(lead) => set({ lead: lead as Settings['lead'] })} />
      <Switch label="Suono sopra il limite" on={s.overspeedBeep} set={(overspeedBeep) => set({ overspeedBeep })} />
      <Slide label="Tolleranza" value={s.tolerance} min={0} max={15} step={1} show={(v) => `${v} km/h`} set={(tolerance) => set({ tolerance })} />
      <Switch label="Limiti con la pioggia" hint="110 in autostrada e 90 sulle extraurbane principali quando piove dove sei" on={s.rainLimits} set={(rainLimits) => set({ rainLimits })} />
      <Switch label="Copilota nelle curve" hint="Te le dice prima: curva stretta a destra, scendi a 40" on={s.rally} set={(rally) => set({ rally })} />

      <h3>Voce</h3>
      <VoiceCard />
      <Seg label="Modo di parlare" value={s.manner} options={[['cabin', 'Autista di bordo'], ['plain', 'Normale']]} set={(manner) => set({ manner })} />
      {(vs.length > 0 || speaker.state.value === 'ready') && <label class="field"><b>Quale voce</b><select value={s.voice} onChange={(e) => set({ voice: e.currentTarget.value })}><option value="">Scegli tu la migliore</option>{speaker.state.value === 'ready' && <option value="riccardo">Riccardo, profonda</option>}{vs.map((v) => <option key={v.voiceURI} value={v.voiceURI}>{v.name}</option>)}</select></label>}
      {speaker.state.value === 'ready' && (s.voice === '' || s.voice === 'riccardo') && <Slide label="Quanto profonda" value={Math.round(s.deep * 100)} min={0} max={100} step={10} show={(v) => `${v}%`} set={(v) => set({ deep: v / 100 })} />}
      <Slide label="Velocità" value={s.rate} min={0.8} max={1.4} step={0.05} show={(v) => `${it(v, 2)}×`} set={(rate) => set({ rate })} />
      <button class="wide" onClick={() => (unlock(), say('Tra 400 metri tieni la destra, direzione Bologna', 9))}><Icon n="sound" />Fammi sentire</button>
<p class="mute">Se non senti niente, controlla che l’iPhone non sia in silenzioso.</p>

      <h3>Mappa</h3>
      <Seg label="Stile" value={s.look} options={[['neon', 'Neon'], ['classic', 'Classico']]} set={(look) => set({ look })} />
      {s.look === 'classic' && <Seg label="Colori" value={s.theme} options={[['auto', 'Segue il sole'], ['day', 'Giorno'], ['night', 'Notte']]} set={(theme) => set({ theme })} />}
      <Switch label="Mappa in 3D" hint="Con due dita la ruoti e la inclini" on={s.view3d} set={(view3d) => set({ view3d })} />
      <Switch label="Nord in alto" hint="Spento, la mappa gira con te" on={s.northUp} set={(northUp) => set({ northUp })} />

      <h3>Traffico dal vivo</h3>
      <p>Code e incidenti in tempo reale richiedono una chiave personale di TomTom. È gratuita: registrati su developer.tomtom.com, copia la chiave e incollala qui. Resta solo su questo telefono.</p>
      <label class="field"><b>Chiave TomTom</b><input type="password" autocomplete="off" value={s.keys.tomtom} onChange={(e) => set({ keys: { ...s.keys, tomtom: e.currentTarget.value.trim() } })} /></label>
      <label class="field"><b>Chiave HERE (in alternativa, solo incidenti)</b><input type="password" autocomplete="off" value={s.keys.here} onChange={(e) => set({ keys: { ...s.keys, here: e.currentTarget.value.trim() } })} /></label>

      <h3>Dati sul telefono</h3>
      <dl><dt>Mappa</dt><dd>{S.engine.value || 'in caricamento'}</dd><dt>Autovelox, Tutor, semafori</dt><dd>{cams}</dd><dt>Distributori</dt><dd>{fuel}</dd><dt>Incidenti, code, lavori</dt><dd>{tomtomKey(S.settings.value) || hereKey(S.settings.value) ? 'attivi, ogni minuto' : 'spenti: manca la chiave gratuita qui sopra'}</dd><dt>Le tue segnalazioni</dt><dd>{mine} attive</dd></dl>
      <div class="links"><button onClick={() => save('drocu-segnalazioni.json', exportReports())}>Salva le segnalazioni</button><button onClick={() => file.current?.click()}>Carica un file</button><button onClick={() => (unhideAll(), S.notify('Gli avvisi nascosti sono tornati'))}>Mostra gli avvisi che avevi tolto</button></div>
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

      {S.logbook.value.length > 0 && <><h3>I tuoi viaggi</h3><ul class="log">{S.logbook.value.slice(0, 20).map((l) => <li key={l.t}><span class="grow"><b>{l.to || 'Viaggio'}</b><small>{new Date(l.t).toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric', month: 'short' })}, {clock(l.t)}</small></span><span class="num">{it(l.km, 1)} km<small>{fmtTime(l.min * 60)}, media {Math.round(l.avg)}</small></span></li>)}</ul></>}

      {!S.driving.value && <><h3>Prova da fermo</h3><p>Un viaggio simulato da Firenze a Barberino sull’A1, con avvisi di esempio. Funziona anche senza rete.</p><button class="wide" onClick={() => (onClose(), N.demo())}><Icon n="play" />Apri la prova</button></>}
      <p class="mute fine">Drocu mostra postazioni note, non rileva radar. Vale sempre il cartello sulla strada. Mappa e strade © OpenStreetMap, OpenMapTiles, OpenFreeMap. Percorsi Valhalla e OSRM (FOSSGIS). Ricerca Photon e Nominatim. Meteo Open-Meteo. Prezzi MIMIT, licenza IODL 2.0.</p>
    </Sheet>
  );
}
