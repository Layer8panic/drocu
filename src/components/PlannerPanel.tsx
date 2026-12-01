import { useState } from 'react';
import type { AppSettings, LatLng, NavRoute } from '../types/navigation';
import type { GeocodeResult } from '../adapters/types';
import { nominatimAdapter } from '../adapters';
import { formatDistance, formatDuration } from '../engine/geoMath';
import { SourceBadges } from './Dashboard';
import { CATEGORY_GLYPH } from '../adapters/sources';
import type { NavigationSession } from '../hooks/useNavigationSession';

function SearchField({
  label, placeholder, settings, onPick, value,
}: { label: string; placeholder: string; settings: AppSettings; onPick: (r: GeocodeResult | null) => void; value: string }) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<GeocodeResult[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const search = async () => {
    if (q.trim().length < 3) return;
    setBusy(true);
    setErr('');
    try {
      const r = await nominatimAdapter.geocode!(q.trim(), { settings });
      setResults(r);
      if (!r.length) setErr('Nessun risultato');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Ricerca non disponibile');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="label mb-1">{label}</div>
      {value ? (
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1 truncate rounded-xl bg-slate-100 px-3 py-3 font-semibold dark:bg-white/10">{value}</div>
          <button className="btn-ghost" onClick={() => onPick(null)} aria-label="Cambia">✎</button>
        </div>
      ) : (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void search();
          }}
        >
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={placeholder}
            className="min-h-[52px] min-w-0 flex-1 rounded-xl border-2 border-slate-300 bg-white px-3 text-lg text-black outline-none focus:border-yellow-400 dark:border-white/20 dark:bg-black dark:text-white"
            enterKeyHint="search"
          />
          <button className="btn-primary" disabled={busy}>{busy ? '…' : 'Cerca'}</button>
        </form>
      )}
      {err && <div className="mt-1 text-sm text-red-600">{err}</div>}
      {!value && results.length > 0 && (
        <ul className="mt-2 max-h-48 overflow-auto rounded-xl ring-1 ring-black/10 dark:ring-white/10">
          {results.map((r, i) => (
            <li key={i}>
              <button
                className="w-full border-b border-black/5 px-3 py-3 text-left text-sm hover:bg-yellow-100 dark:border-white/5 dark:hover:bg-white/10"
                onClick={() => {
                  onPick(r);
                  setResults([]);
                  setQ('');
                }}
              >
                {r.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function RouteCard({ r, active, onClick, profile }: { r: NavRoute; active: boolean; onClick: () => void; profile: AppSettings['profile'] }) {
  const counts = r.alerts.reduce<Record<string, number>>((acc, a) => {
    if (a.category === 'tutor_end') return acc;
    acc[a.category] = (acc[a.category] ?? 0) + 1;
    return acc;
  }, {});
  const sources = Array.from(new Set([r.provider, ...r.trafficSources, ...r.alerts.flatMap((a) => a.sources)]));
  return (
    <button
      onClick={onClick}
      className={`w-full rounded-2xl p-3 text-left ring-2 transition ${active ? 'bg-sky-50 ring-sky-500 dark:bg-sky-950' : 'bg-slate-50 ring-transparent dark:bg-white/5'}`}
    >
      <div className="flex items-center gap-2">
        {r.isUnifiedBest && <span className="chip bg-yellow-400 text-black">★ Percorso unificato ottimale</span>}
        <span className="truncate text-sm font-semibold opacity-80">{r.name}</span>
      </div>
      <div className="mt-1 flex items-baseline gap-3">
        <span className="font-display text-3xl font-extrabold">{formatDuration(r.durationS + r.trafficDelayS)}</span>
        <span className="font-display text-xl font-bold opacity-80">{formatDistance(r.distanceM)}</span>
        <span className={`font-display text-lg font-bold ${r.trafficDelayS > 300 ? 'text-red-600' : 'text-emerald-600'}`}>
          {r.trafficDelayS > 30 ? `+${formatDuration(r.trafficDelayS)} traffico` : 'traffico scorrevole'}
        </span>
      </div>
      <div className="mt-1 flex flex-wrap gap-2 text-sm font-bold">
        {Object.entries(counts).map(([c, n]) => (
          <span key={c} title={c}>
            {CATEGORY_GLYPH[c as keyof typeof CATEGORY_GLYPH]} {n}
          </span>
        ))}
        {!r.alerts.length && <span className="opacity-60">nessun avviso</span>}
      </div>
      {profile === 'ev' && r.ev && (
        <div className="mt-1 text-sm font-semibold">
          ⚡ {r.ev.consumptionKwh} kWh · arrivo {r.ev.arrivalSocPct}% · dislivello {r.elevationGainM} m · {r.ev.chargers.length} colonnine
        </div>
      )}
      <div className="mt-2">
        <SourceBadges sources={sources} max={8} />
      </div>
    </button>
  );
}

interface Props {
  nav: NavigationSession;
  settings: AppSettings;
  onOpenSettings: () => void;
}

export default function PlannerPanel({ nav, settings, onOpenSettings }: Props) {
  const [origin, setOrigin] = useState<GeocodeResult | null>(null);
  const [dest, setDest] = useState<GeocodeResult | null>(null);
  const [msg, setMsg] = useState('');
  const [collapsed, setCollapsed] = useState(false);

  const go = async (to: GeocodeResult) => {
    setMsg('');
    let from: LatLng | null = origin?.coordinates ?? null;
    if (!from) {
      from = await nav.currentPosition();
      if (!from) {
        setMsg('Posizione non disponibile: inserisci una partenza o consenti il GPS.');
        return;
      }
    }
    await nav.plan(from, { label: to.label, coordinates: to.coordinates });
  };

  return (
    <div className="panel pointer-events-auto max-h-[70vh] overflow-auto p-4">
      <div className="mb-3 flex items-center gap-2">
        <span className="font-display text-3xl font-extrabold tracking-tight">DROCU</span>
        <span className="text-sm opacity-70">meta-navigatore</span>
        <div className="ml-auto flex gap-2">
          {nav.routes.length > 0 && (
            <button className="btn-ghost" onClick={() => setCollapsed((c) => !c)} aria-label="Riduci">{collapsed ? '▾' : '▴'}</button>
          )}
          <button className="btn-ghost" onClick={onOpenSettings} aria-label="Impostazioni e sorgenti">⚙</button>
        </div>
      </div>

      {!collapsed && (
        <div className="space-y-3">
          <SearchField label="Partenza" placeholder="La mia posizione (GPS)" settings={settings} value={origin?.label ?? ''} onPick={setOrigin} />
          <SearchField
            label="Destinazione"
            placeholder="Dove vai?"
            settings={settings}
            value={dest?.label ?? ''}
            onPick={(r) => {
              setDest(r);
              if (r) void go(r);
            }}
          />
          <div className="flex flex-wrap gap-2">
            <button className="btn-ghost flex-1" onClick={() => void nav.planDemo()}>
              🧪 Percorso demo
            </button>
            {dest && (
              <button className="btn-ghost flex-1" onClick={() => void go(dest)} disabled={nav.planning}>
                ↻ Ricalcola
              </button>
            )}
          </div>
          {msg && <div className="text-sm font-semibold text-red-600">{msg}</div>}
          {nav.warnings.map((w) => (
            <div key={w} className="rounded-xl bg-amber-100 p-2 text-sm font-semibold text-amber-900">{w}</div>
          ))}
        </div>
      )}

      {nav.planning && <div className="mt-3 animate-pulse font-display text-xl font-bold">Interrogo le fonti…</div>}

      {nav.routes.length > 0 && !nav.planning && (
        <div className="mt-3 space-y-2">
          <div className="label">Confronto percorsi</div>
          {nav.routes.map((r) => (
            <RouteCard key={r.id} r={r} active={r.id === nav.activeRoute?.id} onClick={() => nav.selectRoute(r.id)} profile={settings.profile} />
          ))}
          <div className="flex gap-2 pt-1">
            <button className="btn-primary flex-1" onClick={nav.startGps}>▶ Avvia (GPS)</button>
            <button className="btn-ghost flex-1" onClick={nav.startSim}>🎮 Simula</button>
          </div>
          <p className="text-xs opacity-70">
            Badge con fonti "modello": dati realistici generati in locale (nessuna API pubblica da browser). Dettagli in ⚙ Sorgenti.
          </p>
        </div>
      )}
    </div>
  );
}
