import type { RouteAlert, RouteStep, SourceId, TutorSession, VehicleProfile } from '../types/navigation';
import { CATEGORY_LABEL, SOURCES } from '../adapters/sources';
import { limitFor } from '../engine/alertEngine';
import { formatDistance } from '../engine/geoMath';
import { ALERT_TONE, AlertIcon, LaneArrow, ManeuverIcon } from './icons';
import { ChevronsDown, CloudRain, Coffee, Gauge, Moon, Sun } from 'lucide-react';
import type { Insight } from '../engine/insights';

export function SourceBadges({ sources, max = 4 }: { sources: SourceId[]; max?: number }) {
  const list = sources.filter((s) => s !== 'demo');
  return (
    <div className="flex flex-wrap items-center gap-1">
      {list.slice(0, max).map((s) => (
        <span key={s} className="chip gap-1 bg-white/[0.06] text-fg-muted" title={SOURCES[s].specialty}>
          <span className="h-1.5 w-1.5 rounded-full" style={{ background: SOURCES[s].color }} />
          {SOURCES[s].label}
        </span>
      ))}
      {list.length > max && <span className="chip bg-white/[0.06] text-fg-muted">+{list.length - max}</span>}
    </div>
  );
}

/** Cartello italiano: disco bianco, corona rossa, cifre nere. */
export function SpeedLimitSign({ limit, over, size = 72 }: { limit: number | null; over: boolean; size?: number }) {
  return (
    <div
      className={`flex shrink-0 items-center justify-center rounded-full bg-white font-bold text-black num ${over ? 'animate-pulseRed' : ''}`}
      style={{ width: size, height: size, border: `${Math.round(size * 0.12)}px solid #E8262B`, fontSize: limit && limit >= 100 ? size * 0.34 : size * 0.4 }}
      role="img"
      aria-label={limit ? `Limite ${limit} chilometri orari` : 'Limite non disponibile'}
    >
      {limit ?? '–'}
    </div>
  );
}

export function SpeedCluster({ speedKmh, limit, over }: { speedKmh: number; limit: number | null; over: boolean }) {
  return (
    <div className={`glass flex items-center gap-4 py-3 pl-5 pr-3 ${over ? '!border-bad/60' : ''}`}>
      <div className="text-center">
        <div className={`num text-[56px] font-semibold leading-none ${over ? 'text-bad' : 'text-fg'}`}>{Math.round(speedKmh)}</div>
        <div className="mt-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-fg-muted">km/h</div>
      </div>
      <SpeedLimitSign limit={limit} over={over} size={70} />
    </div>
  );
}

export function ManeuverCard({ step, distanceM }: { step: RouteStep; distanceM: number }) {
  return (
    <div className="glass animate-slideUp overflow-hidden !bg-ink-800/90">
      <div className="flex items-center gap-4 px-4 py-3">
        <div className="flex h-[60px] w-[60px] shrink-0 items-center justify-center rounded-2xl bg-accent text-white">
          <ManeuverIcon type={step.type} modifier={step.modifier} size={38} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="num text-[34px] font-semibold leading-none">{formatDistance(distanceM)}</div>
          <div className="mt-1 truncate text-[17px] font-medium text-fg-muted">{step.roadName || step.instruction}</div>
        </div>
      </div>
      {step.lanes && (
        <div className="flex justify-center gap-1.5 border-t border-white/[0.06] bg-black/30 px-4 py-2">
          {step.lanes.map((l, i) => (
            <span
              key={i}
              className={`flex h-9 w-9 items-center justify-center rounded-lg ${l.valid ? 'bg-white text-black' : 'bg-white/[0.06] text-fg-dim'}`}
            >
              <LaneArrow indication={l.indications[0] ?? 'straight'} />
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export function AlertBanner({ alert, distanceM, profile, more }: { alert: RouteAlert; distanceM: number; profile: VehicleProfile; more: number }) {
  const lim = limitFor(alert.speedLimitKmh, profile);
  const tone = ALERT_TONE[alert.category];
  const near = distanceM < 400;
  return (
    <div className="glass animate-slideUp flex items-center gap-3 p-3 pr-4" style={near ? { borderColor: `${tone}80` } : undefined}>
      <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl" style={{ background: `${tone}22`, color: tone }}>
        <AlertIcon category={alert.category} size={26} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <span className="truncate text-[16px] font-semibold">{CATEGORY_LABEL[alert.category]}</span>
          <span className="num text-[24px] font-semibold" style={{ color: near ? tone : undefined }}>
            {formatDistance(distanceM)}
          </span>
        </div>
        <div className="mt-0.5 flex items-center gap-2 text-[12px] text-fg-muted">
          {lim && <span className="font-semibold text-fg">Limite {lim}</span>}
          <span>affidabilità {alert.confidenceScore}%</span>
          {more > 0 && <span>+{more} dopo</span>}
        </div>
        <div className="mt-1.5">
          <SourceBadges sources={alert.sources} />
        </div>
      </div>
    </div>
  );
}

export function TutorCard({ tutor }: { tutor: TutorSession }) {
  const pct = Math.min(100, (tutor.traveledM / Math.max(1, tutor.endAlongM - tutor.startAlongM)) * 100);
  const tone = tutor.overLimit ? '#FF453A' : '#FF9F0A';
  return (
    <div className="glass animate-slideUp p-4" style={{ borderColor: `${tone}66` }}>
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-2 text-[13px] font-semibold uppercase tracking-[0.08em]" style={{ color: tone }}>
          <AlertIcon category="tutor_start" size={18} /> Tutor attivo
        </span>
        <span className="text-[13px] text-fg-muted">limite {tutor.limitKmh}</span>
      </div>
      <div className="mt-3 grid grid-cols-3 gap-2">
        <Metric value={tutor.averageKmh ? Math.round(tutor.averageKmh).toString() : '–'} label="media" color={tutor.overLimit ? tone : undefined} />
        <Metric value={tutor.requiredKmh === null ? '!' : Math.max(0, Math.min(999, Math.floor(tutor.requiredKmh))).toString()} label="max consentita" />
        <Metric value={formatDistance(tutor.remainingM)} label="alla fine" />
      </div>
      <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/[0.08]">
        <div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${pct}%`, background: tone }} />
      </div>
      {tutor.overLimit && <div className="mt-2 text-center text-[14px] font-semibold text-bad">Media sopra il limite: rallenta</div>}
    </div>
  );
}

function Metric({ value, label, color }: { value: string; label: string; color?: string }) {
  return (
    <div className="text-center">
      <div className="num text-[28px] font-semibold leading-none" style={{ color }}>
        {value}
      </div>
      <div className="mt-1 text-[11px] font-medium uppercase tracking-[0.06em] text-fg-muted">{label}</div>
    </div>
  );
}

const INSIGHT_ICON = { curve: Gauge, limit: ChevronsDown, sun: Sun, weather: CloudRain, break: Coffee, night: Moon } as const;
const SEVERITY_TONE = { 1: '#A3ACB9', 2: '#FF9F0A', 3: '#FF453A' } as const;

/** Copilota: curve, limite in arrivo, sole, meteo, pausa. */
export function InsightStrip({ insights }: { insights: Insight[] }) {
  if (!insights.length) return null;
  return (
    <div className="space-y-1.5">
      {insights.slice(0, 2).map((i) => {
        const Icon = INSIGHT_ICON[i.kind];
        const tone = SEVERITY_TONE[i.severity];
        return (
          <div key={i.id} className="glass animate-slideUp flex items-center gap-3 !rounded-2xl px-3 py-2.5" role="status">
            <Icon size={20} style={{ color: tone }} aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[14px] font-semibold">{i.title}</div>
              {i.detail && <div className="truncate text-[12px] text-fg-muted">{i.detail}</div>}
            </div>
            {i.distanceM !== undefined && <span className="num text-[15px] font-semibold" style={{ color: tone }}>{formatDistance(i.distanceM)}</span>}
          </div>
        );
      })}
    </div>
  );
}
