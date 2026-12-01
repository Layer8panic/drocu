import type { RouteAlert, RouteStep, SourceId, TutorSession, VehicleProfile } from '../types/navigation';
import { CATEGORY_COLOR, CATEGORY_GLYPH, CATEGORY_LABEL, SOURCES } from '../adapters/sources';
import { limitFor } from '../engine/alertEngine';
import { formatDistance } from '../engine/geoMath';
import { maneuverArrow } from '../adapters/instructions';

export function SourceBadges({ sources, max = 5 }: { sources: SourceId[]; max?: number }) {
  const list = sources.filter((s) => s !== 'demo');
  return (
    <div className="flex flex-wrap gap-1">
      {list.slice(0, max).map((s) => (
        <span key={s} className="chip text-black" style={{ background: SOURCES[s].color }} title={SOURCES[s].specialty}>
          {SOURCES[s].label}
        </span>
      ))}
      {list.length > max && <span className="chip bg-slate-500 text-white">+{list.length - max}</span>}
    </div>
  );
}

export function SpeedLimitSign({ limit, over, size = 96 }: { limit: number | null; over: boolean; size?: number }) {
  return (
    <div
      className={`flex shrink-0 items-center justify-center rounded-full bg-white font-display font-extrabold text-black ${over ? 'animate-pulseRed !bg-red-600 !text-white' : ''}`}
      style={{ width: size, height: size, border: `${Math.round(size * 0.11)}px solid #dc2626`, fontSize: size * 0.42 }}
      aria-label={limit ? `Limite ${limit} chilometri orari` : 'Limite sconosciuto'}
    >
      {limit ?? '–'}
    </div>
  );
}

export function Speedometer({ speedKmh, limit, over }: { speedKmh: number; limit: number | null; over: boolean }) {
  return (
    <div className="panel flex items-center gap-3 p-3">
      <div className="text-center">
        <div className={`font-display text-6xl font-extrabold leading-none tabular-nums ${over ? 'text-red-600 dark:text-red-500' : ''}`}>
          {Math.round(speedKmh)}
        </div>
        <div className="label">km/h</div>
      </div>
      <SpeedLimitSign limit={limit} over={over} size={84} />
    </div>
  );
}

export function TutorBox({ tutor }: { tutor: TutorSession }) {
  const pct = Math.min(100, (tutor.traveledM / Math.max(1, tutor.endAlongM - tutor.startAlongM)) * 100);
  return (
    <div className={`panel p-3 ${tutor.overLimit ? '!bg-red-600 !text-white' : ''}`}>
      <div className="flex items-center justify-between">
        <span className="font-display text-lg font-extrabold uppercase">Tutor attivo</span>
        <span className="font-display text-lg font-bold">limite {tutor.limitKmh}</span>
      </div>
      <div className="mt-1 grid grid-cols-3 gap-2 text-center">
        <div>
          <div className="font-display text-4xl font-extrabold tabular-nums">{tutor.averageKmh ? Math.round(tutor.averageKmh) : '–'}</div>
          <div className="text-xs font-bold uppercase opacity-70">media</div>
        </div>
        <div>
          <div className="font-display text-4xl font-extrabold tabular-nums">{formatDistance(tutor.remainingM)}</div>
          <div className="text-xs font-bold uppercase opacity-70">alla fine</div>
        </div>
        <div>
          <div className="font-display text-4xl font-extrabold tabular-nums">
            {tutor.requiredKmh === null ? '!' : Math.max(0, Math.min(999, Math.floor(tutor.requiredKmh)))}
          </div>
          <div className="text-xs font-bold uppercase opacity-70">max consentita</div>
        </div>
      </div>
      <div className="mt-2 h-2 overflow-hidden rounded bg-black/20">
        <div className="h-full bg-yellow-400" style={{ width: `${pct}%` }} />
      </div>
      {tutor.overLimit && (
        <div className="mt-1 text-center font-display text-lg font-extrabold uppercase">
          Rallenta: media sopra il limite
        </div>
      )}
    </div>
  );
}

const LANE_ARROW: Record<string, string> = {
  left: '⬅', 'slight left': '↖', 'sharp left': '↙', right: '➡', 'slight right': '↗', 'sharp right': '↘', straight: '⬆', uturn: '↩', none: '⬆',
};

export function TurnBanner({ step, distanceM }: { step: RouteStep; distanceM: number }) {
  return (
    <div className="panel flex items-center gap-3 !bg-emerald-700 p-3 !text-white dark:!bg-emerald-800">
      <div className="font-display text-5xl leading-none">{maneuverArrow(step.type, step.modifier)}</div>
      <div className="min-w-0 flex-1">
        <div className="font-display text-4xl font-extrabold leading-none tabular-nums">{formatDistance(distanceM)}</div>
        <div className="truncate text-lg font-semibold">{step.instruction}</div>
        {step.lanes && (
          <div className="mt-1 flex gap-1">
            {step.lanes.map((l, i) => (
              <span
                key={i}
                className={`flex h-8 w-8 items-center justify-center rounded-md text-lg font-bold ${l.valid ? 'bg-white text-emerald-800' : 'bg-white/25 text-white/60'}`}
              >
                {LANE_ARROW[l.indications[0]] ?? '⬆'}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function AlertCard({ alert, distanceM, profile, more }: { alert: RouteAlert; distanceM: number; profile: VehicleProfile; more: number }) {
  const lim = limitFor(alert.speedLimitKmh, profile);
  return (
    <div className="panel flex items-center gap-3 p-3">
      <div
        className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl font-display text-2xl font-extrabold text-white"
        style={{ background: CATEGORY_COLOR[alert.category] }}
      >
        {CATEGORY_GLYPH[alert.category]}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <span className="truncate font-display text-xl font-extrabold uppercase">{CATEGORY_LABEL[alert.category]}</span>
          <span className="font-display text-3xl font-extrabold tabular-nums">{formatDistance(distanceM)}</span>
        </div>
        <div className="mb-1 flex items-center gap-2 text-sm font-semibold opacity-80">
          {lim && <span>Limite {lim}</span>}
          <span>· affidabilità {alert.confidenceScore}%</span>
          {more > 0 && <span>· +{more} dopo</span>}
        </div>
        <SourceBadges sources={alert.sources} />
      </div>
    </div>
  );
}
