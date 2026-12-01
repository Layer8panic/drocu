import type { NavView } from '../hooks/useNavigationSession';
import type { VehicleProfile } from '../types/navigation';
import { CATEGORY_LABEL } from '../adapters/sources';
import { formatDistance } from '../engine/geoMath';
import { maneuverArrow } from '../adapters/instructions';

/**
 * HUD da parabrezza: nero puro, solo l'essenziale, ribaltato orizzontalmente
 * così il riflesso sul vetro si legge dritto. Un tap ovunque per uscire.
 */
export default function HudView({ view, onExit, mirrored, onToggleMirror }: { view: NavView; profile: VehicleProfile; onExit: () => void; mirrored: boolean; onToggleMirror: () => void }) {
  const next = view.upcoming.find((a) => a.distanceAlongM >= view.alongM);
  const over = view.overspeed;
  return (
    <div className="fixed inset-0 z-50 select-none bg-black text-white" onDoubleClick={onExit}>
      <div className="flex h-full w-full flex-col items-center justify-center gap-6 p-6" style={{ transform: mirrored ? 'scaleX(-1)' : undefined }}>
        <div className="flex items-center gap-10">
          <div className={`font-display text-[9rem] font-extrabold leading-none tabular-nums ${over ? 'text-red-500' : 'text-emerald-400'}`}>
            {Math.round(view.speedKmh)}
          </div>
          {view.limitKmh !== null && (
            <div
              className={`flex h-36 w-36 items-center justify-center rounded-full font-display text-6xl font-extrabold ${over ? 'animate-pulseRed bg-red-600' : ''}`}
              style={{ border: '14px solid #ef4444' }}
            >
              {view.limitKmh}
            </div>
          )}
        </div>
        {view.nextStep && (
          <div className="flex items-center gap-4 font-display text-6xl font-extrabold text-sky-300">
            <span>{maneuverArrow(view.nextStep.type, view.nextStep.modifier)}</span>
            <span className="tabular-nums">{formatDistance(view.distToStepM)}</span>
          </div>
        )}
        {view.tutor && (
          <div className={`font-display text-5xl font-extrabold ${view.tutor.overLimit ? 'text-red-500' : 'text-yellow-300'}`}>
            TUTOR media {Math.round(view.tutor.averageKmh)} / {view.tutor.limitKmh}
          </div>
        )}
        {next && (
          <div className="font-display text-5xl font-extrabold text-yellow-300">
            {CATEGORY_LABEL[next.category]} {formatDistance(next.distanceAlongM - view.alongM)}
          </div>
        )}
      </div>
      <div className="absolute bottom-3 left-3 right-3 flex justify-between opacity-40">
        <button className="btn bg-white/10 text-white" onClick={onToggleMirror}>{mirrored ? 'Specchio ON' : 'Specchio OFF'}</button>
        <button className="btn bg-white/10 text-white" onClick={onExit}>Esci HUD</button>
      </div>
    </div>
  );
}
