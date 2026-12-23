import type { Weather } from '../core/guide.ts';
import { WX } from '../core/guide.ts';
import { SURFACE } from '../core/road.ts';
import { clock } from '../core/format.ts';
import * as S from '../nav/state.ts';
import type { IconName } from './icons.tsx';
import { Icon } from './icons.tsx';

const ICON = (w: Weather): IconName => (w.kind === 'snow' || w.kind === 'ice' ? 'flake' : w.kind === 'wind' ? 'wind' : w.kind === 'thunder' ? 'bolt' : w.kind === 'fog' ? 'cloud' : w.kind || w.rain > 0.2 ? 'rain' : (w.cross ?? 0) >= 45 ? 'wind' : w.cloudy ? 'cloud' : 'sun');
/** Il viaggio in orizzontale: in ogni punto l'ora del passaggio, il cielo e com'è l'asfalto. */
export function Strip() {
  const w = S.weather.value, late = S.departIn.value, later = S.later.value;
  if (!w.length) return null;
  const step = Math.max(1, Math.ceil(w.length / 7)), show = w.filter((_, i) => i % step === 0 || i === w.length - 1);
  const at = (h: number) => clock(Date.now() + h * 36e5);
  return (
    <div class="strip">
      <div class="chips" role="radiogroup" aria-label="Quando parti">{[...new Set([0, ...(later ? [later] : []), 1, 2, 3, 6, 9, 12])].map((h) => <button key={h} role="radio" aria-checked={late === h} class={h === later ? 'tip-h' : ''} onClick={() => (S.departIn.value = h)}>{h ? `${h === later ? 'Meglio ' : ''}alle ${at(h)}` : 'Parti ora'}</button>)}</div>
      <ol>{show.map((x) => {
        const f = x.surface && SURFACE[x.surface];
        return <li key={x.along} class={`s-${x.surface ?? 'none'}`} aria-label={`Alle ${clock(x.at)}, km ${Math.round(x.along / 1000)}: ${x.kind ? WX[x.kind] : 'niente di particolare'}, ${Math.round(x.temp)} gradi, ${f ? f.say : 'asfalto non stimabile'}${(x.cross ?? 0) >= 45 ? ', vento di traverso' : ''}`}><small>{clock(x.at)}</small><Icon n={ICON(x)} size={20} /><b>{Math.round(x.temp) || 0}°</b><i /><em>{f ? f.name : '?'}</em></li>;
      })}</ol>
    </div>
  );
}
