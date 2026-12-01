import type { AlertCategory, SimState, VehicleProfile } from '../types/navigation';
import { CATEGORY_COLOR, CATEGORY_GLYPH, CATEGORY_LABEL } from '../adapters/sources';
import { formatDistance, formatDuration } from '../engine/geoMath';

const PROFILES: { id: VehicleProfile; label: string; icon: string }[] = [
  { id: 'car', label: 'Auto', icon: '🚗' },
  { id: 'moto', label: 'Moto', icon: '🏍️' },
  { id: 'truck', label: 'Camion', icon: '🚚' },
  { id: 'ev', label: 'Elettrico', icon: '⚡' },
];

export function ProfileSelector({ value, onChange }: { value: VehicleProfile; onChange: (p: VehicleProfile) => void }) {
  return (
    <div className="flex gap-1" role="radiogroup" aria-label="Profilo veicolo">
      {PROFILES.map((p) => (
        <button
          key={p.id}
          role="radio"
          aria-checked={value === p.id}
          onClick={() => onChange(p.id)}
          className={`flex min-h-[52px] min-w-[52px] flex-col items-center justify-center rounded-xl px-1 text-xs font-bold ${
            value === p.id ? 'bg-yellow-400 text-black' : 'bg-slate-200 text-slate-800 dark:bg-white/10 dark:text-white'
          }`}
          title={p.label}
        >
          <span className="text-xl leading-none">{p.icon}</span>
          <span className="hidden sm:block">{p.label}</span>
        </button>
      ))}
    </div>
  );
}

interface BottomBarProps {
  remainingM: number;
  remainingS: number;
  etaMs: number;
  profile: VehicleProfile;
  onProfile: (p: VehicleProfile) => void;
  muted: boolean;
  onMute: () => void;
  onReport: () => void;
  onStop: () => void;
  onSettings: () => void;
  onHud: () => void;
  simOpen: boolean;
  onToggleSim: () => void;
  isSim: boolean;
}

export function BottomBar(p: BottomBarProps) {
  const eta = new Date(p.etaMs).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
  return (
    <div className="panel flex flex-wrap items-center gap-2 p-2">
      <div className="mr-auto flex items-baseline gap-3 px-2">
        <span className="font-display text-3xl font-extrabold tabular-nums">{eta}</span>
        <span className="font-display text-xl font-bold tabular-nums opacity-80">{formatDuration(p.remainingS)}</span>
        <span className="font-display text-xl font-bold tabular-nums opacity-80">{formatDistance(p.remainingM)}</span>
      </div>
      <ProfileSelector value={p.profile} onChange={p.onProfile} />
      {p.isSim && (
        <button className={p.simOpen ? 'btn-primary' : 'btn-ghost'} onClick={p.onToggleSim} aria-label="Controlli simulatore">
          🎮
        </button>
      )}
      <button className="btn-ghost" onClick={p.onHud} aria-label="Modalità HUD">HUD</button>
      <button className="btn-ghost" onClick={p.onSettings} aria-label="Impostazioni">⚙</button>
      <button className="btn-danger" onClick={p.onStop} aria-label="Termina navigazione">✕</button>
      <button className="btn-primary !min-w-[64px] text-3xl" onClick={p.onReport} aria-label="Segnala">+</button>
      <button
        className={`btn !min-w-[64px] text-2xl ${p.muted ? 'bg-red-600 text-white' : 'bg-slate-900 text-white dark:bg-white dark:text-black'}`}
        onClick={p.onMute}
        aria-label={p.muted ? 'Riattiva audio' : 'Silenzia'}
      >
        {p.muted ? '🔇' : '🔊'}
      </button>
    </div>
  );
}

const REPORT_CATEGORIES: AlertCategory[] = ['mobile_camera', 'police_check', 'accident', 'hazard', 'roadwork', 'congestion'];

export function QuickReport({ onPick, onClose, canReport }: { onPick: (c: AlertCategory) => void; onClose: () => void; canReport: boolean }) {
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/50 p-3 sm:items-center" onClick={onClose}>
      <div className="panel w-full max-w-md p-4" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-center justify-between">
          <span className="font-display text-2xl font-extrabold uppercase">Segnala qui</span>
          <button className="btn-ghost" onClick={onClose} aria-label="Chiudi">✕</button>
        </div>
        {!canReport && <p className="mb-2 text-sm text-red-600">Serve una posizione (GPS o simulatore) per segnalare.</p>}
        <div className="grid grid-cols-2 gap-3">
          {REPORT_CATEGORIES.map((c) => (
            <button
              key={c}
              disabled={!canReport}
              onClick={() => onPick(c)}
              className="flex min-h-[88px] flex-col items-center justify-center gap-1 rounded-2xl font-display text-lg font-extrabold uppercase text-white active:scale-95 disabled:opacity-40"
              style={{ background: CATEGORY_COLOR[c] }}
            >
              <span className="text-3xl">{CATEGORY_GLYPH[c]}</span>
              {CATEGORY_LABEL[c]}
            </button>
          ))}
        </div>
        <p className="mt-3 text-xs opacity-70">
          Le segnalazioni restano sul tuo dispositivo e scadono da sole (2 h mobili e pattuglie, 1 h pericoli e incidenti). Se guidi, falle fare al passeggero.
        </p>
      </div>
    </div>
  );
}

interface SimProps {
  sim: SimState;
  onChange: (p: Partial<SimState>) => void;
  onTestAlert: () => void;
  onRestart: () => void;
  speedKmh: number;
}

export function SimulatorControls({ sim, onChange, onTestAlert, onRestart, speedKmh }: SimProps) {
  return (
    <div className="panel space-y-3 p-3">
      <div className="flex items-center gap-2">
        <span className="font-display text-lg font-extrabold uppercase">Simulatore</span>
        <span className="chip bg-purple-500 text-white">{Math.round(speedKmh)} km/h</span>
        <div className="ml-auto flex gap-1">
          {([1, 2, 5] as const).map((x) => (
            <button key={x} className={sim.playback === x ? 'btn-primary !min-h-[44px] !px-3' : 'btn-ghost !min-h-[44px] !px-3'} onClick={() => onChange({ playback: x })}>
              {x}×
            </button>
          ))}
        </div>
      </div>
      <div className="flex gap-2">
        <button className="btn-primary flex-1" onClick={() => onChange({ playing: !sim.playing })}>
          {sim.playing ? '⏸ Pausa' : '▶ Play'}
        </button>
        <button className="btn-ghost" onClick={onRestart} aria-label="Ricomincia">⏮</button>
        <button className="btn-ghost" onClick={onTestAlert}>📸 Test avviso</button>
      </div>
      <label className="flex items-center gap-2 text-sm font-semibold">
        <input type="checkbox" className="h-5 w-5" checked={sim.followLimit} onChange={(e) => onChange({ followLimit: e.target.checked })} />
        Segui i limiti
      </label>
      {sim.followLimit ? (
        <label className="block text-sm font-semibold">
          Scostamento dal limite: {sim.overLimitKmh > 0 ? '+' : ''}
          {sim.overLimitKmh} km/h
          <input type="range" min={-30} max={40} step={1} value={sim.overLimitKmh} className="w-full accent-yellow-400" onChange={(e) => onChange({ overLimitKmh: Number(e.target.value) })} />
        </label>
      ) : (
        <label className="block text-sm font-semibold">
          Velocità veicolo: {sim.targetSpeedKmh} km/h
          <input type="range" min={0} max={200} step={5} value={sim.targetSpeedKmh} className="w-full accent-yellow-400" onChange={(e) => onChange({ targetSpeedKmh: Number(e.target.value) })} />
        </label>
      )}
    </div>
  );
}
