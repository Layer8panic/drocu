import { useEffect, useState } from 'react';
import MapView from './components/MapView';
import PlannerPanel from './components/PlannerPanel';
import SettingsPanel from './components/SettingsPanel';
import HudView from './components/HudView';
import { AlertCard, Speedometer, TurnBanner, TutorBox } from './components/Dashboard';
import { BottomBar, QuickReport, SimulatorControls } from './components/Controls';
import { useIsNight, useSettings } from './hooks/useSettings';
import { useNavigationSession } from './hooks/useNavigationSession';
import { isAudioUnlocked, unlockAudio } from './services/speechAndAudio';

export default function App() {
  const { settings, update } = useSettings();
  const night = useIsNight(settings.theme);
  const nav = useNavigationSession(settings);
  const [showSettings, setShowSettings] = useState(false);
  const [showReport, setShowReport] = useState(false);
  const [hud, setHud] = useState(false);
  const [mirrored, setMirrored] = useState(true);
  const [follow, setFollow] = useState(true);
  const [simOpen, setSimOpen] = useState(true);
  const [audioReady, setAudioReady] = useState(isAudioUnlocked());
  const [toast, setToast] = useState('');

  const navigating = nav.mode !== 'idle';
  const v = nav.view;

  // sblocco audio al primo tocco ovunque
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
  const nextAlert = v.upcoming.find((a) => a.distanceAlongM >= v.alongM && a.category !== 'tutor_end') ?? null;

  if (hud && navigating) {
    return <HudView view={v} profile={settings.profile} onExit={() => setHud(false)} mirrored={mirrored} onToggleMirror={() => setMirrored((m) => !m)} />;
  }

  return (
    <div className="relative h-full w-full overflow-hidden">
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
        onSelectRoute={nav.selectRoute}
        onUserPan={() => setFollow(false)}
      />

      {/* --------------------------- PIANIFICAZIONE --------------------------- */}
      {!navigating && (
        <div className="pointer-events-none absolute inset-x-0 top-0 flex p-3" style={{ paddingTop: 'calc(var(--safe-top) + 12px)' }}>
          <div className="w-full max-w-md">
            <PlannerPanel nav={nav} settings={settings} onOpenSettings={() => setShowSettings(true)} />
          </div>
        </div>
      )}
      {!navigating && (
        <div className="absolute bottom-6 right-3 flex flex-col items-end gap-2" style={{ paddingBottom: 'var(--safe-bottom)' }}>
          {nav.gps !== 'off' && nav.gps !== 'ok' && <div className="panel max-w-xs p-2 text-sm font-semibold">{nav.gpsMessage}</div>}
          <button
            className="btn-primary !h-16 !w-16 rounded-full text-2xl"
            onClick={() => {
              nav.locate();
              setFollow(true);
            }}
            aria-label="La mia posizione"
          >
            ◎
          </button>
        </div>
      )}

      {/* ----------------------------- NAVIGAZIONE ----------------------------- */}
      {navigating && (
        <div
          className="pointer-events-none absolute inset-0 flex flex-col gap-2 p-2 landscape:max-w-[440px]"
          style={{ paddingTop: 'calc(var(--safe-top) + 8px)', paddingBottom: 'calc(var(--safe-bottom) + 8px)' }}
        >
          <div className="pointer-events-auto space-y-2">
            {v.nextStep && <TurnBanner step={v.nextStep} distanceM={v.distToStepM} />}
            {nav.gps !== 'ok' && nav.mode === 'gps' && <div className="panel p-2 text-sm font-semibold">{nav.gpsMessage}</div>}
            {v.offRoute && <div className="panel !bg-amber-400 p-2 font-display text-lg font-bold !text-black">Fuori percorso…</div>}
          </div>

          <div className="pointer-events-auto flex flex-col gap-2 portrait:max-w-[360px]">
            <Speedometer speedKmh={v.speedKmh} limit={v.limitKmh} over={v.overspeed} />
            {v.tutor && <TutorBox tutor={v.tutor} />}
            {nextAlert && (
              <AlertCard
                alert={nextAlert}
                distanceM={nextAlert.distanceAlongM - v.alongM}
                profile={settings.profile}
                more={v.upcoming.filter((a) => a !== nextAlert && a.distanceAlongM >= v.alongM && a.category !== 'tutor_end').length}
              />
            )}
          </div>

          <div className="mt-auto space-y-2">
            {!follow && (
              <button className="btn-primary pointer-events-auto" onClick={() => setFollow(true)}>
                ◎ Ricentra
              </button>
            )}
            {nav.mode === 'sim' && simOpen && (
              <div className="pointer-events-auto">
                <SimulatorControls
                  sim={nav.sim}
                  onChange={nav.setSim}
                  onTestAlert={nav.injectTestAlert}
                  onRestart={nav.startSim}
                  speedKmh={v.speedKmh}
                />
              </div>
            )}
            <div className="pointer-events-auto">
              <BottomBar
                remainingM={v.remainingM}
                remainingS={v.remainingS}
                etaMs={v.etaMs || Date.now()}
                profile={settings.profile}
                onProfile={(p) => update({ profile: p })}
                muted={settings.muted}
                onMute={() => {
                  unlockAudio();
                  update({ muted: !settings.muted });
                }}
                onReport={() => setShowReport(true)}
                onStop={nav.stop}
                onSettings={() => setShowSettings(true)}
                onHud={() => setHud(true)}
                isSim={nav.mode === 'sim'}
                simOpen={simOpen}
                onToggleSim={() => setSimOpen((s) => !s)}
              />
            </div>
          </div>
        </div>
      )}

      {navigating && v.arrived && (
        <div className="absolute inset-x-0 top-1/3 mx-auto w-fit">
          <div className="panel p-6 text-center">
            <div className="font-display text-4xl font-extrabold">🏁 Arrivato</div>
            <button className="btn-primary mt-4" onClick={nav.stop}>Chiudi</button>
          </div>
        </div>
      )}

      {/* ------------------------------- OVERLAY ------------------------------- */}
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
      {showSettings && <SettingsPanel settings={settings} update={update} status={nav.status} onClose={() => setShowSettings(false)} />}

      {!audioReady && (
        <div className="pointer-events-none absolute bottom-28 left-1/2 -translate-x-1/2 rounded-full bg-black/80 px-4 py-2 text-sm font-semibold text-white">
          Tocca lo schermo per attivare voce e allarmi
        </div>
      )}
      {toast && (
        <div className="absolute left-1/2 top-24 z-50 -translate-x-1/2 rounded-full bg-black px-5 py-3 font-display text-lg font-bold text-white">{toast}</div>
      )}
      {navigating && nav.wakeSupported && !nav.wakeActive && (
        <div className="pointer-events-none absolute right-2 top-2 rounded bg-black/70 px-2 py-1 text-xs text-white">schermo: blocco non attivo</div>
      )}
    </div>
  );
}
