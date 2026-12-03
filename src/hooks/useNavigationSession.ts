import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AlertCategory, AppSettings, RoadAlert, GeoPosition, LatLng, NavMode, NavRoute, RouteAlert, RouteStep, SimState, SnapResult, TutorSession,
} from '../types/navigation';
import {
  AnnouncementPlanner, TutorTracker, alertsAhead, findTutorSections, limitFor, onlyFresh, projectAlertsOnRoute, speedLimitAt,
} from '../engine/alertEngine';
import { bearing, haversine, pointAlong, snapToRoute } from '../engine/geoMath';
import { planRoutes, loadSpeedLimits, refreshAllAlerts, refreshRouteAlerts, type StatusMap } from '../adapters';
import { addReport, filterHidden, hideAlert, removeReport } from '../adapters/localReportsAdapter';
import { computePaceNotes, speechFor, type PaceNote } from '../engine/paceNotes';
import { DEMO_END, DEMO_START } from '../data/demoRoute';
import { CATEGORY_LABEL } from '../adapters/sources';
import { OverspeedAlarm, SpeechQueue, alertSpeech, beep, unlockAudio } from '../services/speechAndAudio';
import { ScreenWakeLock } from '../services/wakeLock';
import { routeWeather, type WeatherPoint } from '../services/weather';
import { computeInsights, findCurves, type Insight } from '../engine/insights';
import { fetchAround, fetchServiceAreas, type AroundData } from '../adapters/overpassAdapter';
import { alertsAhead as freeAlertsAhead, matchRoad, type AheadAlert, type FreeTutor } from '../engine/freeDrive';
import { loadReports } from '../adapters/localReportsAdapter';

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

export interface FreeView {
  active: boolean;
  speedKmh: number;
  limitKmh: number | null;
  overspeed: boolean;
  roadName?: string;
  ahead: AheadAlert[];
  tutor: { averageKmh: number; limitKmh: number; remainingM: number | null; overLimit: boolean } | null;
  loading: boolean;
  ask: RoadAlert | null;
  updatedAt: number | null;
}

const FREE_IDLE: FreeView = { active: false, speedKmh: 0, limitKmh: null, overspeed: false, ahead: [], tutor: null, loading: false, ask: null, updatedAt: null };

/** Segnalazioni temporanee: dopo averle passate si chiede se ci sono ancora. */
const ASK_CATEGORIES = new Set(['mobile_camera', 'police_check', 'accident', 'hazard', 'roadwork', 'congestion']);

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
  const [alertsUpdatedAt, setAlertsUpdatedAt] = useState<number | null>(null);
  const [free, setFree] = useState<FreeView>(FREE_IDLE);
  const [compass, setCompass] = useState<number | null>(null);
  const around = useRef<AroundData | null>(null);
  const aroundLoading = useRef(false);
  const freeSaid = useRef(new Set<string>());
  const odo = useRef(0);
  const freeTutor = useRef<FreeTutor | null>(null);
  const freeActive = useRef(false);
  const freeNear = useRef(new Map<string, RoadAlert>());
  const stillSince = useRef<number | null>(null);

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
  const lastAlong = useRef(0);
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
    async (from: LatLng, to: Destination, keepMode = false, demo = false, mode: 'car' | 'foot' = 'car') => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setPlanning(true);
      setDestination(to);
      try {
        const res = await planRoutes(from, to.coordinates, settingsRef.current, ctrl.signal, { demo, mode });
        if (ctrl.signal.aborted) return;
        setStatus(res.status);
        setWarnings(res.warnings);
        applyPlan(res.routes, keepMode);
        setAlertsUpdatedAt(Date.now());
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
        // avvisa a voce delle segnalazioni nuove ancora davanti a te
        const known = new Set(r.alerts.map((a) => a.id));
        const along = lastAlong.current;
        const fresh = res.route.alerts.filter((a) => ASK_CATEGORIES.has(a.category) && !known.has(a.id) && a.distanceAlongM > along);
        if (fresh.length) {
          const f = fresh[0];
          speech.current!.say({ key: `new-${f.id}`, text: `Nuova segnalazione sul percorso: ${CATEGORY_LABEL[f.category].toLowerCase()} tra ${Math.max(1, Math.round((f.distanceAlongM - along) / 1000))} chilometri`, priority: 6 });
        }
        setRoutes((list) => list.map((x) => (x.id === r.id ? { ...x, alerts: res.route.alerts } : x)));
        setStatus((s) => ({ ...s, ...res.status }));
        setAlertsUpdatedAt(Date.now());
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
      await plan(from, dest, true, false, routeRef.current?.travelMode ?? 'car');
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
      lastAlong.current = along;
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
      const foot = route.travelMode === 'foot';
      if (foot) limit = null;
      const overspeed = foot ? false : alarm.current.check(pos.speedKmh, limit, s.speedToleranceKmh, s.muted);

      const now = Date.now();
      const live = foot ? [] : route.alerts.filter((a) => !a.expiresAt || a.expiresAt > now);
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
      if (!foot && s.rallyMode && paceRef.current.length) {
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
          (a) =>
            (a.sources.includes('user') || ASK_CATEGORIES.has(a.category)) &&
            !askedReports.current.has(a.id) &&
            along - a.distanceAlongM > 40 &&
            along - a.distanceAlongM < 400,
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
      if (foot) insights.length = 0;
      for (const ins of insights) {
        if (ins.speech && !saidInsights.current.has(ins.id)) {
          saidInsights.current.add(ins.id);
          speech.current!.say({ key: `ins-${ins.id}`, text: ins.speech, priority: ins.severity === 3 ? 9 : 6 });
        }
      }

      // auto parcheggiata: si salva da sola all'arrivo (solo guida reale)
      if (arrived && !simulated && !foot && !saidSteps.current.has('parked')) {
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
  /* Guida libera (senza destinazione)                                   */
  /* ------------------------------------------------------------------ */

  const processFree = useCallback((pos: GeoPosition, prev: GeoPosition | null) => {
    const s = settingsRef.current;
    if (prev && pos.accuracyM < 50) odo.current += haversine(prev, pos);

    // si attiva da solo quando ti muovi, si spegne dopo 5 minuti fermo
    if (pos.speedKmh > 8) {
      freeActive.current = true;
      stillSince.current = null;
    } else if (freeActive.current) {
      stillSince.current = stillSince.current ?? Date.now();
      if (Date.now() - stillSince.current > 5 * 60_000) freeActive.current = false;
    }
    if (!freeActive.current) {
      setFree((f) => (f.active ? FREE_IDLE : f));
      return;
    }

    // dati attorno a te: si ricaricano ogni 1,2 km o ogni 2 minuti (segnalazioni sempre fresche)
    const a = around.current;
    if (!aroundLoading.current && (!a || haversine(a.center, pos) > 1200 || Date.now() - a.fetchedAt > 60_000)) {
      aroundLoading.current = true;
      setFree((f) => ({ ...f, loading: !a }));
      fetchAround({ lat: pos.lat, lng: pos.lng }, 4000, { settings: s })
        .then((d) => {
          // annuncia le segnalazioni comparse con l'ultimo aggiornamento
          const known = new Set(around.current?.alerts.map((x) => x.id) ?? []);
          if (around.current) {
            const fresh = d.alerts.filter((x) => ASK_CATEGORIES.has(x.category) && !known.has(x.id) && haversine(pos, x.coordinates) < 3000);
            if (fresh.length) speech.current!.say({ key: `new-${fresh[0].id}`, text: `Nuova segnalazione: ${CATEGORY_LABEL[fresh[0].category].toLowerCase()} in zona`, priority: 6 });
          }
          around.current = d;
          setStatus((st) => ({ ...st, osm: { id: 'osm', state: 'live', count: d.alerts.length, message: 'Dati attorno a te aggiornati' } }));
        })
        .catch(() => setStatus((st) => ({ ...st, osm: { id: 'osm', state: 'error', message: 'OpenStreetMap non raggiungibile, riprovo' } })))
        .finally(() => {
          aroundLoading.current = false;
        });
    }
    const data = around.current;
    const heading = pos.headingDeg;
    const match = data ? matchRoad(pos, heading, data.segments, s.profile) : { limitKmh: null };
    let limit = match.limitKmh;
    if (limit !== null && s.newDriver && s.profile !== 'truck') {
      limit = Math.min(limit, match.roadClass === 'motorway' ? 100 : match.roadClass === 'trunk' ? 90 : limit);
    }
    const overspeed = alarm.current.check(pos.speedKmh, limit, s.speedToleranceKmh, s.muted);
    const all = onlyFresh(filterHidden([...(data?.alerts ?? []), ...loadReports()]));
    const ahead = freeAlertsAhead(pos, heading, all, data?.segments ?? [], match);
    // ricorda gli avvisi visti davanti: quando li hai superati, chiedi se c'erano ancora
    for (const x of ahead) if (x.distanceM < 120) freeNear.current.set(x.alert.id, x.alert);
    let ask: RoadAlert | null = null;
    for (const [id, al] of freeNear.current) {
      if (askedReports.current.has(id)) {
        freeNear.current.delete(id);
        continue;
      }
      const d = haversine(pos, al.coordinates);
      if (d > 60 && !ahead.some((x) => x.alert.id === id) && (al.sources.includes('user') || ASK_CATEGORIES.has(al.category))) {
        ask = al;
        break;
      }
      if (d > 2000) freeNear.current.delete(id);
    }

    // annunci a 800 / 400 / 150 m, una volta per soglia
    for (const { alert, distanceM } of ahead) {
      const reached = [...s.announceDistancesM].sort((x, y) => x - y).find((t) => distanceM <= t);
      if (reached === undefined) continue;
      const key = `${alert.id}:${reached}`;
      if (freeSaid.current.has(key)) continue;
      for (const t of s.announceDistancesM) if (t >= reached) freeSaid.current.add(`${alert.id}:${t}`);
      if (!s.muted) beep('alert', 0.18);
      speech.current!.say(alertSpeech({ ...alert, distanceAlongM: 0, offsetM: 0 }, distanceM, s.profile));
    }

    // Tutor senza percorso: parte al portale d'ingresso, misura con l'odometro GPS
    const start = ahead.find((x) => x.alert.category === 'tutor_start' && x.distanceM < 35);
    if (start && !freeTutor.current) {
      const end = all.find((x) => x.category === 'tutor_end' && x.tutorSectionId && x.tutorSectionId === start.alert.tutorSectionId);
      freeTutor.current = {
        sectionId: start.alert.tutorSectionId ?? start.alert.id,
        startTime: Date.now(),
        startOdo: odo.current,
        limitKmh: limitFor(start.alert.speedLimitKmh, s.profile) ?? limit ?? 130,
        end: end?.coordinates,
      };
      speech.current!.say({ key: `ftutor-${start.alert.id}`, text: `Sei nel tratto Tutor. Limite ${freeTutor.current.limitKmh}`, priority: 8 });
    }
    let tutor: FreeView['tutor'] = null;
    const ft = freeTutor.current;
    if (ft) {
      const traveled = odo.current - ft.startOdo;
      const elapsed = (Date.now() - ft.startTime) / 1000;
      const remainingM = ft.end ? haversine(pos, ft.end) : null;
      if ((remainingM !== null && remainingM < 40) || traveled > 40_000) {
        freeTutor.current = null;
        speech.current!.say({ key: `ftutor-end-${ft.sectionId}`, text: 'Fine del tratto Tutor', priority: 5 });
      } else {
        const averageKmh = elapsed > 3 ? (traveled / elapsed) * 3.6 : 0;
        tutor = { averageKmh, limitKmh: ft.limitKmh, remainingM, overLimit: averageKmh > ft.limitKmh };
      }
    }

    setFree({ active: true, speedKmh: pos.speedKmh, limitKmh: limit, overspeed, roadName: match.roadName, ahead, tutor, loading: !data, ask, updatedAt: data?.fetchedAt ?? null });
  }, []);

  const stopFree = useCallback(() => {
    freeActive.current = false;
    stillSince.current = null;
    setFree(FREE_IDLE);
  }, []);

  /** Bussola dell'iPhone: orienta la freccia anche da fermo. Va chiesta dopo un tocco. */
  const enableCompass = useCallback(async () => {
    type DOE = typeof DeviceOrientationEvent & { requestPermission?: () => Promise<'granted' | 'denied'> };
    const D = (window as unknown as { DeviceOrientationEvent?: DOE }).DeviceOrientationEvent;
    if (!D) return;
    try {
      if (D.requestPermission && (await D.requestPermission()) !== 'granted') return;
    } catch {
      return;
    }
    let last = 0;
    window.addEventListener('deviceorientation', (e) => {
      const ev = e as DeviceOrientationEvent & { webkitCompassHeading?: number };
      const h = ev.webkitCompassHeading ?? (ev.absolute && ev.alpha !== null ? (360 - ev.alpha) % 360 : null);
      if (h === null || h === undefined || Date.now() - last < 250) return;
      last = Date.now();
      setCompass(Math.round(h));
    });
  }, []);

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
          else if (modeRef.current === 'idle') processFree(pos, prev);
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
    [process, processFree, stopGps],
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

  /** "Non c'è più": le tue si cancellano, quelle delle altre fonti si nascondono su questo telefono. */
  const dismissAlert = useCallback(
    (a: Pick<RouteAlert, 'id' | 'category' | 'sources'>) => {
      if (a.sources.includes('user')) removeMyReport(a.id);
      else hideAlert(a.id, a.category);
      askedReports.current.add(a.id);
      setRoutes((list) => list.map((x) => ({ ...x, alerts: x.alerts.filter((y) => y.id !== a.id) })));
      setView((v) => ({ ...v, askReport: null, upcoming: v.upcoming.filter((y) => y.id !== a.id) }));
      setFree((f) => ({ ...f, ahead: f.ahead.filter((y) => y.alert.id !== a.id), ask: f.ask?.id === a.id ? null : f.ask }));
    },
    [removeMyReport],
  );

  const answerAsk = useCallback(
    (a: Pick<RouteAlert, 'id' | 'category' | 'sources'>, stillThere: boolean) => {
      askedReports.current.add(a.id);
      if (!stillThere) dismissAlert(a);
      setView((v) => ({ ...v, askReport: null }));
      setFree((f) => ({ ...f, ask: null }));
    },
    [dismissAlert],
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
    removeMyReport, answerAsk, dismissAlert, shareEta, alertsUpdatedAt, paceNotes, free, stopFree, compass, enableCompass,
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
