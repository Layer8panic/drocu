import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { LatLng, NavRoute } from '../types/navigation';
import { CATEGORY_LABEL, sourcesLabel } from '../adapters/sources';
import { ALERT_TONE, alertSvg } from './icons';

/**
 * Mappa di riserva senza WebGL (Leaflet, tile raster retina @2x).
 * Si attiva da sola quando MapLibre non riesce a partire sul dispositivo.
 */
interface Props {
  routes: NavRoute[];
  activeRoute: NavRoute | null;
  vehicle: LatLng | null;
  headingDeg: number | null;
  speedKmh: number;
  follow: boolean;
  navigating: boolean;
  night: boolean;
  alongM?: number;
  distToStepM?: number;
  parked?: LatLng | null;
  walking?: boolean;
  engine?: 'auto' | '3d' | 'simple';
  onSelectRoute: (id: string) => void;
  onUserPan: () => void;
}

// tile OpenStreetMap standard (gratuite, senza chiave). Di notte la mappa viene scurita via CSS.
const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

const esc = (s: string) => s.replace(/[<>&"]/g, '');

export default function LeafletView(props: Props) {
  const { routes, activeRoute, vehicle, headingDeg, speedKmh, follow, navigating, night, onSelectRoute, onUserPan } = props;
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const tiles = useRef<L.TileLayer | null>(null);
  const routeLayer = useRef<L.LayerGroup | null>(null);
  const alertLayer = useRef<L.LayerGroup | null>(null);
  const vehicleMarker = useRef<L.Marker | null>(null);
  const handlers = useRef({ onSelectRoute, onUserPan });
  handlers.current = { onSelectRoute, onUserPan };

  useEffect(() => {
    if (!box.current) return;
    const m = L.map(box.current, { zoomControl: false, attributionControl: false, zoomSnap: 0, inertia: true }).setView([43.78, 11.25], 11);
    tiles.current = L.tileLayer(TILE_URL, {
      maxZoom: 19,
      className: 'osm-tiles',
      attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(m);
    routeLayer.current = L.layerGroup().addTo(m);
    alertLayer.current = L.layerGroup().addTo(m);
    m.on('dragstart', () => handlers.current.onUserPan());
    map.current = m;
    // il contenitore può cambiare dimensione (rotazione schermo)
    const ro = new ResizeObserver(() => m.invalidateSize());
    ro.observe(box.current);
    return () => {
      ro.disconnect();
      m.remove();
      map.current = null;
      vehicleMarker.current = null;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    box.current?.classList.toggle('map-night', night);
  }, [night]);

  // percorsi e avvisi
  useEffect(() => {
    const rl = routeLayer.current;
    const al = alertLayer.current;
    if (!rl || !al) return;
    rl.clearLayers();
    al.clearLayers();
    const ordered = [...routes].sort((a) => (a.id === activeRoute?.id ? 1 : -1));
    for (const r of ordered) {
      const pts = r.geometry.map((p) => [p.lat, p.lng] as [number, number]);
      const active = r.id === activeRoute?.id;
      if (active) L.polyline(pts, { color: '#3E8BFF', weight: 16, opacity: 0.22 }).addTo(rl);
      const line = L.polyline(pts, { color: active ? '#3E8BFF' : '#5B6472', weight: active ? 7 : 6, opacity: 0.95 }).addTo(rl);
      if (!active) line.on('click', () => handlers.current.onSelectRoute(r.id));
    }
    for (const a of activeRoute?.alerts ?? []) {
      const icon = L.divIcon({
        className: '',
        html: `<div class="alert-marker${a.sources.length > 1 ? ' multi' : ''}" style="color:${ALERT_TONE[a.category]}">${alertSvg(a.category, 18)}</div>`,
        iconSize: [32, 32],
        iconAnchor: [16, 16],
      });
      L.marker([a.coordinates.lat, a.coordinates.lng], { icon, title: CATEGORY_LABEL[a.category], alt: CATEGORY_LABEL[a.category] })
        .bindPopup(
          `<b>${CATEGORY_LABEL[a.category]}</b><br/>${sourcesLabel(a.sources)}<br/>Affidabilità ${a.confidenceScore}%` +
            (a.speedLimitKmh ? `<br/>Limite ${a.speedLimitKmh.car} km/h` : '') +
            (a.description ? `<br/><i>${esc(a.description)}</i>` : ''),
        )
        .addTo(al);
    }
    for (const c of activeRoute?.ev?.chargers ?? []) {
      const icon = L.divIcon({ className: '', html: '<div class="charger-marker">kW</div>', iconSize: [26, 26], iconAnchor: [13, 13] });
      L.marker([c.coordinates.lat, c.coordinates.lng], { icon, title: c.name }).addTo(al);
    }
  }, [routes, activeRoute]);

  // auto parcheggiata sempre visibile
  const parkedMarker = useRef<L.Marker | null>(null);
  useEffect(() => {
    const m = map.current;
    parkedMarker.current?.remove();
    parkedMarker.current = null;
    if (!m || !props.parked) return;
    const icon = L.divIcon({ className: '', html: '<svg width="34" height="34" viewBox="0 0 34 34"><circle cx="17" cy="17" r="15" fill="#0E1014" stroke="#3E8BFF" stroke-width="2.5"/><path d="M10 20v-3.5l2-4.5h10l2 4.5V20" fill="none" stroke="#fff" stroke-width="2" stroke-linejoin="round"/><path d="M9 20h16v2.5H9z" fill="#fff"/></svg>', iconSize: [34, 34], iconAnchor: [17, 17] });
    parkedMarker.current = L.marker([props.parked.lat, props.parked.lng], { icon, title: 'La tua auto', alt: 'La tua auto parcheggiata' }).addTo(m);
  }, [props.parked?.lat, props.parked?.lng]); // eslint-disable-line react-hooks/exhaustive-deps

  // inquadra i percorsi
  useEffect(() => {
    const m = map.current;
    if (!m || !routes.length || navigating) return;
    const b = L.latLngBounds(routes.flatMap((r) => r.geometry.map((p) => [p.lat, p.lng] as [number, number])));
    m.fitBounds(b, { paddingTopLeft: [30, 120], paddingBottomRight: [30, Math.round(window.innerHeight * 0.5)], animate: true });
  }, [routes.map((r) => r.id).join(','), navigating]); // eslint-disable-line react-hooks/exhaustive-deps

  // veicolo + inseguimento fluido
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    if (!vehicle) {
      vehicleMarker.current?.remove();
      vehicleMarker.current = null;
      return;
    }
    const html = `<svg class="vehicle-marker" viewBox="0 0 44 44" style="transform:rotate(${headingDeg ?? 0}deg)"><circle cx="22" cy="22" r="20" fill="#3E8BFF" fill-opacity="0.18"/><circle cx="22" cy="22" r="13" fill="#0E1014" stroke="#fff" stroke-width="2.5"/><path d="M22 12 L29 30 L22 26 L15 30 Z" fill="#3E8BFF"/></svg>`;
    const icon = L.divIcon({ className: '', html, iconSize: [44, 44], iconAnchor: [22, 22] });
    if (!vehicleMarker.current) vehicleMarker.current = L.marker([vehicle.lat, vehicle.lng], { icon, zIndexOffset: 1000, interactive: false }).addTo(m);
    else vehicleMarker.current.setLatLng([vehicle.lat, vehicle.lng]).setIcon(icon);
    if (follow) {
      const d = props.distToStepM ?? Infinity;
      let zoom = props.walking ? 18 : Math.min(17.6, Math.max(15, 17.6 - Math.max(0, speedKmh - 20) * 0.028));
      if (!props.walking && d < 300) zoom = Math.max(zoom, 17);
      if (!navigating) zoom = Math.max(m.getZoom(), 15);
      // in navigazione l'auto sta nel terzo basso dello schermo: si vede più strada davanti
      const shift = navigating ? m.getSize().y * 0.22 : 0;
      const center = m.unproject(m.project([vehicle.lat, vehicle.lng], zoom).subtract([0, shift]), zoom);
      m.setView(center, zoom, { animate: true, duration: 0.4, easeLinearity: 1 } as L.ZoomPanOptions);
    }
  }, [vehicle?.lat, vehicle?.lng, headingDeg, follow, navigating]); // eslint-disable-line react-hooks/exhaustive-deps

  return <div ref={box} className="absolute inset-0 z-0" />;
}
