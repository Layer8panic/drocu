import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, Car, Clock, CloudSun, LocateFixed, MapPin, Navigation, Search, Settings, X } from 'lucide-react';
import type { AppSettings, LatLng, NavRoute } from '../types/navigation';
import type { GeocodeResult } from '../adapters/types';
import { nominatimAdapter } from '../adapters';
import { suggest, type Suggestion } from '../adapters/nominatimAdapter';
import { formatDistance, formatDuration } from '../engine/geoMath';
import { SourceBadges } from './Dashboard';
import { ALERT_TONE, AlertIcon } from './icons';
import type { NavigationSession } from '../hooks/useNavigationSession';
import { weatherSummary } from '../services/weather';

/* ---------------- cronologia destinazioni ---------------- */

const RECENTS_KEY = 'drocu.recents.v1';
function loadRecents(): Suggestion[] {
  try {
    return JSON.parse(localStorage.getItem(RECENTS_KEY) ?? '[]') as Suggestion[];
  } catch {
    return [];
  }
}
function pushRecent(s: Suggestion) {
  const list = [s, ...loadRecents().filter((r) => r.label !== s.label)].slice(0, 6);
  try {
    localStorage.setItem(RECENTS_KEY, JSON.stringify(list));
  } catch {
    /* niente storage */
  }
}

/* ---------------- schermata di ricerca ---------------- */

function SearchScreen({
  title, near, settings, onPick, onClose, allowCurrent,
}: {
  title: string;
  near: LatLng | null;
  settings: AppSettings;
  onPick: (s: Suggestion | null) => void;
  onClose: () => void;
  allowCurrent?: boolean;
}) {
  const [q, setQ] = useState('');
  const [items, setItems] = useState<Suggestion[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    input.current?.focus();
  }, []);

  // suggerimenti mentre scrivi, con una piccola pausa per non bombardare il servizio
  useEffect(() => {
    if (q.trim().length < 3) {
      setItems([]);
      setErr('');
      return;
    }
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      setBusy(true);
      try {
        setItems(await suggest(q, near, ctrl.signal));
        setErr('');
      } catch {
        // riserva: Nominatim
        try {
          const r: GeocodeResult[] = await nominatimAdapter.geocode!(q, { settings, signal: ctrl.signal });
          setItems(r.map((x) => ({ ...x, title: x.label.split(',')[0], subtitle: x.label.split(',').slice(1, 4).join(',').trim() })));
        } catch {
          if (!ctrl.signal.aborted) setErr('Ricerca non disponibile. Controlla la connessione.');
        }
      } finally {
        if (!ctrl.signal.aborted) setBusy(false);
      }
    }, 280);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps

  const recents = q.trim().length < 3 ? loadRecents() : [];

  return (
    <div className="pointer-events-auto fixed inset-0 z-40 flex flex-col bg-ink-900/[0.97] backdrop-blur-xl" style={{ paddingTop: 'calc(var(--safe-top) + 10px)' }}>
      <div className="flex items-center gap-2 px-3">
        <button className="icon-btn shrink-0" onClick={onClose} aria-label="Indietro">
          <ArrowLeft size={22} aria-hidden="true" />
        </button>
        <div className="relative flex-1">
          <Search size={18} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-fg-dim" aria-hidden="true" />
          <input
            ref={input}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={title}
            aria-label={title}
            className="field !pl-11 !pr-10"
            enterKeyHint="search"
            autoComplete="off"
            autoCorrect="off"
          />
          {q && (
            <button className="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full text-fg-dim" onClick={() => setQ('')} aria-label="Cancella">
              <X size={16} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      <div className="mt-3 flex-1 overflow-auto px-3 pb-10">
        {allowCurrent && (
          <Row icon={<LocateFixed size={20} aria-hidden="true" />} title="Posizione attuale" subtitle="Usa il GPS del telefono" onClick={() => onPick(null)} accent />
        )}
        {busy && <div className="px-4 py-3 text-[14px] text-fg-muted">Cerco…</div>}
        {err && <div className="px-4 py-3 text-[14px] text-bad">{err}</div>}
        {items.map((s, i) => (
          <Row key={i} icon={<MapPin size={20} aria-hidden="true" />} title={s.title} subtitle={s.subtitle} onClick={() => onPick(s)} />
        ))}
        {recents.length > 0 && <div className="label px-4 pb-1 pt-4">Recenti</div>}
        {recents.map((s, i) => (
          <Row key={`r${i}`} icon={<Clock size={20} aria-hidden="true" />} title={s.title} subtitle={s.subtitle} onClick={() => onPick(s)} />
        ))}
      </div>
    </div>
  );
}

function Row({ icon, title, subtitle, onClick, accent }: { icon: ReactNode; title: string; subtitle?: string; onClick: () => void; accent?: boolean }) {
  return (
    <button className="flex w-full items-center gap-3 rounded-2xl px-3 py-3 text-left transition hover:bg-white/[0.05] active:bg-white/[0.08]" onClick={onClick}>
      <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${accent ? 'bg-accent text-white' : 'bg-white/[0.07] text-fg-muted'}`}>{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[16px] font-medium">{title}</span>
        {subtitle && <span className="block truncate text-[13px] text-fg-muted">{subtitle}</span>}
      </span>
    </button>
  );
}

/* ---------------- card percorso ---------------- */

function RouteCard({ r, active, onClick, profile, weather }: { r: NavRoute; active: boolean; onClick: () => void; profile: AppSettings['profile']; weather: string | null }) {
  const counts = r.alerts.reduce<Partial<Record<NavRoute['alerts'][number]['category'], number>>>((acc, a) => {
    if (a.category !== 'tutor_end') acc[a.category] = (acc[a.category] ?? 0) + 1;
    return acc;
  }, {});
  const sources = Array.from(new Set([r.provider, ...r.trafficSources, ...r.alerts.flatMap((a) => a.sources)]));
  const delayed = r.trafficDelayS > 300;
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      className={`w-full rounded-2xl p-4 text-left transition ${active ? 'bg-white/[0.09] ring-2 ring-accent' : 'bg-white/[0.04] ring-1 ring-white/[0.06]'}`}
    >
      <div className="flex items-baseline gap-3">
        <span className="num text-[30px] font-semibold leading-none">{formatDuration(r.durationS + r.trafficDelayS)}</span>
        <span className="num text-[15px] text-fg-muted">{formatDistance(r.distanceM)}</span>
        {r.isUnifiedBest && <span className="chip ml-auto bg-accent/20 text-accent">Migliore</span>}
      </div>
      <div className="mt-1 truncate text-[14px] text-fg-muted">{r.name}</div>
      <div className={`mt-1 text-[13px] font-medium ${delayed ? 'text-bad' : r.trafficDelayS > 60 ? 'text-warn' : 'text-ok'}`}>
        {r.trafficDelayS > 60 ? `+${formatDuration(r.trafficDelayS)} di traffico` : r.trafficSources.length ? 'Traffico scorrevole' : 'Traffico non disponibile'}
      </div>
      {weather && (
        <div className="mt-1 flex items-center gap-1.5 text-[13px] text-fg-muted">
          <CloudSun size={14} aria-hidden="true" /> {weather}
        </div>
      )}
      {Object.keys(counts).length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {(Object.entries(counts) as [keyof typeof ALERT_TONE, number][]).map(([c, n]) => (
            <span key={c} className="chip gap-1 bg-white/[0.06] !px-2 !py-1" style={{ color: ALERT_TONE[c] }}>
              <AlertIcon category={c} size={14} />
              <span className="num text-fg">{n}</span>
            </span>
          ))}
        </div>
      )}
      {profile === 'ev' && r.ev && (
        <div className="mt-2 text-[13px] text-fg-muted">
          {r.ev.consumptionKwh} kWh · arrivo al {r.ev.arrivalSocPct}% · {r.ev.chargers.length} colonnine
        </div>
      )}
      <div className="mt-3">
        <SourceBadges sources={sources} max={5} />
      </div>
    </button>
  );
}

/* ---------------- pannello principale ---------------- */

interface Props {
  nav: NavigationSession;
  settings: AppSettings;
  onOpenSettings: () => void;
}

export default function PlannerPanel({ nav, settings, onOpenSettings }: Props) {
  const [origin, setOrigin] = useState<Suggestion | null>(null);
  const [dest, setDest] = useState<Suggestion | null>(null);
  const [searching, setSearching] = useState<'dest' | 'origin' | null>(null);
  const [msg, setMsg] = useState('');
  const [locating, setLocating] = useState(false);

  const go = async (to: Suggestion, from: Suggestion | null = origin) => {
    setMsg('');
    let start: LatLng | null = from?.coordinates ?? null;
    if (!start) {
      setLocating(true);
      start = await nav.currentPosition();
      setLocating(false);
      if (!start) {
        setMsg('Posizione non disponibile. Consenti la posizione a Safari oppure scegli una partenza.');
        return;
      }
    }
    await nav.plan(start, { label: to.title, coordinates: to.coordinates });
  };

  const hasRoutes = nav.routes.length > 0 || nav.planning;

  return (
    <>
      {/* barra di ricerca in alto */}
      <div className="pointer-events-auto flex items-center gap-2">
        <button className="glass flex min-h-[56px] flex-1 items-center gap-3 px-4 text-left" onClick={() => setSearching('dest')}>
          <Search size={20} className="shrink-0 text-fg-muted" aria-hidden="true" />
          <span className={`truncate text-[17px] ${dest ? 'font-medium text-fg' : 'text-fg-dim'}`}>{dest?.title ?? 'Dove vuoi andare?'}</span>
        </button>
        <button className="glass flex h-14 w-14 items-center justify-center" onClick={onOpenSettings} aria-label="Impostazioni e sorgenti">
          <Settings size={22} aria-hidden="true" />
        </button>
      </div>

      {!hasRoutes && nav.parked && (
        <div className="glass pointer-events-auto mt-2 flex items-center gap-3 p-2 pl-3">
          <Car size={20} className="text-accent" aria-hidden="true" />
          <button
            className="min-w-0 flex-1 text-left"
            onClick={() => {
              const p = nav.parked!;
              const s: Suggestion = { title: 'La tua auto', subtitle: p.label, label: 'La tua auto', coordinates: p.coordinates };
              setDest(s);
              void go(s);
            }}
          >
            <div className="text-[14px] font-semibold">Torna all’auto</div>
            <div className="truncate text-[12px] text-fg-muted">
              Parcheggiata alle {new Date(nav.parked.time).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })} · {nav.parked.label}
            </div>
          </button>
          <button className="icon-btn !h-9 !w-9" onClick={nav.clearParked} aria-label="Dimentica auto parcheggiata">
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      )}
      {locating && <div className="glass pointer-events-auto mt-2 animate-pulse p-3 text-[14px] text-fg-muted">Cerco la tua posizione…</div>}
      {msg && (
        <div className="glass pointer-events-auto mt-2 p-3">
          <div className="text-[14px] text-warn">{msg}</div>
          <button className="btn-ghost mt-2 w-full" onClick={() => setSearching('origin')}>
            Scegli da dove parti
          </button>
        </div>
      )}

      {/* foglio percorsi in basso */}
      {hasRoutes && (
        <div
          className="glass pointer-events-auto animate-slideUp fixed inset-x-0 bottom-0 mx-auto max-h-[62vh] max-w-lg overflow-auto rounded-b-none p-4"
          style={{ paddingBottom: 'calc(var(--safe-bottom) + 14px)' }}
        >
          <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/20" />
          <div className="mb-3 flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <div className="truncate text-[20px] font-semibold">{nav.destination?.label ?? dest?.title}</div>
              <button className="mt-0.5 truncate text-[13px] text-accent" onClick={() => setSearching('origin')}>
                Da: {origin?.title ?? 'posizione attuale'}
              </button>
            </div>
            <button
              className="icon-btn !h-10 !w-10 shrink-0"
              onClick={() => {
                setDest(null);
                nav.clearRoutes();
              }}
              aria-label="Chiudi percorsi"
            >
              <X size={20} aria-hidden="true" />
            </button>
          </div>

          {nav.planning && (
            <div className="space-y-2">
              <div className="h-[132px] animate-pulse rounded-2xl bg-white/[0.05]" />
              <div className="text-center text-[13px] text-fg-muted">Calcolo i percorsi e interrogo le fonti…</div>
            </div>
          )}

          {!nav.planning && (
            <>
              {nav.warnings.map((w) => (
                <div key={w} className="mb-2 rounded-2xl bg-warn/15 p-3 text-[13px] text-warn">{w}</div>
              ))}
              <div className="space-y-2">
                {nav.routes.map((r) => (
                  <RouteCard
                    key={r.id}
                    r={r}
                    active={r.id === nav.activeRoute?.id}
                    onClick={() => nav.selectRoute(r.id)}
                    profile={settings.profile}
                    weather={r.id === nav.activeRoute?.id ? weatherSummary(nav.weather) : null}
                  />
                ))}
              </div>
              <div className="mt-3 flex gap-2">
                <button className="btn-primary min-h-[56px] flex-1 text-[17px]" onClick={nav.startGps}>
                  <Navigation size={20} aria-hidden="true" /> Avvia
                </button>
                <button className="btn-ghost min-h-[56px]" onClick={nav.startSim}>
                  Simula
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {searching && (
        <SearchScreen
          title={searching === 'dest' ? 'Dove vuoi andare?' : 'Partenza'}
          near={nav.lastFix}
          settings={settings}
          allowCurrent={searching === 'origin'}
          onClose={() => setSearching(null)}
          onPick={(s) => {
            const which = searching;
            setSearching(null);
            if (which === 'origin') {
              setOrigin(s);
              if (dest) void go(dest, s);
              return;
            }
            if (!s) return;
            pushRecent(s);
            setDest(s);
            void go(s);
          }}
        />
      )}
    </>
  );
}
