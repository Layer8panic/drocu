/** A piedi e verso l'auto: bussola, scheda del parcheggio, sosta a tempo. */
import { useEffect, useRef, useState } from 'preact/hooks';
import type { LL } from '../core/types.ts';
import { clock, fmtDist, fmtTime } from '../core/format.ts';
import { dist } from '../core/geo.ts';
import { aim, reminder, walkS } from '../core/parking.ts';
import { load, store } from '../data/net.ts';
import * as S from '../nav/state.ts';
import * as N from '../nav/session.ts';
import { Icon } from './icons.tsx';
import { Btn, Sheet, Switch } from './bits.tsx';

/** Freccia che punta davvero lì: usa la bussola da fermo, la direzione di marcia se la bussola non c'è. */
export function Pointer({ to, big, label }: { to: LL; big?: boolean; label?: string }) {
  const f = S.view.value?.fix ?? S.fix.value;
  // la freccia non deve fare il giro lungo passando da 359 a 0
  const spun = useRef(0);
  if (!f) return null;
  const d = dist(f, to), a = aim(f, to, S.compassDeg.value ?? (f.speed > 0.7 ? f.heading : null));
  if (a.deg !== null) spun.current += ((((a.deg - spun.current) % 360) + 540) % 360) - 180;
  const close = d <= Math.max(8, Math.min(20, f.acc));
  return (
    <div class={`pointer ${big ? 'big' : ''} ${close ? 'close' : ''}`} role="status">
      <svg viewBox="0 0 48 48" aria-hidden="true" class={a.deg === null ? 'dim' : ''} style={{ transform: `rotate(${spun.current}deg)` }}><path d="M24 4 39 42 24 33 9 42z" /></svg>
      <span><strong>{close ? 'Qui' : fmtDist(d)}</strong><small>{close ? `sei a pochi metri${label ? ` ${label}` : ''}` : a.words || (big ? 'fai due passi, così capisco dove guardi' : 'in linea d’aria')}</small></span>
    </div>
  );
}

function usePhoto() {
  const on = S.parked.value?.photo;
  const [url, setUrl] = useState('');
  useEffect(() => {
    let live = true, u = '';
    if (on) void load<Blob>('auto', 40 * 864e5).then((b) => b && live && setUrl((u = URL.createObjectURL(b))));
    else setUrl('');
    return () => ((live = false), u && URL.revokeObjectURL(u));
  }, [on]);
  return url;
}
/** La foto resta sul telefono, rimpicciolita. */
async function keepPhoto(file: File) {
  const im = await createImageBitmap(file), k = Math.min(1, 1280 / Math.max(im.width, im.height)), c = document.createElement('canvas');
  [c.width, c.height] = [Math.round(im.width * k), Math.round(im.height * k)];
  c.getContext('2d')!.drawImage(im, 0, 0, c.width, c.height);
  const b = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', 0.8));
  if (!b) throw new Error('foto');
  S.editParked({ photo: false });
  await store('auto', b);
  S.editParked({ photo: true });
}

const left = (until: number) => (until > Date.now() ? `scade tra ${fmtTime((until - Date.now()) / 1000)}` : `scaduta alle ${clock(until)}`);
/** Quanto manca, riletto ogni mezzo minuto. */
function useTick(ms = 30_000) {
  const [, set] = useState(0);
  useEffect(() => {
    const t = setInterval(() => set((n) => n + 1), ms);
    return () => clearInterval(t);
  }, []);
}

/** In casa: una riga sola, con quello che serve sapere. */
export function CarBanner({ open }: { open: () => void }) {
  useTick();
  const p = S.parked.value, f = S.fix.value, on = S.onward.value;
  if (!p) return null;
  const d = f && dist(f, p.at), late = p.until && Date.now() > (N.leaveBy() ?? Infinity);
  return (
    <>
      {on && <div class="banner"><Icon n="walk" /><button class="grow" onClick={() => void N.go(on, { foot: true })}><b>Continua a piedi</b><small>verso {on.title}{f ? `, circa ${fmtTime(walkS(dist(f, on.at), S.settings.value.pace))}` : ''}</small></button><Btn n="close" label="Lascia stare" onClick={() => (S.onward.value = null)} /></div>}
      {p.sure === false ? <div class="banner"><Icon n="car" /><span class="grow"><b>Hai lasciato qui l’auto?</b><small>{[p.label, `alle ${clock(p.t)}`].filter(Boolean).join(', ')}</small></span><button class="mini" onClick={() => S.editParked({ sure: true })}>Sì</button><button class="mini" onClick={() => S.setParked(null)}>No</button></div>
        : <div class={`banner ${late ? 'late' : ''}`}><Icon n="car" /><button class="grow" onClick={open}><b>La tua auto{d !== null && d >= 15 ? `, ${fmtDist(d)}` : ''}</b><small>{[p.until ? `sosta ${left(p.until)}` : p.label || `lasciata alle ${clock(p.t)}`, p.note].filter(Boolean).join(' · ')}</small></button><button class="mini go-car" onClick={N.toTheCar}><Icon n="walk" size={18} />Portami lì</button></div>}
    </>
  );
}

/** Foto e appunto, quando servono davvero: vicino all'auto. */
export function CarHint() {
  const p = S.parked.value, url = usePhoto();
  const [wide, setWide] = useState(false);
  if (!p || (!url && !p.note)) return null;
  return <><div class="carhint">{url && <button onClick={() => setWide(true)} aria-label="Ingrandisci la foto"><img src={url} alt="Foto di dove hai lasciato l’auto" /></button>}{p.note && <b>{p.note}</b>}</div>{wide && <div class="veil mid" onClick={() => setWide(false)}><img class="photo" src={url} alt="Foto di dove hai lasciato l’auto" /></div>}</>;
}

export function ParkSheet({ onClose }: { onClose: () => void }) {
  useTick();
  const p = S.parked.value, url = usePhoto(), file = useRef<HTMLInputElement>(null);
  const [sure, setSure] = useState(false);
  if (!p) return null;
  const f = S.fix.value, go = N.leaveBy();
  const end = (min: number | null) => S.editParked({ until: min === null ? undefined : Math.round(Date.now() / 6e4) * 6e4 + min * 6e4 });
  const typed = (v: string) => {
    const [h, m] = v.split(':').map(Number), d = new Date();
    if (Number.isNaN(h + m)) return;
    d.setHours(h, m, 0, 0);
    S.editParked({ until: d.getTime() + (d.getTime() < Date.now() ? 864e5 : 0) });
  };
  const hhmm = p.until ? new Date(p.until).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' }) : '';
  const calendar = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([reminder(p.until!, f ? walkS(dist(f, p.at), S.settings.peek().pace) / 60 + 10 : 15, p.label)], { type: 'text/calendar' }));
    a.download = 'sosta.ics';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  return (
    <Sheet full title="La tua auto" onClose={onClose}>
      <Pointer to={p.at} big />
      <p>{[p.label, `lasciata alle ${clock(p.t)}`, p.acc && p.acc > 15 && `punto preciso a circa ${Math.round(p.acc)} m`].filter(Boolean).join(', ')}.</p>
      <div class="btns"><button class="cta" onClick={() => (onClose(), N.toTheCar())}><span class="mid"><Icon n="walk" />Portami lì</span></button></div>
      <h3>Come ritrovarla</h3>
      <label class="field"><b>Piano, settore, numero del posto</b><input value={p.note ?? ''} maxLength={80} placeholder="Piano -2, fila C" onInput={(e) => S.editParked({ note: e.currentTarget.value })} /></label>
      {url && <img class="photo" src={url} alt="Foto di dove hai lasciato l’auto" />}
      <div class="links"><button onClick={() => file.current?.click()}><Icon n="camera" size={18} />{url ? 'Rifai la foto' : 'Scatta una foto'}</button>{url && <button onClick={() => S.editParked({ photo: false })}>Togli la foto</button>}</div>
      <input ref={file} type="file" accept="image/*" capture="environment" hidden onChange={(e) => {
        const x = e.currentTarget.files?.[0];
        e.currentTarget.value = '';
        if (x) void keepPhoto(x).catch(() => S.notify('Non riesco a leggere questa foto.'));
      }} />
      <h3>Sosta a tempo</h3>
      {p.until && <p class={Date.now() > (go ?? 0) ? 'bad' : ''}>{left(p.until)[0].toUpperCase() + left(p.until).slice(1)}{p.until > Date.now() && go ? (go > Date.now() ? `. Da dove sei, incamminati entro le ${clock(go)}` : '. È ora di tornare') : ''}.</p>}
      <div class="links">{[30, 60, 90, 120].map((m) => <button key={m} onClick={() => end(m)}>{m === 90 ? '1 ora e ½' : m >= 60 ? `${m / 60} or${m === 60 ? 'a' : 'e'}` : `${m} min`}</button>)}<label class="time">alle <input type="time" value={hhmm} aria-label="Ora di scadenza" onChange={(e) => typed(e.currentTarget.value)} /></label></div>
      {p.until && <><div class="links"><button onClick={calendar}><Icon n="clock" size={18} />Promemoria nel calendario</button><button onClick={() => end(null)}>Togli la scadenza</button></div><p class="mute">Drocu ti avvisa solo mentre è aperta. Il promemoria nel calendario suona anche a telefono bloccato.</p></>}
      <h3>Altro</h3>
      <div class="links"><button onClick={() => void N.share('La mia auto è qui', N.linkTo({ title: 'Auto', sub: '', at: p.at }))}><Icon n="share" size={18} />Invia la posizione</button><button onClick={() => (onClose(), void N.parkHere())}><Icon n="locate" size={18} />È dove sono adesso</button></div>
      {sure ? <div class="btns"><button class="wide" onClick={() => (S.setParked(null), onClose())}>Sì, dimentica l’auto</button><button class="wide" onClick={() => setSure(false)}>No</button></div> : <button class="wide" onClick={() => setSure(true)}>L’ho ripresa, togli il segno</button>}
      <p class="mute">Se il punto è sbagliato, chiudi e tieni premuto sulla mappa dove sta davvero: scegli “Auto qui”.</p>
    </Sheet>
  );
}

/** Arrivo a piedi all'auto: si chiude solo quando l'hai trovata davvero. */
export function CarFound({ hide }: { hide: () => void }) {
  const p = S.parked.value, url = usePhoto();
  if (!p) return null;
  return <div class="veil mid"><div class="card done"><Icon n="car" size={40} /><h2>L’auto è qui vicino</h2>{url && <img class="photo" src={url} alt="Foto di dove hai lasciato l’auto" />}{p.note && <p><b>{p.note}</b></p>}<button class="cta" onClick={() => (S.setParked(null), N.stop())}>Trovata</button><button class="wide" onClick={hide}>Non la vedo ancora</button></div></div>;
}

/** Opzioni di chi cammina. */
export function WalkOptions() {
  const s = S.settings.value;
  return <><div class="field"><b>Il tuo passo</b><div class="seg" role="radiogroup" aria-label="Il tuo passo">{([[4, 'Tranquillo'], [5, 'Normale'], [6, 'Svelto']] as const).map(([v, t]) => <button key={v} role="radio" aria-checked={s.pace === v} onClick={() => S.set({ pace: v })}>{t}</button>)}</div></div><Switch label="Evita le scale" hint="Utile con passeggino, valigie o ginocchia stanche" on={s.noStairs} set={(noStairs) => S.set({ noStairs })} /></>;
}
