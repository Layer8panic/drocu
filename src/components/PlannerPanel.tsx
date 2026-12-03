import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, Briefcase, Car, Clock, CloudSun, Home, LocateFixed, MapPin, Navigation, Search, Settings, Sparkles, X } from 'lucide-react';
import { GOAL_HINT, GOAL_LABEL, bestByGoal, routeMetrics, type RouteGoal } from '../engine/routeGoals';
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
const FAV_KEY = 'drocu.favorites.v1';
type Recent = Suggestion & { uses?: number[] };
type Favorites = { home?: Suggestion; work?: Suggestion };

function loadRecents(): Recent[] {
  try {
    return JSON.parse(localStorage.getItem(RECENTS_KEY) ?? '[]') as Recent[];
  } catch {
    return [];
  }
}
function pushRecent(s: Suggestion) {
  const old = loadRecents();
  const prev = old.find((r) => r.label === s.label);
  const uses = [...(prev?.uses ?? []), Date.now()].slice(-30);
  const list = [{ ...s, uses }, ...old.filter((r) => r.label !== s.label)].slice(0, 12);
  try {
    localStorage.setItem(RECENTS_KEY, JSON.stringify(list));
  } catch {
    /* niente storage */
  }
}
function loadFavorites(): Favorites {
  try {
    return JSON.parse(localStorage.getItem(FAV_KEY) ?? '{}') as Favorites;
  } catch {
    return {};
  }
}
function saveFavorites(f: Favorites) {
  try {
    localStorage.setItem(FAV_KEY, JSON.stringify(f));
  } catch {
    /* niente storage */
  }
}

/** Dove vai di solito a quest'ora: stessa fascia oraria (±90 min) e stesso tipo di giorno. */
function predictDestination(): Recent | null {
  const now = new Date();
  const minutes = now.getHours() * 60 + now.getMinutes();
  const weekend = now.getDay() === 0 || now.getDay() === 6;
  let best: { r: Recent; n: number } | null = null;
  for (const r of loadRecents()) {
    const n = (r.uses ?? []).filter((t) => {
      const d = new Date(t);
      const m = d.getHours() * 60 + d.getMinutes();
      const we = d.getDay() === 0 || d.getDay() === 6;
      return we === weekend && Math.min(Math.abs(m - minutes), 1440 - Math.abs(m - minutes)) <= 90;
    }).length;
    if (n >= 2 && (!best || n > best.n)) best = { r, n };
  }
  return best?.r ?? null;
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
      const fromNominatim = (r: GeocodeResult[]): Suggestion[] =>
        r.map((x) => {
          const parts = x.label.split(',').map((t) => t.trim());
          // "12, Via Roma, …" → titolo "Via Roma 12"
          const title = /^\d+[a-z]?$/i.test(parts[0]) && parts[1] ? `${parts[1]} ${parts[0]}` : parts[0];
          const rest = /^\d+[a-z]?$/i.test(parts[0]) ? parts.slice(2) : parts.slice(1);
          return { ...x, title, subtitle: rest.filter((t) => !/^Italia$/i.test(t)).slice(0, 3).join(', ') };
        });
      // con il numero civico Nominatim è più preciso: si interrogano entrambi e si uniscono i risultati
      const hasNumber = /\d/.test(q);
      const [ph, nm] = await Promise.allSettled([
        suggest(q, near, ctrl.signal),
        hasNumber ? nominatimAdapter.geocode!(q, { settings, signal: ctrl.signal }) : Promise.resolve([] as GeocodeResult[]),
      ]);
      if (ctrl.signal.aborted) return;
      const a = ph.status === 'fulfilled' ? ph.value : [];
      let b = nm.status === 'fulfilled' ? fromNominatim(nm.value) : [];
      if (!a.length && !b.length && !hasNumber) {
        try {
          b = fromNominatim(await nominatimAdapter.geocode!(q, { settings, signal: ctrl.signal }));
        } catch {
          /* niente */
        }
      }
      const merged = [...b, ...a].filter((x, i, arr) => arr.findIndex((y) => Math.abs(y.coordinates.lat - x.coordinates.lat) < 0.0003 && Math.abs(y.coordinates.lng - x.coordinates.lng) < 0.0003) === i);
      setItems(merged.slice(0, 8));
      setErr(merged.length ? '' : ph.status === 'rejected' && nm.status === 'rejected' ? 'Ricerca non disponibile. Controlla la connessione.' : 'Nessun risultato. Prova con via, numero e città.');
      setBusy(false);
    }, 350);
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

function RouteCard({ r, active, onClick, profile, weather, wins }: { r: NavRoute; active: boolean; onClick: () => void; profile: AppSettings['profile']; weather: string | null; wins: RouteGoal[] }) {
  const m = routeMetrics(r, profile);
  const foot = r.travelMode === 'foot';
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
      </div>
      <div className="mt-1 truncate text-[14px] text-fg-muted">{r.name}</div>
      {foot && <div className="mt-1 text-[13px] text-fg-muted">A piedi, percorso pedonale</div>}
      {!foot && wins.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1">
          {wins.map((g) => (
            <span key={g} className="chip bg-accent/20 text-accent">{GOAL_LABEL[g]}</span>
          ))}
        </div>
      )}
      {!foot && (
      <div className="num mt-2 flex flex-wrap gap-x-3 gap-y-0.5 text-[12px] text-fg-muted">
        <span>{profile === 'ev' ? `≈ ${m.energyKwh.toFixed(1)} kWh` : `≈ ${m.fuelL.toFixed(1).replace('.', ',')} L`}</span>
        <span>≈ {m.costEur.toFixed(2).replace('.', ',')} €</span>
        <span>{m.maneuvers} svolte</span>
        {m.curves > 0 && <span>{m.curves === 1 ? '1 curva stretta' : `${m.curves} curve strette`}</span>}
        <span>{Math.round(m.majorShare * 100)}% strade principali</span>
      </div>
      )}
      {!foot && <div className={`mt-1 text-[13px] font-medium ${!r.trafficSources.length ? 'text-fg-dim' : delayed ? 'text-bad' : r.trafficDelayS > 60 ? 'text-warn' : 'text-ok'}`}>
        {r.trafficDelayS > 60 ? `+${formatDuration(r.trafficDelayS)} di traffico` : r.trafficSources.length ? 'Traffico scorrevole' : 'Traffico non disponibile'}
      </div>}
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
  onGoal: (g: RouteGoal) => void;
}

function QuickTile({ icon, title, subtitle, onClick, accent }: { icon: ReactNode; title: string; subtitle: string; onClick: () => void; accent?: boolean }) {
  return (
    <button className={`glass flex min-h-[56px] shrink-0 items-center gap-2.5 px-3.5 text-left ${accent ? '!border-accent/50' : ''}`} onClick={onClick}>
      <span className={`flex h-9 w-9 items-center justify-center rounded-full ${accent ? 'bg-accent text-white' : 'bg-white/[0.08] text-fg'}`}>{icon}</span>
      <span className="max-w-[150px]">
        <span className="block truncate text-[14px] font-semibold">{title}</span>
        <span className="block truncate text-[12px] text-fg-muted">{subtitle}</span>
      </span>
    </button>
  );
}

export default function PlannerPanel({ nav, settings, onOpenSettings, onGoal }: Props) {
  const [origin, setOrigin] = useState<Suggestion | null>(null);
  const [dest, setDest] = useState<Suggestion | null>(null);
  const [searching, setSearching] = useState<'dest' | 'origin' | null>(null);
  const [msg, setMsg] = useState('');
  const [locating, setLocating] = useState(false);

  const go = async (to: Suggestion, from: Suggestion | null = origin, mode: 'car' | 'foot' = 'car') => {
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
    await nav.plan(start, { label: to.title, coordinates: to.coordinates }, false, false, mode);
  };

  const hasRoutes = nav.routes.length > 0 || nav.planning;
  const best = bestByGoal(nav.routes, settings.profile);
  const goal = settings.routeGoal as RouteGoal;
  const [favs, setFavs] = useState<Favorites>(loadFavorites);
  const [setting, setSetting] = useState<'home' | 'work' | null>(null);
  const predicted = !hasRoutes ? predictDestination() : null;

  // percorsi nuovi: seleziona da solo il migliore per il criterio scelto
  const routeKey = nav.routes.map((r) => r.id).join(',');
  useEffect(() => {
    const id = best[goal];
    if (id && id !== nav.activeRoute?.id) nav.selectRoute(id);
  }, [routeKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const pickFav = (which: 'home' | 'work') => {
    const f = favs[which];
    if (!f) {
      setSetting(which);
      setSearching('dest');
      return;
    }
    setDest(f);
    pushRecent(f);
    void go(f);
  };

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

      {!hasRoutes && (
        <div className="pointer-events-auto mt-2 flex gap-2 overflow-x-auto pb-1" style={{ scrollbarWidth: 'none' }}>
          <QuickTile icon={<Home size={18} aria-hidden="true" />} title="Casa" subtitle={favs.home ? favs.home.title : 'Imposta'} onClick={() => pickFav('home')} />
          <QuickTile icon={<Briefcase size={18} aria-hidden="true" />} title="Lavoro" subtitle={favs.work ? favs.work.title : 'Imposta'} onClick={() => pickFav('work')} />
          {predicted && (
            <QuickTile
              accent
              icon={<Sparkles size={18} aria-hidden="true" />}
              title={predicted.title}
              subtitle="Di solito a quest’ora"
              onClick={() => {
                setDest(predicted);
                pushRecent(predicted);
                void go(predicted);
              }}
            />
          )}
        </div>
      )}
      {!hasRoutes && nav.parked && (
        <div className="glass pointer-events-auto mt-2 flex items-center gap-3 p-2 pl-3">
          <Car size={20} className="text-accent" aria-hidden="true" />
          <button
            className="min-w-0 flex-1 text-left"
            onClick={() => {
              const p = nav.parked!;
              const s: Suggestion = { title: 'La tua auto', subtitle: p.label, label: 'La tua auto', coordinates: p.coordinates };
              setDest(s);
              void go(s, null, 'foot');
            }}
          >
            <div className="text-[14px] font-semibold">Torna all’auto a piedi</div>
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
              {nav.activeRoute?.travelMode !== 'foot' && (<>
              <div className="-mx-1 mb-2 flex gap-1.5 overflow-x-auto px-1 pb-1" style={{ scrollbarWidth: 'none' }} role="radiogroup" aria-label="Criterio percorso">
                {(Object.keys(GOAL_LABEL) as RouteGoal[]).map((g) => (
                  <button
                    key={g}
                    role="radio"
                    aria-checked={goal === g}
                    title={GOAL_HINT[g]}
                    onClick={() => {
                      onGoal(g);
                      const id = best[g];
                      if (id) nav.selectRoute(id);
                    }}
                    className={`shrink-0 rounded-full px-3.5 py-2 text-[13px] font-semibold transition ${goal === g ? 'bg-white text-black' : 'bg-white/[0.07] text-fg-muted'}`}
                  >
                    {GOAL_LABEL[g]}
                  </button>
                ))}
              </div>
              <p className="mb-2 text-[12px] text-fg-muted">{GOAL_HINT[goal]}{nav.routes.length === 1 ? ' · un solo percorso trovato' : ''}</p>
              </>)}
              <div className="space-y-2">
                {nav.routes.map((r) => (
                  <RouteCard
                    key={r.id}
                    r={r}
                    active={r.id === nav.activeRoute?.id}
                    onClick={() => nav.selectRoute(r.id)}
                    profile={settings.profile}
                    weather={r.id === nav.activeRoute?.id ? weatherSummary(nav.weather) : null}
                    wins={(Object.keys(best) as RouteGoal[]).filter((g) => best[g] === r.id && nav.routes.length > 1)}
                  />
                ))}
              </div>
              <div className="mt-3 flex gap-2">
                <button className="btn-primary min-h-[56px] flex-1 text-[17px]" onClick={nav.startGps}>
                  <Navigation size={20} aria-hidden="true" /> Avvia
                </button>
                {nav.activeRoute?.isDemo && (
                  <button className="btn-ghost min-h-[56px]" onClick={nav.startSim}>
                    Prova
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {searching && (
        <SearchScreen
          title={searching === 'origin' ? 'Partenza' : setting === 'home' ? 'Indirizzo di casa' : setting === 'work' ? 'Indirizzo del lavoro' : 'Dove vuoi andare?'}
          near={nav.lastFix}
          settings={settings}
          allowCurrent={searching === 'origin'}
          onClose={() => {
            setSearching(null);
            setSetting(null);
          }}
          onPick={(s) => {
            const which = searching;
            setSearching(null);
            if (which === 'origin') {
              setOrigin(s);
              if (dest) void go(dest, s);
              return;
            }
            if (!s) return;
            if (setting) {
              const f = { ...favs, [setting]: s };
              setFavs(f);
              saveFavorites(f);
              setSetting(null);
            }
            pushRecent(s);
            setDest(s);
            void go(s);
          }}
        />
      )}
    </>
  );
}
