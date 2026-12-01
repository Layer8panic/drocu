import { useEffect, useRef, useState } from 'react';
import maplibregl, { type GeoJSONSource } from 'maplibre-gl';
import type { LatLng, NavRoute } from '../types/navigation';
import { CATEGORY_LABEL, sourcesLabel } from '../adapters/sources';
import { ALERT_TONE, alertSvg } from './icons';
import { bboxOf } from '../engine/geoMath';
import LeafletView from './LeafletView';

/** OpenFreeMap: tile vettoriali gratuite, senza chiave, nitide a ogni zoom (HD). */
const mapStyle = (night: boolean) => `https://tiles.openfreemap.org/styles/${night ? 'dark' : 'liberty'}`;

const EMPTY_FC: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };

function routesGeoJson(routes: NavRoute[], activeId: string | null): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: routes.map((r) => ({
      type: 'Feature',
      properties: { id: r.id, active: r.id === activeId ? 1 : 0 },
      geometry: { type: 'LineString', coordinates: r.geometry.map((p) => [p.lng, p.lat]) },
    })),
  };
}

interface Props {
  routes: NavRoute[];
  activeRoute: NavRoute | null;
  vehicle: LatLng | null;
  headingDeg: number | null;
  speedKmh: number;
  follow: boolean;
  navigating: boolean;
  night: boolean;
  engine?: 'auto' | '3d' | 'simple';
  onSelectRoute: (id: string) => void;
  onUserPan: () => void;
}

export default function MapView(props: Props) {
  const { routes, activeRoute, vehicle, headingDeg, speedKmh, follow, navigating, night, onSelectRoute, onUserPan } = props;
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const loaded = useRef(false);
  const alertMarkers = useRef<maplibregl.Marker[]>([]);
  const chargerMarkers = useRef<maplibregl.Marker[]>([]);
  const vehicleMarker = useRef<maplibregl.Marker | null>(null);
  const handlers = useRef({ onSelectRoute, onUserPan });
  handlers.current = { onSelectRoute, onUserPan };
  const pending = useRef<() => void>(() => {});
  const [mapError, setMapError] = useState('');

  // creazione mappa
  useEffect(() => {
    if (!box.current || props.engine === 'simple') return;
    let m: maplibregl.Map;
    try {
      m = new maplibregl.Map({
      container: box.current,
      style: mapStyle(night),
      maxPitch: 70,
      center: [11.25, 43.78],
      zoom: 11,
      attributionControl: { compact: true },
      dragRotate: true,
      pitchWithRotate: true,
      });
    } catch (e) {
      // Senza WebGL (risparmio energetico, browser vecchi) l'app resta usabile senza mappa
      setMapError(e instanceof Error ? e.message : 'WebGL non disponibile');
      return;
    }
    map.current = m;
    // se in 10 s la mappa non è pronta (driver grafico lento o bloccato) passa a quella semplice
    const watchdog = props.engine === '3d' ? undefined : setTimeout(() => setMapError('timeout caricamento'), 10000);
    m.on('load', () => clearTimeout(watchdog));
    m.on('webglcontextlost', () => setMapError('contesto grafico perso'));
    const addLayers = () => {
      if (m.getSource('routes')) return;
      m.addSource('routes', { type: 'geojson', data: EMPTY_FC });
      // percorso sotto le etichette della mappa, così i nomi delle strade restano leggibili
      const before = m.getStyle().layers?.find((l: { type: string }) => l.type === 'symbol')?.id;
      m.addLayer({
        id: 'routes-alt',
        type: 'line',
        source: 'routes',
        filter: ['==', ['get', 'active'], 0],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#5B6472', 'line-width': 6, 'line-opacity': 0.9 },
      }, before);
      m.addLayer({
        id: 'routes-active-casing',
        type: 'line',
        source: 'routes',
        filter: ['==', ['get', 'active'], 1],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#3E8BFF', 'line-width': 18, 'line-opacity': 0.25, 'line-blur': 6 },
      }, before);
      m.addLayer({
        id: 'routes-active',
        type: 'line',
        source: 'routes',
        filter: ['==', ['get', 'active'], 1],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#3E8BFF', 'line-width': 7 },
      }, before);
      loaded.current = true;
      pending.current();
    };
    m.on('load', addLayers);
    m.on('style.load', addLayers);
    m.on('click', 'routes-alt', (e) => {
      const id = e.features?.[0]?.properties?.id as string | undefined;
      if (id) handlers.current.onSelectRoute(id);
    });
    m.on('dragstart', () => handlers.current.onUserPan());
    return () => {
      clearTimeout(watchdog);
      m.remove();
      map.current = null;
      loaded.current = false;
    };
  }, [props.engine]); // eslint-disable-line react-hooks/exhaustive-deps

  // tema giorno/notte (al primo render lo stile è già quello giusto)
  const firstTheme = useRef(true);
  useEffect(() => {
    const m = map.current;
    if (firstTheme.current) {
      firstTheme.current = false;
      return;
    }
    if (!m) return;
    loaded.current = false;
    m.setStyle(mapStyle(night));
  }, [night]);

  // percorsi + avvisi + colonnine
  useEffect(() => {
    const draw = () => {
      const m = map.current;
      if (!m || !loaded.current) return;
      (m.getSource('routes') as GeoJSONSource | undefined)?.setData(routesGeoJson(routes, activeRoute?.id ?? null));

      alertMarkers.current.forEach((mk) => mk.remove());
      alertMarkers.current = [];
      for (const a of activeRoute?.alerts ?? []) {
        const el = document.createElement('div');
        el.className = `alert-marker${a.sources.length > 1 ? ' multi' : ''}`;
        el.setAttribute('aria-label', CATEGORY_LABEL[a.category]);
        el.style.color = ALERT_TONE[a.category];
        el.innerHTML = alertSvg(a.category, 18);
        el.title = `${CATEGORY_LABEL[a.category]} · ${sourcesLabel(a.sources)} · ${a.confidenceScore}%`;
        const popup = new maplibregl.Popup({ offset: 18, closeButton: false }).setHTML(
          `<b>${CATEGORY_LABEL[a.category]}</b><br/>${sourcesLabel(a.sources)}<br/>Affidabilità ${a.confidenceScore}%` +
            (a.speedLimitKmh ? `<br/>Limite ${a.speedLimitKmh.car} km/h` : '') +
            (a.description ? `<br/><i>${a.description.replace(/[<>&]/g, '')}</i>` : ''),
        );
        alertMarkers.current.push(new maplibregl.Marker({ element: el }).setLngLat([a.coordinates.lng, a.coordinates.lat]).setPopup(popup).addTo(m));
      }

      chargerMarkers.current.forEach((mk) => mk.remove());
      chargerMarkers.current = [];
      for (const c of activeRoute?.ev?.chargers ?? []) {
        const el = document.createElement('div');
        el.className = 'charger-marker';
        el.textContent = 'kW';
        el.title = `${c.name}${c.powerKw ? ` · ${c.powerKw} kW` : ''}`;
        chargerMarkers.current.push(new maplibregl.Marker({ element: el }).setLngLat([c.coordinates.lng, c.coordinates.lat]).addTo(m));
      }
    };
    pending.current = draw;
    draw();
  }, [routes, activeRoute]);

  // inquadra i percorsi quando cambiano e non si sta navigando
  useEffect(() => {
    const m = map.current;
    if (!m || !routes.length || navigating) return;
    const bb = bboxOf(routes.flatMap((r) => [r.geometry[0], r.geometry[r.geometry.length - 1], r.geometry[Math.floor(r.geometry.length / 2)]]), 300);
    m.fitBounds([[bb.west, bb.south], [bb.east, bb.north]], { padding: { top: 120, bottom: Math.round(window.innerHeight * 0.5), left: 30, right: 30 }, duration: 800, bearing: 0, pitch: 0 });
  }, [routes.map((r) => r.id).join(','), navigating]); // eslint-disable-line react-hooks/exhaustive-deps

  // veicolo + follow
  useEffect(() => {
    const m = map.current;
    if (!m || !vehicle) return;
    if (!vehicleMarker.current) {
      const el = document.createElement('div');
      el.innerHTML =
        '<svg class="vehicle-marker" viewBox="0 0 44 44"><circle cx="22" cy="22" r="20" fill="#3E8BFF" fill-opacity="0.18"/><circle cx="22" cy="22" r="13" fill="#0E1014" stroke="#fff" stroke-width="2.5"/><path d="M22 12 L29 30 L22 26 L15 30 Z" fill="#3E8BFF"/></svg>';
      vehicleMarker.current = new maplibregl.Marker({ element: el, rotationAlignment: 'map', pitchAlignment: 'map' })
        .setLngLat([vehicle.lng, vehicle.lat])
        .addTo(m);
    }
    vehicleMarker.current.setLngLat([vehicle.lng, vehicle.lat]);
    vehicleMarker.current.setRotation(headingDeg ?? 0);
    if (follow) {
      // zoom che si adatta alla velocità: più veloce = più lontano
      const zoom = speedKmh > 100 ? 15 : speedKmh > 60 ? 16 : 17;
      m.easeTo({
        center: [vehicle.lng, vehicle.lat],
        bearing: navigating && headingDeg !== null ? headingDeg : m.getBearing(),
        pitch: navigating ? 60 : 0,
        zoom: navigating ? zoom : Math.max(m.getZoom(), 14),
        duration: 400,
        offset: navigating ? [0, 160] : [0, 0],
      });
    }
  }, [vehicle?.lat, vehicle?.lng, headingDeg, follow, navigating]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!vehicle && vehicleMarker.current) {
      vehicleMarker.current.remove();
      vehicleMarker.current = null;
    }
  }, [vehicle]);

  // senza WebGL si passa da soli alla mappa Leaflet (raster HD, nessun requisito grafico)
  if (mapError || props.engine === 'simple') return <LeafletView {...props} />;
  return <div ref={box} className="absolute inset-0" />;
}
