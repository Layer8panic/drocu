import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { LatLng, NavRoute } from '../types/navigation';
import { CATEGORY_COLOR, CATEGORY_GLYPH, CATEGORY_LABEL, sourcesLabel } from '../adapters/sources';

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
  onSelectRoute: (id: string) => void;
  onUserPan: () => void;
}

const tileUrl = (night: boolean) =>
  `https://{s}.basemaps.cartocdn.com/${night ? 'dark_all' : 'rastertiles/voyager'}/{z}/{x}/{y}{r}.png`;

const esc = (s: string) => s.replace(/[<>&"]/g, '');

export default function LeafletView({ routes, activeRoute, vehicle, headingDeg, speedKmh, follow, navigating, night, onSelectRoute, onUserPan }: Props) {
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
    const m = L.map(box.current, { zoomControl: false, attributionControl: true, zoomSnap: 0.25, inertia: true }).setView([43.78, 11.25], 11);
    tiles.current = L.tileLayer(tileUrl(night), {
      subdomains: 'abcd',
      maxZoom: 20,
      detectRetina: false,
      attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · © <a href="https://carto.com/attributions">CARTO</a>',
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
    tiles.current?.setUrl(tileUrl(night));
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
      if (active) L.polyline(pts, { color: '#0f172a', weight: 12, opacity: 1 }).addTo(rl);
      const line = L.polyline(pts, { color: active ? '#38bdf8' : '#94a3b8', weight: active ? 8 : 7, opacity: active ? 1 : 0.8 }).addTo(rl);
      if (!active) line.on('click', () => handlers.current.onSelectRoute(r.id));
    }
    for (const a of activeRoute?.alerts ?? []) {
      const icon = L.divIcon({
        className: '',
        html: `<div class="alert-marker${a.sources.length > 1 ? ' multi' : ''}" style="background:${CATEGORY_COLOR[a.category]}">${CATEGORY_GLYPH[a.category]}</div>`,
        iconSize: [30, 30],
        iconAnchor: [15, 15],
      });
      L.marker([a.coordinates.lat, a.coordinates.lng], { icon })
        .bindPopup(
          `<b>${CATEGORY_LABEL[a.category]}</b><br/>${sourcesLabel(a.sources)}<br/>Affidabilità ${a.confidenceScore}%` +
            (a.speedLimitKmh ? `<br/>Limite ${a.speedLimitKmh.car} km/h` : '') +
            (a.description ? `<br/><i>${esc(a.description)}</i>` : ''),
        )
        .addTo(al);
    }
    for (const c of activeRoute?.ev?.chargers ?? []) {
      const icon = L.divIcon({ className: '', html: '<div class="charger-marker">⚡</div>', iconSize: [22, 22], iconAnchor: [11, 11] });
      L.marker([c.coordinates.lat, c.coordinates.lng], { icon, title: c.name }).addTo(al);
    }
  }, [routes, activeRoute]);

  // inquadra i percorsi
  useEffect(() => {
    const m = map.current;
    if (!m || !routes.length || navigating) return;
    const b = L.latLngBounds(routes.flatMap((r) => r.geometry.map((p) => [p.lat, p.lng] as [number, number])));
    m.fitBounds(b, { paddingTopLeft: [40, 140], paddingBottomRight: [40, 260], animate: true });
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
    const html = `<svg class="vehicle-marker" viewBox="0 0 40 40" style="transform:rotate(${headingDeg ?? 0}deg)"><circle cx="20" cy="20" r="18" fill="#0ea5e9" fill-opacity="0.25"/><path d="M20 5 L31 33 L20 26 L9 33 Z" fill="#facc15" stroke="#000" stroke-width="2" stroke-linejoin="round"/></svg>`;
    const icon = L.divIcon({ className: '', html, iconSize: [34, 34], iconAnchor: [17, 17] });
    if (!vehicleMarker.current) vehicleMarker.current = L.marker([vehicle.lat, vehicle.lng], { icon, zIndexOffset: 1000, interactive: false }).addTo(m);
    else vehicleMarker.current.setLatLng([vehicle.lat, vehicle.lng]).setIcon(icon);
    if (follow) {
      const zoom = navigating ? (speedKmh > 100 ? 15 : speedKmh > 60 ? 16 : 17) : Math.max(m.getZoom(), 15);
      m.setView([vehicle.lat, vehicle.lng], zoom, { animate: true, duration: 0.4, easeLinearity: 1 } as L.ZoomPanOptions);
    }
  }, [vehicle?.lat, vehicle?.lng, headingDeg, follow, navigating]); // eslint-disable-line react-hooks/exhaustive-deps

  return <div ref={box} className="absolute inset-0 z-0" />;
}
