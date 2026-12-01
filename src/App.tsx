import { useEffect, useState } from 'react';
import { Crosshair, Info, LocateFixed } from 'lucide-react';
import MapView from './components/MapView';
import PlannerPanel from './components/PlannerPanel';
import SettingsPanel from './components/SettingsPanel';
import HudView from './components/HudView';
import { AlertBanner, AskReportCard, InsightStrip, ManeuverCard, PaceNoteChip, SpeedCluster, TutorCard } from './components/Dashboard';
import { CATEGORY_LABEL } from './adapters/sources';
import { MoreSheet, NavBottomBar, QuickReport, SimulatorControls } from './components/Controls';
import { useIsNight, useSettings } from './hooks/useSettings';
import { useNavigationSession } from './hooks/useNavigationSession';
import { isAudioUnlocked, unlockAudio } from './services/speechAndAudio';

export default function App() {
  const { settings, update } = useSettings();
  const night = useIsNight(settings.theme);
  const nav = useNavigationSession(settings);
  const [showSettings, setShowSettings] = useState(false);
  const [showReport, setShowReport] = useState(false);
  const [showMore, setShowMore] = useState(false);
  const [hud, setHud] = useState(false);
  const [mirrored, setMirrored] = useState(true);
  const [follow, setFollow] = useState(true);
  const [simOpen, setSimOpen] = useState(true);
  const [audioReady, setAudioReady] = useState(isAudioUnlocked());
  const [toast, setToast] = useState('');
  const [credits, setCredits] = useState(false);

  const navigating = nav.mode !== 'idle';
  const v = nav.view;

  // posizione subito all'apertura (su iPhone la prima volta chiede il permesso)
  useEffect(() => {
    nav.locate();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // l'audio su iPhone si sblocca solo dopo un tocco
  useEffect(() => {
    if (audioReady) return;
    const h = () => {
      unlockAudio();
      setAudioReady(true);
    };
    window.addEventListener('pointerdown', h, { once: true });
    return () => window.removeEventListener('pointerdown', h);
  }, [audioReady]);

  useEffect(() => {
    if (navigating) setFollow(true);
  }, [navigating]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(''), 2500);
    return () => clearTimeout(t);
  }, [toast]);

  const vehicle = navigating ? v.snapped?.point ?? v.position : nav.lastFix;
  const heading = navigating ? v.snapped?.routeBearingDeg ?? v.position?.headingDeg ?? null : nav.lastFix?.headingDeg ?? null;
  const ahead = v.upcoming.filter((a) => a.distanceAlongM >= v.alongM && a.category !== 'tutor_end');
  const nextAlert = ahead[0] ?? null;

  if (hud && navigating) {
    return <HudView view={v} onExit={() => setHud(false)} mirrored={mirrored} onToggleMirror={() => setMirrored((m) => !m)} />;
  }

  const safe = {
    paddingTop: 'calc(var(--safe-top) + 10px)',
    paddingBottom: 'calc(var(--safe-bottom) + 10px)',
    paddingLeft: 'calc(var(--safe-left) + 10px)',
    paddingRight: 'calc(var(--safe-right) + 10px)',
  };

  return (
    <div className="relative h-full w-full overflow-hidden bg-black">
      <MapView
        routes={navigating && nav.activeRoute ? [nav.activeRoute] : nav.routes}
        activeRoute={nav.activeRoute}
        vehicle={vehicle ?? null}
        headingDeg={heading}
        speedKmh={v.speedKmh}
        follow={follow}
        navigating={navigating}
        night={night}
        engine={settings.mapEngine}
        alongM={navigating ? v.alongM : 0}
        distToStepM={navigating ? v.distToStepM : Infinity}
        onSelectRoute={nav.selectRoute}
        onUserPan={() => setFollow(false)}
      />
      {/* sfumature per leggere meglio i pannelli sopra la mappa */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-40 bg-gradient-to-b from-black/60 to-transparent" />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-48 bg-gradient-to-t from-black/70 to-transparent" />

      {/* --------------------------- PIANIFICAZIONE --------------------------- */}
      {!navigating && (
        <div className="pointer-events-none absolute inset-x-0 top-0 mx-auto max-w-lg" style={safe}>
          <PlannerPanel nav={nav} settings={settings} onOpenSettings={() => setShowSettings(true)} />
        </div>
      )}
      {!navigating && nav.routes.length === 0 && !nav.planning && (
        <div className="absolute right-0 flex flex-col items-end gap-2" style={{ ...safe, bottom: 16 }}>
          {nav.gps !== 'off' && nav.gps !== 'ok' && <div className="glass max-w-[260px] p-3 text-[13px] text-fg-muted">{nav.gpsMessage}</div>}
          <button
            className="glass flex h-14 w-14 items-center justify-center"
            onClick={() => {
              nav.locate();
              setFollow(true);
            }}
            aria-label="La mia posizione"
          >
            <LocateFixed size={24} aria-hidden="true" />
          </button>
        </div>
      )}

      {/* ----------------------------- NAVIGAZIONE ----------------------------- */}
      {navigating && (
        <div className="pointer-events-none absolute inset-0 flex flex-col gap-2 landscape:max-w-[420px]" style={safe}>
          <div className="pointer-events-auto space-y-2">
            {v.nextStep && <ManeuverCard step={v.nextStep} distanceM={v.distToStepM} />}
            {nav.mode === 'gps' && nav.gps !== 'ok' && <div className="glass p-3 text-[13px] text-warn">{nav.gpsMessage}</div>}
            {v.offRoute && <div className="glass p-3 text-[14px] font-semibold text-warn">Fuori percorso, ricalcolo…</div>}
            {v.tutor ? (
              <TutorCard tutor={v.tutor} />
            ) : (
              nextAlert && <AlertBanner alert={nextAlert} distanceM={nextAlert.distanceAlongM - v.alongM} profile={settings.profile} more={ahead.length - 1} />
            )}
            {v.paceNote && <PaceNoteChip dir={v.paceNote.dir} grade={v.paceNote.grade} short={v.paceNote.short} distanceM={v.paceNote.distanceM} />}
            <InsightStrip insights={v.insights} />
            {v.askReport && (
              <AskReportCard
                label={CATEGORY_LABEL[v.askReport.category]}
                onYes={() => nav.answerAsk(v.askReport!.id, true)}
                onNo={() => {
                  nav.answerAsk(v.askReport!.id, false);
                  setToast('Segnalazione tolta');
                }}
              />
            )}
          </div>

          <div className="mt-auto space-y-2">
            <div className="flex items-end justify-between gap-2">
              <div className="pointer-events-auto">
                <SpeedCluster speedKmh={v.speedKmh} limit={v.limitKmh} over={v.overspeed} rain={v.rainNow && settings.rainLimits} />
              </div>
              {!follow && (
                <button className="glass pointer-events-auto flex h-14 items-center gap-2 px-4 text-[15px] font-semibold" onClick={() => setFollow(true)}>
                  <Crosshair size={20} aria-hidden="true" /> Ricentra
                </button>
              )}
            </div>
            {nav.mode === 'sim' && simOpen && (
              <div className="pointer-events-auto">
                <SimulatorControls sim={nav.sim} onChange={nav.setSim} onTestAlert={nav.injectTestAlert} onRestart={nav.startSim} />
              </div>
            )}
            <div className="pointer-events-auto">
              <NavBottomBar
                remainingM={v.remainingM}
                remainingS={v.remainingS}
                etaMs={v.etaMs || Date.now()}
                muted={settings.muted}
                onMute={() => {
                  unlockAudio();
                  update({ muted: !settings.muted });
                }}
                onReport={() => setShowReport(true)}
                onMore={() => setShowMore(true)}
                onStop={nav.stop}
              />
            </div>
          </div>
        </div>
      )}

      {navigating && v.arrived && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/50">
          <div className="glass animate-slideUp p-6 text-center">
            <div className="text-[26px] font-semibold">Sei arrivato</div>
            <div className="mt-1 text-[14px] text-fg-muted">{nav.destination?.label}</div>
            <button className="btn-primary mt-5 w-full" onClick={nav.stop}>
              Fine
            </button>
          </div>
        </div>
      )}

      {/* ------------------------------- OVERLAY ------------------------------- */}
      {showMore && (
        <MoreSheet
          profile={settings.profile}
          onProfile={(p) => update({ profile: p })}
          onHud={() => {
            setShowMore(false);
            setHud(true);
          }}
          onSettings={() => {
            setShowMore(false);
            setShowSettings(true);
          }}
          isSim={nav.mode === 'sim'}
          simOpen={simOpen}
          onToggleSim={() => setSimOpen((s) => !s)}
          onClose={() => setShowMore(false)}
          rallyMode={settings.rallyMode}
          onRally={(r) => update({ rallyMode: r })}
          onShare={async () => {
            const ok = await nav.shareEta();
            if (ok) setShowMore(false);
          }}
        />
      )}
      {showReport && (
        <QuickReport
          canReport={!!(v.position ?? nav.lastFix)}
          onClose={() => setShowReport(false)}
          onPick={(c) => {
            const ok = nav.quickReport(c);
            setShowReport(false);
            setToast(ok ? 'Segnalazione salvata' : 'Nessuna posizione disponibile');
          }}
        />
      )}
      {showSettings && (
        <SettingsPanel
          settings={settings}
          update={update}
          status={nav.status}
          onClose={() => setShowSettings(false)}
          onDemo={() => {
            setShowSettings(false);
            void nav.planDemo();
          }}
          onRemoveReport={nav.removeMyReport}
        />
      )}

      {/* crediti mappa: obbligatori per licenza, ma in un'icona discreta */}
      <button
        className="absolute z-10 flex h-7 w-7 items-center justify-center rounded-full bg-black/40 text-fg-dim"
        style={{ left: 'calc(var(--safe-left) + 6px)', bottom: navigating ? 'auto' : 'calc(var(--safe-bottom) + 6px)', top: navigating ? '45%' : 'auto' }}
        onClick={() => setCredits((c) => !c)}
        aria-label="Crediti mappa"
        aria-expanded={credits}
      >
        <Info size={14} aria-hidden="true" />
      </button>
      {credits && (
        <div className="glass absolute z-20 max-w-[280px] p-3 text-[12px] text-fg-muted" style={{ left: 'calc(var(--safe-left) + 40px)', bottom: 'calc(var(--safe-bottom) + 6px)' }} onClick={() => setCredits(false)}>
          Mappa © <a className="text-accent" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> · OpenFreeMap · OpenMapTiles. Meteo Open-Meteo. Percorsi OSRM.
        </div>
      )}

      {!audioReady && navigating && (
        <div className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 rounded-full bg-black/80 px-4 py-2 text-[13px] text-fg">
          Tocca lo schermo per attivare la voce
        </div>
      )}
      {toast && (
        <div className="glass absolute left-1/2 top-1/3 z-50 -translate-x-1/2 px-5 py-3 text-[15px] font-semibold" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}
