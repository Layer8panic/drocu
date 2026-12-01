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

/** Tachimetro ad anello: l'arco si riempie verso il limite e diventa arancio/rosso quando ti avvicini o lo superi. */
export function SpeedCluster({ speedKmh, limit, over, rain }: { speedKmh: number; limit: number | null; over: boolean; rain?: boolean }) {
  const ratio = limit ? Math.min(1.2, speedKmh / limit) : Math.min(1, speedKmh / 130);
  const R = 46;
  const C = 2 * Math.PI * R * 0.75; // arco di 270°
  const color = over ? '#FF453A' : ratio > 0.92 ? '#FF9F0A' : '#3E8BFF';
  return (
    <div className={`glass flex items-center gap-3 py-2 pl-2 pr-3 transition-colors duration-300 ${over ? '!border-bad/70 !bg-[#2a0d0d]/85' : ''}`}>
      <div className="relative h-[112px] w-[112px]">
        <svg viewBox="0 0 112 112" className="absolute inset-0 -rotate-[225deg]" aria-hidden="true">
          <circle cx="56" cy="56" r={R} fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="7" strokeDasharray={`${C} 999`} strokeLinecap="round" />
          <circle
            cx="56"
            cy="56"
            r={R}
            fill="none"
            stroke={color}
            strokeWidth="7"
            strokeLinecap="round"
            strokeDasharray={`${Math.min(1, ratio / 1.2) * C} 999`}
            style={{ transition: 'stroke-dasharray 400ms ease-out, stroke 300ms', filter: `drop-shadow(0 0 6px ${color})` }}
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <div className={`num text-[44px] font-semibold leading-none transition-colors ${over ? 'text-bad' : 'text-fg'}`}>{Math.round(speedKmh)}</div>
          <div className="mt-0.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-fg-muted">km/h</div>
        </div>
      </div>
      <div className="flex flex-col items-center gap-1">
        <SpeedLimitSign limit={limit} over={over} size={64} />
        {rain && <span className="chip bg-[#64D2FF]/20 text-[#64D2FF]">pioggia</span>}
      </div>
    </div>
  );
}

/** Nota del copilota rally: freccia piegata in base al grado della curva. */
export function PaceNoteChip({ dir, grade, short, distanceM }: { dir: 'left' | 'right'; grade: number; short: string; distanceM: number }) {
  const bend = (7 - grade) * 11; // 1 = piega forte
  const sx = dir === 'right' ? 1 : -1;
  const tone = grade <= 2 ? '#FF453A' : grade <= 4 ? '#FF9F0A' : '#30D158';
  return (
    <div className="glass animate-slideUp flex items-center gap-3 !rounded-2xl px-3 py-2" role="status" aria-label={`Curva ${dir === 'right' ? 'destra' : 'sinistra'} ${grade}`}>
      <svg width="40" height="40" viewBox="0 0 40 40" aria-hidden="true">
        <path d={`M20 36 L20 22 Q20 ${14 - bend / 8} ${20 + sx * bend * 0.25} 8`} fill="none" stroke={tone} strokeWidth="4" strokeLinecap="round" />
      </svg>
      <span className="num text-[26px] font-bold" style={{ color: tone }}>{short}</span>
      <span className="label ml-auto">copilota</span>
      <span className="num text-[16px] font-semibold">{formatDistance(distanceM)}</span>
    </div>
  );
}

export function ManeuverCard({ step, distanceM }: { step: RouteStep; distanceM: number }) {
  const near = distanceM < 150;
  const progress = Math.max(0, Math.min(1, 1 - distanceM / 800));
  return (
    <div className={`glass animate-slideUp relative overflow-hidden !bg-ink-800/90 transition-shadow ${near ? 'shadow-[0_0_0_2px_#3E8BFF,0_10px_40px_rgba(62,139,255,0.35)]' : ''}`}>
      <div className="absolute inset-x-0 bottom-0 h-[3px] bg-white/[0.06]">
        <div className="h-full bg-accent transition-[width] duration-300" style={{ width: `${progress * 100}%` }} />
      </div>
      <div className="flex items-center gap-4 px-4 py-3">
        <div className={`flex h-[60px] w-[60px] shrink-0 items-center justify-center rounded-2xl bg-accent text-white ${near ? 'animate-pulse' : ''}`}>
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

export function AlertBanner({ alert, distanceM, profile, more, onDismiss }: { alert: RouteAlert; distanceM: number; profile: VehicleProfile; more: number; onDismiss?: () => void }) {
  const lim = limitFor(alert.speedLimitKmh, profile);
  const tone = ALERT_TONE[alert.category];
  const near = distanceM < 400;
  const progress = Math.max(0, Math.min(1, 1 - distanceM / 1000));
  return (
    <div className="glass animate-slideUp relative flex items-center gap-3 overflow-hidden p-3 pr-4" style={near ? { borderColor: `${tone}80`, boxShadow: `0 0 24px ${tone}33` } : undefined}>
      <div className="pointer-events-none absolute inset-y-0 left-0 transition-[width] duration-300" style={{ width: `${progress * 100}%`, background: `linear-gradient(90deg, ${tone}00, ${tone}1f)` }} />
      <div className="relative flex h-12 w-12 shrink-0 items-center justify-center rounded-xl" style={{ background: `${tone}22`, color: tone }}>
        <AlertIcon category={alert.category} size={26} />
      </div>
      <div className="relative min-w-0 flex-1">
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
        <div className="mt-1.5 flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <SourceBadges sources={alert.sources} />
          </div>
          {onDismiss && (
            <button className="chip shrink-0 bg-white/[0.08] !px-2.5 !py-1 text-fg-muted active:bg-bad active:text-white" onClick={onDismiss} aria-label={`Non c'è più: ${CATEGORY_LABEL[alert.category]}`}>
              Non c’è
            </button>
          )}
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

/** "È ancora lì?" dopo aver superato una tua segnalazione. */
export function AskReportCard({ label, onYes, onNo }: { label: string; onYes: () => void; onNo: () => void }) {
  return (
    <div className="glass animate-slideUp flex items-center gap-2 p-2 pl-4">
      <span className="min-w-0 flex-1 text-[14px] font-semibold">{label}: c’è ancora?</span>
      <button className="btn-ghost !min-h-[44px] !px-3" onClick={onYes}>Sì</button>
      <button className="btn-danger !min-h-[44px] !px-3" onClick={onNo}>Non c’è più</button>
    </div>
  );
}
