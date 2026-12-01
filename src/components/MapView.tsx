import { useEffect, useRef, useState } from 'react';
import maplibregl, { type StyleSpecification, type GeoJSONSource } from 'maplibre-gl';
import type { LatLng, NavRoute } from '../types/navigation';
import { CATEGORY_COLOR, CATEGORY_GLYPH, CATEGORY_LABEL, sourcesLabel } from '../adapters/sources';
import { bboxOf } from '../engine/geoMath';
import LeafletView from './LeafletView';

function rasterStyle(night: boolean): StyleSpecification {
  const flavor = night ? 'dark_all' : 'rastertiles/voyager';
  return {
    version: 8,
    sources: {
      base: {
        type: 'raster',
        tiles: ['a', 'b', 'c', 'd'].map((s) => `https://${s}.basemaps.cartocdn.com/${flavor}/{z}/{x}/{y}@2x.png`),
        tileSize: 256,
        maxzoom: 19,
        attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · © <a href="https://carto.com/attributions">CARTO</a>',
      },
    },
    layers: [{ id: 'base', type: 'raster', source: 'base' }],
  };
}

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
      style: rasterStyle(night),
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
      m.addLayer({
        id: 'routes-alt',
        type: 'line',
        source: 'routes',
        filter: ['==', ['get', 'active'], 0],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#94a3b8', 'line-width': 7, 'line-opacity': 0.8 },
      });
      m.addLayer({
        id: 'routes-active-casing',
        type: 'line',
        source: 'routes',
        filter: ['==', ['get', 'active'], 1],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#0f172a', 'line-width': 12 },
      });
      m.addLayer({
        id: 'routes-active',
        type: 'line',
        source: 'routes',
        filter: ['==', ['get', 'active'], 1],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#38bdf8', 'line-width': 8 },
      });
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
    m.setStyle(rasterStyle(night));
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
        el.style.background = CATEGORY_COLOR[a.category];
        el.textContent = CATEGORY_GLYPH[a.category];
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
        el.textContent = '⚡';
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
    m.fitBounds([[bb.west, bb.south], [bb.east, bb.north]], { padding: { top: 140, bottom: 260, left: 40, right: 40 }, duration: 800, bearing: 0, pitch: 0 });
  }, [routes.map((r) => r.id).join(','), navigating]); // eslint-disable-line react-hooks/exhaustive-deps

  // veicolo + follow
  useEffect(() => {
    const m = map.current;
    if (!m || !vehicle) return;
    if (!vehicleMarker.current) {
      const el = document.createElement('div');
      el.innerHTML =
        '<svg class="vehicle-marker" viewBox="0 0 40 40"><circle cx="20" cy="20" r="18" fill="#0ea5e9" fill-opacity="0.25"/><path d="M20 5 L31 33 L20 26 L9 33 Z" fill="#facc15" stroke="#000" stroke-width="2" stroke-linejoin="round"/></svg>';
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
        pitch: navigating ? 50 : 0,
        zoom: navigating ? zoom : Math.max(m.getZoom(), 14),
        duration: 400,
        offset: navigating ? [0, 120] : [0, 0],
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
