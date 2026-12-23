import type { Cat } from '../core/types.ts';
import { CAT, clock, fmtDist } from '../core/format.ts';
import * as S from '../nav/state.ts';
import * as N from '../nav/session.ts';
import { Icon } from './icons.tsx';
import { CatBadge, Sheet, Switch } from './bits.tsx';
import { Steps } from './drive.tsx';
import { WalkOptions } from './park.tsx';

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
  const at = t?.to.at, foot = !!t?.foot;
  const eta = () => N.share(`Arrivo a ${t?.to.title ?? 'destinazione'} verso le ${clock(v?.eta ?? Date.now())}. Mancano ${fmtDist(v?.left ?? 0)}.`);
  return (
    <Sheet title="Viaggio" onClose={onClose}>
      <div class="grid two">
        {!foot && <button onClick={onPois}><Icon n={s.vehicle === 'ev' ? 'bolt' : 'fuel'} size={26} />Soste sulla strada</button>}
        <button onClick={() => void eta()}><Icon n="share" size={26} />Invia quando arrivo</button>
        {!foot && <button onClick={onHud}><Icon n="hud" size={26} />Proietta sul vetro</button>}
        <button onClick={onSettings}><Icon n="menu" size={26} />Menu</button>
        {S.engine.value === '3D' && <button onClick={() => (onClose(), (S.maps.value = 'rain'))}><Icon n="layers" size={26} />Mappe dal vivo</button>}
        <button onClick={() => S.set({ muted: !s.muted })}><Icon n={s.muted ? 'mute' : 'sound'} size={26} />{s.muted ? 'Riattiva la voce' : 'Silenzia la voce'}</button>
      </div>
      {foot ? <WalkOptions /> : <Switch label="Copilota nelle curve" hint="Te le dice prima: curva stretta a destra, scendi a 40" on={s.rally} set={(rally) => S.set({ rally })} />}
      <Switch label="Mappa in 3D" on={s.view3d} set={(view3d) => S.set({ view3d })} />
      <Switch label="Nord in alto" on={s.northUp} set={(northUp) => S.set({ northUp })} />
      <h3>Svolte</h3>
      <Steps from={v?.along ?? 0} />
      {at && <><h3>Continua con un’altra app</h3><div class="links"><a href={`https://maps.apple.com/?daddr=${at.lat},${at.lng}&dirflg=${foot ? 'w' : 'd'}`}>Apple Mappe</a><a href={`https://www.google.com/maps/dir/?api=1&destination=${at.lat},${at.lng}${foot ? '&travelmode=walking' : ''}`} target="_blank" rel="noreferrer">Google Maps</a>{!foot && <a href={`https://waze.com/ul?ll=${at.lat},${at.lng}&navigate=yes`} target="_blank" rel="noreferrer">Waze</a>}</div></>}
    </Sheet>
  );
}
