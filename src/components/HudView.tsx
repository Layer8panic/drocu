import type { NavView } from '../hooks/useNavigationSession';
import { CATEGORY_LABEL } from '../adapters/sources';
import { formatDistance } from '../engine/geoMath';
import { ALERT_TONE, AlertIcon, ManeuverIcon } from './icons';

/**
 * HUD da parabrezza: nero puro, solo l'essenziale, ribaltato orizzontalmente
 * così il riflesso sul vetro si legge dritto.
 */
export default function HudView({ view, onExit, mirrored, onToggleMirror }: { view: NavView; onExit: () => void; mirrored: boolean; onToggleMirror: () => void }) {
  const next = view.upcoming.find((a) => a.distanceAlongM >= view.alongM && a.category !== 'tutor_end');
  const over = view.overspeed;
  return (
    <div className="fixed inset-0 z-50 select-none bg-black text-white">
      <div className="flex h-full w-full flex-col items-center justify-center gap-8 p-6" style={{ transform: mirrored ? 'scaleX(-1)' : undefined }}>
        <div className="flex items-center gap-10">
          <div className={`num text-[150px] font-semibold leading-none ${over ? 'text-bad' : 'text-white'}`}>{Math.round(view.speedKmh)}</div>
          {view.limitKmh !== null && (
            <div className="num flex h-36 w-36 items-center justify-center rounded-full text-6xl font-bold" style={{ border: '16px solid #E8262B', color: over ? '#FF453A' : '#fff' }}>
              {view.limitKmh}
            </div>
          )}
        </div>
        {view.nextStep && (
          <div className="flex items-center gap-5 text-accent">
            <ManeuverIcon type={view.nextStep.type} modifier={view.nextStep.modifier} size={80} />
            <span className="num text-7xl font-semibold">{formatDistance(view.distToStepM)}</span>
          </div>
        )}
        {view.tutor && (
          <div className="num text-5xl font-semibold" style={{ color: view.tutor.overLimit ? '#FF453A' : '#FF9F0A' }}>
            Tutor {Math.round(view.tutor.averageKmh)} / {view.tutor.limitKmh}
          </div>
        )}
        {next && (
          <div className="flex items-center gap-4 text-5xl font-semibold" style={{ color: ALERT_TONE[next.category] }}>
            <AlertIcon category={next.category} size={56} />
            <span>
              {CATEGORY_LABEL[next.category]} <span className="num">{formatDistance(next.distanceAlongM - view.alongM)}</span>
            </span>
          </div>
        )}
      </div>
      <div className="absolute inset-x-3 flex justify-between opacity-50" style={{ bottom: 'calc(var(--safe-bottom) + 12px)' }}>
        <button className="btn bg-white/10 text-white" onClick={onToggleMirror} aria-pressed={mirrored}>
          Specchio {mirrored ? 'sì' : 'no'}
        </button>
        <button className="btn bg-white/10 text-white" onClick={onExit}>
          Esci
        </button>
      </div>
    </div>
  );
}
