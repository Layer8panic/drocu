import type { ReactNode } from 'react';
import { Bike, Car, ChevronUp, Flag, Gamepad2, Glasses, Pause, Play, Plus, Settings, Share2, SkipBack, Truck, Volume2, VolumeX, X, Zap } from 'lucide-react';
import type { AlertCategory, SimState, VehicleProfile } from '../types/navigation';
import { CATEGORY_LABEL } from '../adapters/sources';
import { formatDistance, formatDuration } from '../engine/geoMath';
import { ALERT_TONE, AlertIcon } from './icons';

/** Foglio dal basso, stile iOS. */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/60" onClick={onClose}>
      <div
        className="glass animate-slideUp w-full max-w-lg rounded-b-none p-4"
        style={{ paddingBottom: 'calc(var(--safe-bottom) + 16px)' }}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label={title}
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/20" />
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-[20px] font-semibold">{title}</h2>
          <button className="icon-btn !h-10 !w-10" onClick={onClose} aria-label="Chiudi">
            <X size={20} aria-hidden="true" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

const PROFILES: { id: VehicleProfile; label: string; Icon: typeof Car }[] = [
  { id: 'car', label: 'Auto', Icon: Car },
  { id: 'moto', label: 'Moto', Icon: Bike },
  { id: 'truck', label: 'Camion', Icon: Truck },
  { id: 'ev', label: 'Elettrico', Icon: Zap },
];

export function ProfileSelector({ value, onChange }: { value: VehicleProfile; onChange: (p: VehicleProfile) => void }) {
  return (
    <div className="grid grid-cols-4 gap-1 rounded-2xl bg-white/[0.05] p-1" role="radiogroup" aria-label="Profilo veicolo">
      {PROFILES.map(({ id, label, Icon }) => (
        <button
          key={id}
          role="radio"
          aria-checked={value === id}
          onClick={() => onChange(id)}
          className={`flex min-h-[52px] flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-semibold transition ${
            value === id ? 'bg-white text-black' : 'text-fg-muted hover:text-fg'
          }`}
        >
          <Icon size={20} aria-hidden="true" />
          {label}
        </button>
      ))}
    </div>
  );
}

interface NavBarProps {
  remainingM: number;
  remainingS: number;
  etaMs: number;
  muted: boolean;
  onMute: () => void;
  onReport: () => void;
  onMore: () => void;
  onStop: () => void;
}

export function NavBottomBar(p: NavBarProps) {
  const eta = new Date(p.etaMs).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
  return (
    <div className="glass flex items-center gap-2 p-2 pl-3">
      <button className="icon-btn !bg-bad/90 !text-white" onClick={p.onStop} aria-label="Termina navigazione">
        <X size={22} aria-hidden="true" />
      </button>
      <button className="flex min-w-0 flex-1 flex-col items-center" onClick={p.onMore} aria-label="Altre opzioni">
        <span className="num text-[26px] font-semibold leading-none">{eta}</span>
        <span className="num mt-1 text-[13px] text-fg-muted">
          {formatDuration(p.remainingS)} · {formatDistance(p.remainingM)}
        </span>
      </button>
      <button className={`icon-btn ${p.muted ? '!bg-bad/90 !text-white' : ''}`} onClick={p.onMute} aria-label={p.muted ? 'Riattiva audio' : 'Silenzia'} aria-pressed={p.muted}>
        {p.muted ? <VolumeX size={22} aria-hidden="true" /> : <Volume2 size={22} aria-hidden="true" />}
      </button>
      <button className="icon-btn !bg-accent !text-white" onClick={p.onReport} aria-label="Segnala">
        <Plus size={26} aria-hidden="true" />
      </button>
      <button className="icon-btn" onClick={p.onMore} aria-label="Altre opzioni">
        <ChevronUp size={22} aria-hidden="true" />
      </button>
    </div>
  );
}

interface MoreProps {
  profile: VehicleProfile;
  onProfile: (p: VehicleProfile) => void;
  onHud: () => void;
  onSettings: () => void;
  isSim: boolean;
  simOpen: boolean;
  onToggleSim: () => void;
  onClose: () => void;
  rallyMode: boolean;
  onRally: (v: boolean) => void;
  onShare: () => void;
}

export function MoreSheet(p: MoreProps) {
  return (
    <Sheet title="Opzioni di guida" onClose={p.onClose}>
      <div className="label mb-2">Veicolo</div>
      <ProfileSelector value={p.profile} onChange={p.onProfile} />
      <button
        className={`mt-4 flex w-full items-center gap-3 rounded-2xl p-3 text-left ${p.rallyMode ? 'bg-warn/15 ring-1 ring-warn' : 'bg-white/[0.05]'}`}
        onClick={() => p.onRally(!p.rallyMode)}
        role="switch"
        aria-checked={p.rallyMode}
      >
        <Flag size={22} className={p.rallyMode ? 'text-warn' : 'text-fg-muted'} aria-hidden="true" />
        <span className="flex-1">
          <span className="block text-[15px] font-semibold">Copilota rally {p.rallyMode ? 'attivo' : 'spento'}</span>
          <span className="block text-xs text-fg-muted">Legge le curve nei tratti tortuosi: «destra 3 lunga»</span>
        </span>
      </button>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <button className="btn-ghost col-span-2 justify-start" onClick={p.onShare}>
          <Share2 size={20} aria-hidden="true" /> Condividi orario di arrivo
        </button>
        <button className="btn-ghost justify-start" onClick={p.onHud}>
          <Glasses size={20} aria-hidden="true" /> HUD parabrezza
        </button>
        <button className="btn-ghost justify-start" onClick={p.onSettings}>
          <Settings size={20} aria-hidden="true" /> Impostazioni
        </button>
        {p.isSim && (
          <button className="btn-ghost col-span-2 justify-start" onClick={p.onToggleSim}>
            <Gamepad2 size={20} aria-hidden="true" /> {p.simOpen ? 'Nascondi simulatore' : 'Mostra simulatore'}
          </button>
        )}
      </div>
    </Sheet>
  );
}

const REPORT_CATEGORIES: AlertCategory[] = ['mobile_camera', 'police_check', 'accident', 'hazard', 'roadwork', 'congestion'];

export function QuickReport({ onPick, onClose, canReport }: { onPick: (c: AlertCategory) => void; onClose: () => void; canReport: boolean }) {
  return (
    <Sheet title="Segnala qui" onClose={onClose}>
      {!canReport && <p className="mb-3 text-[14px] text-bad">Serve una posizione (GPS o simulatore) per segnalare.</p>}
      <div className="grid grid-cols-3 gap-2">
        {REPORT_CATEGORIES.map((c) => (
          <button
            key={c}
            disabled={!canReport}
            onClick={() => onPick(c)}
            className="flex min-h-[96px] flex-col items-center justify-center gap-2 rounded-2xl bg-white/[0.05] text-[12px] font-semibold transition active:scale-95 disabled:opacity-40"
          >
            <span className="flex h-11 w-11 items-center justify-center rounded-full" style={{ background: `${ALERT_TONE[c]}22`, color: ALERT_TONE[c] }}>
              <AlertIcon category={c} size={24} />
            </span>
            {CATEGORY_LABEL[c]}
          </button>
        ))}
      </div>
      <p className="mt-3 text-[12px] text-fg-muted">Resta sul tuo telefono e scade da sola. Se guidi, falla fare al passeggero.</p>
    </Sheet>
  );
}

interface SimProps {
  sim: SimState;
  onChange: (p: Partial<SimState>) => void;
  onTestAlert: () => void;
  onRestart: () => void;
}

export function SimulatorControls({ sim, onChange, onTestAlert, onRestart }: SimProps) {
  return (
    <div className="glass space-y-3 p-3">
      <div className="flex items-center gap-2">
        <button className="icon-btn !bg-white !text-black" onClick={() => onChange({ playing: !sim.playing })} aria-label={sim.playing ? 'Pausa' : 'Play'}>
          {sim.playing ? <Pause size={22} aria-hidden="true" /> : <Play size={22} aria-hidden="true" />}
        </button>
        <button className="icon-btn" onClick={onRestart} aria-label="Ricomincia">
          <SkipBack size={20} aria-hidden="true" />
        </button>
        <div className="ml-auto flex rounded-full bg-white/[0.06] p-1">
          {([1, 2, 5] as const).map((x) => (
            <button
              key={x}
              className={`num h-10 w-11 rounded-full text-[14px] font-semibold ${sim.playback === x ? 'bg-white text-black' : 'text-fg-muted'}`}
              onClick={() => onChange({ playback: x })}
              aria-pressed={sim.playback === x}
            >
              {x}×
            </button>
          ))}
        </div>
        <button className="btn-ghost !min-h-[44px] !px-3 text-[13px]" onClick={onTestAlert}>
          Test avviso
        </button>
      </div>
      <div className="flex items-center gap-3">
        <label className="flex shrink-0 items-center gap-2 text-[13px] text-fg-muted">
          <input type="checkbox" className="h-5 w-5 accent-accent" checked={sim.followLimit} onChange={(e) => onChange({ followLimit: e.target.checked })} />
          Segui limiti
        </label>
        {sim.followLimit ? (
          <label className="flex flex-1 items-center gap-2 text-[13px]">
            <input type="range" min={-30} max={40} step={1} value={sim.overLimitKmh} className="flex-1 accent-accent" onChange={(e) => onChange({ overLimitKmh: Number(e.target.value) })} aria-label="Scostamento dal limite" />
            <span className="num w-12 text-right">{sim.overLimitKmh > 0 ? '+' : ''}{sim.overLimitKmh}</span>
          </label>
        ) : (
          <label className="flex flex-1 items-center gap-2 text-[13px]">
            <input type="range" min={0} max={200} step={5} value={sim.targetSpeedKmh} className="flex-1 accent-accent" onChange={(e) => onChange({ targetSpeedKmh: Number(e.target.value) })} aria-label="Velocità veicolo" />
            <span className="num w-12 text-right">{sim.targetSpeedKmh}</span>
          </label>
        )}
      </div>
    </div>
  );
}
