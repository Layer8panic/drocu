import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AlertCategory, AppSettings, GeoPosition, LatLng, NavMode, NavRoute, RouteAlert, RouteStep, SimState, SnapResult, TutorSession,
} from '../types/navigation';
import {
  AnnouncementPlanner, TutorTracker, alertsAhead, findTutorSections, projectAlertsOnRoute, speedLimitAt,
} from '../engine/alertEngine';
import { bearing, haversine, pointAlong, snapToRoute } from '../engine/geoMath';
import { planRoutes, loadSpeedLimits, refreshAllAlerts, refreshRouteAlerts, type StatusMap } from '../adapters';
import { addReport, removeReport } from '../adapters/localReportsAdapter';
import { computePaceNotes, speechFor, type PaceNote } from '../engine/paceNotes';
import { DEMO_END, DEMO_START } from '../data/demoRoute';
import { OverspeedAlarm, SpeechQueue, alertSpeech, beep, unlockAudio } from '../services/speechAndAudio';
import { ScreenWakeLock } from '../services/wakeLock';
import { routeWeather, type WeatherPoint } from '../services/weather';
import { computeInsights, findCurves, type Insight } from '../engine/insights';
import { fetchServiceAreas } from '../adapters/overpassAdapter';

export interface NavView {
  position: GeoPosition | null;
  snapped: SnapResult | null;
  alongM: number;
  speedKmh: number;
  limitKmh: number | null;
  overspeed: boolean;
  nextStep: RouteStep | null;
  distToStepM: number;
  upcoming: RouteAlert[];
  tutor: TutorSession | null;
  remainingM: number;
  remainingS: number;
  etaMs: number;
  arrived: boolean;
  offRoute: boolean;
  insights: Insight[];
  paceNote: (PaceNote & { distanceM: number }) | null;
  /** segnalazione tua appena superata: "è ancora lì?" */
  askReport: RouteAlert | null;
  rainNow: boolean;
}

const EMPTY_VIEW: NavView = {
  position: null, snapped: null, alongM: 0, speedKmh: 0, limitKmh: null, overspeed: false, nextStep: null,
  distToStepM: 0, upcoming: [], tutor: null, remainingM: 0, remainingS: 0, etaMs: 0, arrived: false, offRoute: false, insights: [], paceNote: null, askReport: null, rainNow: false,
};

export type GpsState = 'off' | 'searching' | 'ok' | 'lost' | 'denied' | 'unavailable' | 'unsupported';

export interface Destination {
  label: string;
  coordinates: LatLng;
}

export interface ParkedCar {
  coordinates: LatLng;
  time: number;
  label: string;
}

const PARK_KEY = 'drocu.parked.v1';
export function loadParked(): ParkedCar | null {
  try {
    const p = JSON.parse(localStorage.getItem(PARK_KEY) ?? 'null') as ParkedCar | null;
    return p && Date.now() - p.time < 3 * 24 * 3600_000 ? p : null;
  } catch {
    return null;
  }
}

const LOOKAHEAD_M = 2500;

export function useNavigationSession(settings: AppSettings) {
  const [routes, setRoutes] = useState<NavRoute[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [planning, setPlanning] = useState(false);
  const [status, setStatus] = useState<StatusMap>({});
  const [warnings, setWarnings] = useState<string[]>([]);
  const [mode, setMode] = useState<NavMode>('idle');
  const [view, setView] = useState<NavView>(EMPTY_VIEW);
  const [gps, setGps] = useState<GpsState>('off');
  const [gpsMessage, setGpsMessage] = useState<string>('');
  const [lastFix, setLastFix] = useState<GeoPosition | null>(null);
  const [destination, setDestination] = useState<Destination | null>(null);
  const [sim, setSimState] = useState<SimState>({ playing: false, playback: 1, targetSpeedKmh: 50, followLimit: true, overLimitKmh: 0 });
  const [wakeActive, setWakeActive] = useState(false);
  const [weather, setWeather] = useState<WeatherPoint[]>([]);
  const [parked, setParked] = useState<ParkedCar | null>(loadParked);

  const activeRoute = useMemo(() => routes.find((r) => r.id === activeId) ?? null, [routes, activeId]);

  // ---- riferimenti "caldi" usati nel loop (niente re-render a ogni fix) ----
  const routeRef = useRef<NavRoute | null>(null);
  const settingsRef = useRef(settings);
  const simRef = useRef(sim);
  const modeRef = useRef<NavMode>('idle');
  const destRef = useRef<Destination | null>(null);
  routeRef.current = activeRoute;
  settingsRef.current = settings;
  simRef.current = sim;
  modeRef.current = mode;
  destRef.current = destination;

  const planner = useRef(new AnnouncementPlanner());
  const tutorTracker = useRef(new TutorTracker());
  const alarm = useRef(new OverspeedAlarm());
  const speech = useRef<SpeechQueue | null>(null);
  if (!speech.current) speech.current = new SpeechQueue();
  const wake = useRef(new ScreenWakeLock());
  const lastSeg = useRef<number | undefined>(undefined);
  const offRouteCount = useRef(0);
  const lastReroute = useRef(0);
  const saidSteps = useRef(new Set<string>());
  const tutorWasActive = useRef(false);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    speech.current!.setVoice(settings.voiceURI);
  }, [settings.voiceURI]);

  useEffect(() => {
    speech.current!.muted = settings.muted;
    speech.current!.rate = settings.voiceRate;
    if (settings.muted) speech.current!.clear();
  }, [settings.muted, settings.voiceRate]);

  const tutorSections = useMemo(() => (activeRoute ? findTutorSections(activeRoute.alerts) : []), [activeRoute]);
  const tutorSectionsRef = useRef(tutorSections);
  tutorSectionsRef.current = tutorSections;
  const curves = useMemo(() => (activeRoute ? findCurves(activeRoute) : []), [activeRoute?.id, activeRoute?.speedLimits]); // eslint-disable-line react-hooks/exhaustive-deps
  const curvesRef = useRef(curves);
  curvesRef.current = curves;
  const weatherRef = useRef(weather);
  weatherRef.current = weather;
  const servicesRef = useRef<{ alongM: number; name: string }[]>([]);
  const paceNotes = useMemo(() => (activeRoute && settings.rallyMode ? computePaceNotes(activeRoute) : []), [activeRoute?.id, settings.rallyMode]); // eslint-disable-line react-hooks/exhaustive-deps
  const paceRef = useRef(paceNotes);
  paceRef.current = paceNotes;
  const saidNotes = useRef(new Set<string>());
  const askedReports = useRef(new Set<string>());
  const drivingSince = useRef<number | null>(null);
  const saidInsights = useRef(new Set<string>());

  /* ------------------------------------------------------------------ */
  /* Pianificazione                                                      */
  /* ------------------------------------------------------------------ */

  const applyPlan = useCallback((list: NavRoute[], keepMode = false) => {
    setRoutes(list);
    setActiveId(list[0]?.id ?? null);
    planner.current.reset();
    tutorTracker.current.reset();
    saidSteps.current.clear();
    lastSeg.current = undefined;
    if (!keepMode) setView(EMPTY_VIEW);
  }, []);

  const plan = useCallback(
    async (from: LatLng, to: Destination, keepMode = false, demo = false) => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setPlanning(true);
      setDestination(to);
      try {
        const res = await planRoutes(from, to.coordinates, settingsRef.current, ctrl.signal, { demo });
        if (ctrl.signal.aborted) return;
        setStatus(res.status);
        setWarnings(res.warnings);
        applyPlan(res.routes, keepMode);
        // fonti lente (Overpass, TomTom, HERE): completa in background senza bloccare
        const slow = Object.values(res.status).some((st) => st?.state === 'error' && /lento/.test(st.message ?? ''));
        if (slow && !demo) {
          refreshAllAlerts(res.routes, settingsRef.current, ctrl.signal)
            .then((upd) => {
              if (ctrl.signal.aborted) return;
              const byId = new Map(upd.routes.map((r) => [r.id, r]));
              setRoutes((list) => list.map((x) => (byId.has(x.id) ? { ...x, alerts: byId.get(x.id)!.alerts } : x)));
              setStatus((s) => ({ ...s, ...upd.status }));
            })
            .catch(() => {});
        }
      } finally {
        if (!ctrl.signal.aborted) setPlanning(false);
      }
    },
    [applyPlan],
  );

  const planDemo = useCallback(() => plan(DEMO_START, { label: 'Barberino di Mugello (demo)', coordinates: DEMO_END }, false, true), [plan]);

  /** Posizione attuale (fix recente o richiesta singola). */
  const currentPosition = useCallback(
    () =>
      new Promise<LatLng | null>((resolve) => {
        if (lastFix && Date.now() - lastFix.timestamp < 60_000) return resolve(lastFix);
        if (!('geolocation' in navigator)) return resolve(null);
        navigator.geolocation.getCurrentPosition(
          (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
          () => resolve(null),
          { enableHighAccuracy: true, timeout: 8000, maximumAge: 30_000 },
        );
      }),
    [lastFix],
  );

  const clearRoutes = useCallback(() => {
    abortRef.current?.abort();
    setPlanning(false);
    setRoutes([]);
    setActiveId(null);
    setDestination(null);
    setWarnings([]);
  }, []);

  const selectRoute = useCallback((id: string) => {
    setActiveId(id);
    planner.current.reset();
    tutorTracker.current.reset();
  }, []);

  // limiti reali OSM per il percorso selezionato, in background
  useEffect(() => {
    if (!activeRoute || activeRoute.isDemo || activeRoute.speedLimits.some((s) => s.source === 'osm')) return;
    const ctrl = new AbortController();
    loadSpeedLimits(activeRoute, settingsRef.current, ctrl.signal)
      .then((r) => {
        if (ctrl.signal.aborted) return;
        setRoutes((list) => list.map((x) => (x.id === r.id ? { ...x, speedLimits: r.speedLimits } : x)));
        setStatus((s) => ({ ...s, osm: { id: 'osm', state: 'live', message: 'Limiti di velocità OSM caricati', count: s.osm?.count } }));
      })
      .catch(() => {
        setStatus((s) => ({ ...s, osm: { id: 'osm', state: s.osm?.state === 'live' ? 'live' : 'error', message: 'Limiti OSM non disponibili: uso le stime per tipo di strada' } }));
      });
    return () => ctrl.abort();
  }, [activeRoute?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // aggiornamento avvisi ogni 3 minuti durante la guida reale
  useEffect(() => {
    if (mode === 'idle' || !activeRoute || activeRoute.isDemo) return;
    const t = setInterval(async () => {
      const r = routeRef.current;
      if (!r) return;
      try {
        const res = await refreshRouteAlerts(r, settingsRef.current);
        setRoutes((list) => list.map((x) => (x.id === r.id ? { ...x, alerts: res.route.alerts } : x)));
        setStatus((s) => ({ ...s, ...res.status }));
      } catch {
        /* si riprova al giro dopo */
      }
    }, 60_000);
    return () => clearInterval(t);
  }, [mode, activeRoute?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // meteo reale lungo il percorso selezionato, aggiornato ogni 15 minuti
  useEffect(() => {
    setWeather([]);
    if (!activeRoute || !settingsRef.current.enabledSources.meteo) return;
    const ctrl = new AbortController();
    const load = () =>
      routeWeather(activeRoute, Date.now(), ctrl.signal)
        .then((w) => {
          if (ctrl.signal.aborted) return;
          setWeather(w);
          setStatus((s) => ({ ...s, meteo: { id: 'meteo', state: 'live', count: w.length } }));
        })
        .catch(() => setStatus((s) => ({ ...s, meteo: { id: 'meteo', state: 'error', message: 'Meteo non raggiungibile' } })));
    void load();
    const t = setInterval(load, 15 * 60_000);
    return () => {
      ctrl.abort();
      clearInterval(t);
    };
  }, [activeRoute?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // aree di servizio reali (per il consiglio di pausa), solo quando si parte
  useEffect(() => {
    servicesRef.current = [];
    if (mode === 'idle' || !activeRoute || activeRoute.isDemo || activeRoute.distanceM < 40_000) return;
    const ctrl = new AbortController();
    fetchServiceAreas(activeRoute, { settings: settingsRef.current, signal: ctrl.signal })
      .then((list) => {
        servicesRef.current = list
          .map((s) => {
            const snap = snapToRoute(s.coordinates, activeRoute.geometry, activeRoute.cumulative);
            return snap && snap.offRouteM < 600 ? { alongM: snap.distanceAlongM, name: s.name } : null;
          })
          .filter((x): x is { alongM: number; name: string } => !!x)
          .sort((a, b) => a.alongM - b.alongM);
      })
      .catch(() => {});
    return () => ctrl.abort();
  }, [mode, activeRoute?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ------------------------------------------------------------------ */
  /* Elaborazione di una posizione (GPS o simulata)                      */
  /* ------------------------------------------------------------------ */

  const reroute = useCallback(
    async (from: LatLng) => {
      const dest = destRef.current;
      if (!dest || Date.now() - lastReroute.current < 15_000) return;
      lastReroute.current = Date.now();
      speech.current!.say({ key: 'reroute', text: 'Ricalcolo il percorso', priority: 10 });
      await plan(from, dest, true);
    },
    [plan],
  );

  const process = useCallback(
    (pos: GeoPosition, nowMs: number, simulated: boolean) => {
      const route = routeRef.current;
      const s = settingsRef.current;
      if (!route) {
        setView((v) => ({ ...v, position: pos, speedKmh: pos.speedKmh }));
        return;
      }
      const snap = snapToRoute(pos, route.geometry, route.cumulative, lastSeg.current);
      if (!snap) return;
      lastSeg.current = snap.segmentIndex;

      // fuori percorso: 3 fix consecutivi oltre soglia (e precisione accettabile)
      const off = !simulated && snap.offRouteM > s.offRouteThresholdM && pos.accuracyM < s.offRouteThresholdM * 2;
      offRouteCount.current = off ? offRouteCount.current + 1 : 0;
      if (offRouteCount.current >= 3) {
        offRouteCount.current = 0;
        void reroute(pos);
      }

      const along = snap.distanceAlongM;
      // pioggia adesso, dove sei (Open-Meteo)
      const wxNow = weatherRef.current.reduce<WeatherPoint | null>((b, w) => (!b || Math.abs(w.alongM - along) < Math.abs(b.alongM - along) ? w : b), null);
      const rainNow = !!wxNow && (wxNow.precipMm > 0.2 || wxNow.hazard === 'rain' || wxNow.hazard === 'heavy_rain' || wxNow.hazard === 'thunder' || wxNow.hazard === 'snow');
      let limit = speedLimitAt(route, along, s.profile);
      const cls = route.speedLimits.find((x) => along >= x.fromM && along < x.toM)?.roadClass;
      if (limit !== null && s.profile !== 'truck') {
        // regole del Codice della Strada che le mappe non conoscono
        if (s.rainLimits && rainNow) limit = Math.min(limit, cls === 'motorway' ? 110 : cls === 'trunk' ? 90 : limit);
        if (s.newDriver) limit = Math.min(limit, cls === 'motorway' ? 100 : cls === 'trunk' ? 90 : limit);
      }
      const overspeed = alarm.current.check(pos.speedKmh, limit, s.speedToleranceKmh, s.muted);

      const now = Date.now();
      const live = route.alerts.filter((a) => !a.expiresAt || a.expiresAt > now);
      for (const ann of planner.current.next(live, along, s.announceDistancesM)) {
        if (!s.muted) beep('alert', 0.18);
        speech.current!.say(alertSpeech(ann.alert, ann.distanceM, s.profile));
      }

      // Tutor
      const tutor = tutorTracker.current.update(tutorSectionsRef.current, along, nowMs, s.profile);
      if (tutor && !tutorWasActive.current) {
        if (!s.muted) beep('tutor');
        speech.current!.say({ key: `tutor-in-${tutor.sectionId}`, text: `Sei nel tratto Tutor. Limite ${tutor.limitKmh}`, priority: 8 });
      }
      if (!tutor && tutorWasActive.current) {
        speech.current!.say({ key: 'tutor-out', text: 'Fine del tratto Tutor', priority: 5 });
      }
      tutorWasActive.current = !!tutor;
      if (tutor?.overLimit && tutor.elapsedS > 20) {
        const req = tutor.requiredKmh !== null ? `. Per rientrare tieni al massimo ${Math.max(0, Math.floor(tutor.requiredKmh))}` : '';
        speech.current!.say({ key: `tutor-over-${tutor.sectionId}`, text: `Media Tutor ${Math.round(tutor.averageKmh)}, sopra il limite${req}`, priority: 9 });
      }

      // prossima manovra + annuncio a 500 e 100 m
      const nextStep = route.steps.find((st) => st.distanceAlongM > along + 8) ?? null;
      const distToStepM = nextStep ? nextStep.distanceAlongM - along : 0;
      if (nextStep && nextStep.type !== 'continue') {
        for (const t of [500, 100]) {
          const key = `${nextStep.distanceAlongM}:${t}`;
          if (distToStepM <= t && distToStepM > t / 4 && !saidSteps.current.has(key)) {
            saidSteps.current.add(key);
            speech.current!.say({
              key: `step-${key}`,
              text: t === 500 ? `Tra ${Math.round(distToStepM / 50) * 50} metri, ${nextStep.instruction}` : nextStep.instruction,
              priority: 6,
            });
          }
        }
      }

      const remainingM = Math.max(0, route.distanceM - along);
      const totalS = route.durationS + route.trafficDelayS;
      const remainingS = route.distanceM > 0 ? (totalS * remainingM) / route.distanceM : 0;
      const arrived = remainingM < 30;
      if (arrived && !saidSteps.current.has('arrived')) {
        saidSteps.current.add('arrived');
        speech.current!.say({ key: 'arrived', text: 'Sei arrivato a destinazione', priority: 10 });
      }

      // copilota rally: legge le curve in anticipo (circa 5 secondi prima)
      let paceNote: NavView['paceNote'] = null;
      if (s.rallyMode && paceRef.current.length) {
        const notes = paceRef.current;
        const idx = notes.findIndex((n) => n.alongM > along - 5);
        if (idx >= 0) {
          const n = notes[idx];
          const d = n.alongM - along;
          if (d < 500) paceNote = { ...n, distanceM: Math.max(0, d) };
          const lead = Math.max(70, (pos.speedKmh / 3.6) * 5.5);
          if (d <= lead && !saidNotes.current.has(n.id)) {
            const sp = speechFor(notes, idx);
            sp.ids.forEach((id) => saidNotes.current.add(id));
            speech.current!.say({ key: `pace-${n.id}`, text: sp.text, priority: 8 });
          }
        }
      }

      // segnalazione tua appena superata: chiedi se c'è ancora
      const askReport =
        route.alerts.find(
          (a) => a.sources.includes('user') && !askedReports.current.has(a.id) && along - a.distanceAlongM > 40 && along - a.distanceAlongM < 400,
        ) ?? null;

      const wx = weatherRef.current;
      const nearWx = wx.reduce<WeatherPoint | null>((b, w) => (!b || Math.abs(w.alongM - along) < Math.abs(b.alongM - along) ? w : b), null);
      const insights = computeInsights({
        route,
        alongM: along,
        speedKmh: pos.speedKmh,
        headingDeg: snap.routeBearingDeg,
        position: pos,
        profile: s.profile,
        nowMs: Date.now(),
        drivingSinceMs: simulated ? null : drivingSince.current,
        curves: curvesRef.current,
        weather: wx,
        services: servicesRef.current,
        weatherHasCloud: !!nearWx && nearWx.code >= 3,
      });
      for (const ins of insights) {
        if (ins.speech && !saidInsights.current.has(ins.id)) {
          saidInsights.current.add(ins.id);
          speech.current!.say({ key: `ins-${ins.id}`, text: ins.speech, priority: ins.severity === 3 ? 9 : 6 });
        }
      }

      // auto parcheggiata: si salva da sola all'arrivo (solo guida reale)
      if (arrived && !simulated && !saidSteps.current.has('parked')) {
        saidSteps.current.add('parked');
        const p: ParkedCar = { coordinates: { lat: pos.lat, lng: pos.lng }, time: Date.now(), label: destRef.current?.label ?? 'Destinazione' };
        try {
          localStorage.setItem(PARK_KEY, JSON.stringify(p));
        } catch {
          /* niente storage */
        }
        setParked(p);
      }

      setView({
        paceNote,
        askReport,
        rainNow,
        insights,
        position: pos,
        snapped: snap,
        alongM: along,
        speedKmh: pos.speedKmh,
        limitKmh: limit,
        overspeed,
        nextStep,
        distToStepM,
        upcoming: alertsAhead(live, along, LOOKAHEAD_M),
        tutor,
        remainingM,
        remainingS,
        etaMs: Date.now() + remainingS * 1000,
        arrived,
        offRoute: off,
      });
    },
    [reroute],
  );

  /* ------------------------------------------------------------------ */
  /* GPS reale                                                           */
  /* ------------------------------------------------------------------ */

  const watchId = useRef<number | null>(null);
  const lastGpsPos = useRef<GeoPosition | null>(null);
  const lostTimer = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopGps = useCallback(() => {
    if (watchId.current !== null) navigator.geolocation.clearWatch(watchId.current);
    watchId.current = null;
    if (lostTimer.current) clearInterval(lostTimer.current);
    lostTimer.current = null;
  }, []);

  const startGpsWatch = useCallback(
    (navigate: boolean) => {
      if (!('geolocation' in navigator)) {
        setGps('unsupported');
        setGpsMessage('Questo browser non supporta la geolocalizzazione.');
        return;
      }
      stopGps();
      setGps('searching');
      setGpsMessage('Cerco il segnale GPS…');
      watchId.current = navigator.geolocation.watchPosition(
        (p) => {
          const prev = lastGpsPos.current;
          const here = { lat: p.coords.latitude, lng: p.coords.longitude };
          let speedKmh = p.coords.speed !== null && p.coords.speed >= 0 ? p.coords.speed * 3.6 : 0;
          let heading = p.coords.heading !== null && !Number.isNaN(p.coords.heading) ? p.coords.heading : null;
          if (prev) {
            const dt = (p.timestamp - prev.timestamp) / 1000;
            const d = haversine(prev, here);
            if (p.coords.speed === null && dt > 0.5) speedKmh = (d / dt) * 3.6;
            if (heading === null && d > 3) heading = bearing(prev, here);
          }
          const pos: GeoPosition = { ...here, speedKmh, headingDeg: heading, accuracyM: p.coords.accuracy, timestamp: p.timestamp };
          lastGpsPos.current = pos;
          setLastFix(pos);
          setGps('ok');
          setGpsMessage(`Precisione ±${Math.round(p.coords.accuracy)} m`);
          if (navigate && modeRef.current === 'gps') process(pos, Date.now(), false);
        },
        (err) => {
          if (err.code === err.PERMISSION_DENIED) {
            setGps('denied');
            setGpsMessage('Permesso posizione negato. Abilitalo nelle impostazioni del browser per questo sito.');
            stopGps();
          } else if (err.code === err.POSITION_UNAVAILABLE) {
            setGps('unavailable');
            setGpsMessage('Posizione non disponibile. Controlla che il GPS sia attivo.');
          } else {
            setGps('lost');
            setGpsMessage('Segnale GPS debole, continuo a cercare…');
          }
        },
        { enableHighAccuracy: true, maximumAge: 1000, timeout: 15000 },
      );
      lostTimer.current = setInterval(() => {
        const last = lastGpsPos.current;
        if (last && Date.now() - last.timestamp > 10_000) {
          setGps('lost');
          setGpsMessage('Segnale GPS perso (galleria?). Mantengo l’ultima posizione.');
        }
      }, 3000);
    },
    [process, stopGps],
  );

  /* ------------------------------------------------------------------ */
  /* Simulatore                                                          */
  /* ------------------------------------------------------------------ */

  const simAlong = useRef(0);
  const simSpeed = useRef(0); // m/s
  const simClock = useRef(0);

  useEffect(() => {
    if (mode !== 'sim' || !sim.playing) return;
    let last = performance.now();
    const t = setInterval(() => {
      const route = routeRef.current;
      if (!route) return;
      const nowPerf = performance.now();
      const dtReal = Math.min(0.5, (nowPerf - last) / 1000);
      last = nowPerf;
      const st = simRef.current;
      const dt = dtReal * st.playback;
      const s = settingsRef.current;
      let target = st.targetSpeedKmh;
      if (st.followLimit) {
        // anticipa il limite dei prossimi 300 m, come farebbe un guidatore prudente
        const l = Math.min(
          speedLimitAt(route, simAlong.current, s.profile) ?? 50,
          speedLimitAt(route, simAlong.current + 300, s.profile) ?? 50,
        );
        target = l + st.overLimitKmh;
      }
      const targetMs = Math.max(0, target / 3.6);
      const acc = targetMs > simSpeed.current ? 2.5 : -3.5;
      simSpeed.current += acc * dt;
      if ((acc > 0 && simSpeed.current > targetMs) || (acc < 0 && simSpeed.current < targetMs)) simSpeed.current = targetMs;
      simAlong.current = Math.min(route.distanceM, simAlong.current + simSpeed.current * dt);
      simClock.current += dt * 1000;
      const { point, bearingDeg } = pointAlong(route.geometry, route.cumulative, simAlong.current);
      process(
        { ...point, speedKmh: simSpeed.current * 3.6, headingDeg: bearingDeg, accuracyM: 3, timestamp: Date.now() },
        simClock.current,
        true,
      );
      if (simAlong.current >= route.distanceM - 1) setSimState((x) => ({ ...x, playing: false }));
    }, 200);
    return () => clearInterval(t);
  }, [mode, sim.playing, process]);

  /* ------------------------------------------------------------------ */
  /* Avvio / stop                                                        */
  /* ------------------------------------------------------------------ */

  const enableWake = useCallback(async () => setWakeActive(await wake.current.enable()), []);

  const startGps = useCallback(() => {
    unlockAudio();
    setMode('gps');
    modeRef.current = 'gps';
    planner.current.reset();
    tutorTracker.current.reset();
    startGpsWatch(true);
    drivingSince.current = Date.now();
    saidInsights.current.clear();
    saidNotes.current.clear();
    void enableWake();
  }, [startGpsWatch, enableWake]);

  const startSim = useCallback(() => {
    unlockAudio();
    stopGps();
    setMode('sim');
    modeRef.current = 'sim';
    simAlong.current = 0;
    simSpeed.current = 0;
    simClock.current = 0;
    planner.current.reset();
    tutorTracker.current.reset();
    saidSteps.current.clear();
    saidInsights.current.clear();
    saidNotes.current.clear();
    setSimState((x) => ({ ...x, playing: true }));
    void enableWake();
  }, [stopGps, enableWake]);

  const stop = useCallback(() => {
    stopGps();
    setMode('idle');
    modeRef.current = 'idle';
    setSimState((x) => ({ ...x, playing: false }));
    speech.current!.clear();
    void wake.current.disable().then(() => setWakeActive(false));
    setView(EMPTY_VIEW);
  }, [stopGps]);

  const setSim = useCallback((p: Partial<SimState>) => setSimState((x) => ({ ...x, ...p })), []);

  /** Posizione GPS passiva per centrare la mappa e pianificare (senza navigare). */
  const locate = useCallback(() => startGpsWatch(false), [startGpsWatch]);

  useEffect(() => () => stopGps(), [stopGps]);

  /* ------------------------------------------------------------------ */
  /* Segnalazioni                                                        */
  /* ------------------------------------------------------------------ */

  const injectAlerts = useCallback((alerts: RouteAlert[]) => {
    const r = routeRef.current;
    if (!r || !alerts.length) return;
    setRoutes((list) =>
      list.map((x) => (x.id === r.id ? { ...x, alerts: [...x.alerts, ...alerts].sort((a, b) => a.distanceAlongM - b.distanceAlongM) } : x)),
    );
  }, []);

  /** Tasto rapido "+": segnala nel punto in cui ti trovi, salvato in localStorage. */
  const quickReport = useCallback(
    (category: AlertCategory) => {
      const pos = view.position ?? lastFix;
      if (!pos) return false;
      const r = routeRef.current;
      const heading = view.snapped?.routeBearingDeg ?? pos.headingDeg ?? undefined;
      const rep = addReport(category, { lat: pos.lat, lng: pos.lng }, heading ?? undefined, view.limitKmh ?? undefined);
      if (r) injectAlerts(projectAlertsOnRoute([rep], r, { corridorM: 80, maxHeadingToRouteDeg: 90 }));
      speech.current!.say({ key: `rep-${rep.id}`, text: 'Segnalazione salvata. Grazie', priority: 4 });
      return true;
    },
    [view.position, view.snapped, view.limitKmh, lastFix, injectAlerts],
  );

  /** Toglie una tua segnalazione (dal telefono e dal percorso). */
  const removeMyReport = useCallback((id: string) => {
    removeReport(id);
    askedReports.current.add(id);
    setRoutes((list) => list.map((x) => ({ ...x, alerts: x.alerts.filter((a) => a.id !== id) })));
  }, []);

  const answerAsk = useCallback(
    (id: string, stillThere: boolean) => {
      askedReports.current.add(id);
      if (!stillThere) removeMyReport(id);
      setView((v) => ({ ...v, askReport: null }));
    },
    [removeMyReport],
  );

  /** Condivide l'orario di arrivo con il foglio di condivisione di iOS. */
  const shareEta = useCallback(async () => {
    const dest = destRef.current;
    const eta = new Date(view.etaMs || Date.now()).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
    const pos = view.position;
    const text = `Arrivo a ${dest?.label ?? 'destinazione'} verso le ${eta}.` + (pos ? ` Sono qui: https://maps.apple.com/?ll=${pos.lat.toFixed(5)},${pos.lng.toFixed(5)}` : '');
    try {
      if (navigator.share) await navigator.share({ title: 'Il mio arrivo', text });
      else await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }, [view.etaMs, view.position]);

  /** Simulatore: crea un autovelox mobile 700 m davanti all'auto (Waze + Coyote). */
  const injectTestAlert = useCallback(() => {
    const r = routeRef.current;
    if (!r) return;
    const along = Math.min(r.distanceM - 50, view.alongM + 700);
    const { point, bearingDeg } = pointAlong(r.geometry, r.cumulative, along);
    const id = `test-${Date.now().toString(36)}`;
    injectAlerts([
      {
        id,
        category: 'mobile_camera',
        coordinates: point,
        headingDeg: bearingDeg,
        speedLimitKmh: { car: speedLimitAt(r, along, 'car') ?? 90, truck: speedLimitAt(r, along, 'truck') ?? 70 },
        sources: ['waze', 'coyote'],
        confidenceScore: 88,
        updatedAt: Date.now(),
        expiresAt: Date.now() + 2 * 3600_000,
        description: 'Avviso di test',
        distanceAlongM: along,
        offsetM: 0,
      },
    ]);
  }, [view.alongM, injectAlerts]);

  return {
    routes, activeRoute, selectRoute, clearRoutes, plan, planDemo, planning, status, warnings, destination, currentPosition,
    mode, view, startGps, startSim, stop, locate, gps, gpsMessage, lastFix,
    sim, setSim, injectTestAlert, quickReport, wakeActive, wakeSupported: wake.current.supported,
    removeMyReport, answerAsk, shareEta, paceNotes,
    weather, parked, clearParked: () => {
      try {
        localStorage.removeItem(PARK_KEY);
      } catch {
        /* niente */
      }
      setParked(null);
    },
  };
}

export type NavigationSession = ReturnType<typeof useNavigationSession>;
