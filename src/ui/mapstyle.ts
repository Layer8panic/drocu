import type { StyleSpecification, LayerSpecification, ExpressionSpecification } from 'maplibre-gl';

/** Stile disegnato per chi guida: strade gerarchiche e nomi leggibili, tutto il resto sta zitto. */
const DAY = {
  bg: '#e9ece8', wood: '#d5dfcf', park: '#d3e3cb', water: '#a9c9dc', built: '#e0e2de', house: '#d3d5d0', houseTop: '#dcded9',
  casing: '#b9bfba', minor: '#ffffff', main: '#ffffff', big: '#cfe0f5', moto: '#9fcfb4', motoCase: '#4d9a72', bigCase: '#7ea2cf', tunnel: '#dfe3df',
  text: '#2b3331', halo: '#ffffff', place: '#121716', waterText: '#3f6c86', rail: '#b4b9b5', border: '#9aa39e',
};
const NIGHT: typeof DAY = {
  bg: '#0f1415', wood: '#121b17', park: '#14201a', water: '#0b2030', built: '#141a1b', house: '#1d2526', houseTop: '#242e2f',
  casing: '#080b0c', minor: '#2c3638', main: '#3f4c4e', big: '#33547f', moto: '#1f6b49', motoCase: '#0a2a1c', bigCase: '#0c1a2c', tunnel: '#1b2223',
  text: '#c9d2cf', halo: '#0b0f10', place: '#eef2f0', waterText: '#5f8ba3', rail: '#2a3233', border: '#4b5755',
};

const w = (...s: number[]): ExpressionSpecification => ['interpolate', ['exponential', 1.5], ['zoom'], ...s] as unknown as ExpressionSpecification;
const cls = (...c: string[]): ExpressionSpecification => ['match', ['get', 'class'], c, true, false] as unknown as ExpressionSpecification;
const all = (...x: unknown[]): ExpressionSpecification => ['all', ...x] as unknown as ExpressionSpecification;
const line: ExpressionSpecification = ['match', ['geometry-type'], ['LineString', 'MultiLineString'], true, false] as unknown as ExpressionSpecification;
const NAME = ['coalesce', ['get', 'name:it'], ['get', 'name']] as unknown as ExpressionSpecification;

export function mapStyle(night: boolean): StyleSpecification {
  const c = night ? NIGHT : DAY;
  const src = { source: 'omt' };
  const kinds: [id: string, classes: string[], color: string, edge: string, width: number[], min: number][] = [
    ['service', ['service', 'track'], c.minor, c.casing, [14, 0.6, 18, 9], 14],
    ['minor', ['minor', 'busway'], c.minor, c.casing, [12.5, 0.6, 15, 4, 18, 18], 12.5],
    ['tertiary', ['tertiary'], c.main, c.casing, [10, 0.6, 15, 6, 18, 22], 10],
    ['secondary', ['secondary'], c.main, c.casing, [8.5, 0.6, 15, 7.5, 18, 26], 8.5],
    ['primary', ['primary'], c.big, c.bigCase, [7, 0.7, 15, 9, 18, 30], 7],
    ['trunk', ['trunk'], c.big, c.bigCase, [6, 0.8, 15, 10, 18, 32], 6],
    ['motorway', ['motorway'], c.moto, c.motoCase, [5, 0.9, 15, 11, 18, 34], 5],
  ];
  const roads = kinds.flatMap<LayerSpecification>(([id, classes, color, edge, width, min]) => {
    const base = { ...src, 'source-layer': 'transportation', minzoom: min, filter: all(line, cls(...classes)), layout: { 'line-cap': 'round', 'line-join': 'round' } } as const;
    const wide = (add: number) => w(...width.map((v, i) => (i % 2 ? v + add : v)));
    return [
      { id: `${id}-edge`, type: 'line', ...base, paint: { 'line-color': edge, 'line-width': wide(id === 'service' || id === 'minor' ? 1 : 2), 'line-opacity': ['match', ['get', 'brunnel'], 'tunnel', 0.35, 1] as unknown as ExpressionSpecification } },
      { id, type: 'line', ...base, paint: { 'line-color': ['match', ['get', 'brunnel'], 'tunnel', c.tunnel, color] as unknown as ExpressionSpecification, 'line-width': w(...width) } },
    ] as LayerSpecification[];
  });
  // tutti i bordi sotto, poi tutte le strade: gli incroci restano puliti
  const edges = roads.filter((l) => l.id.endsWith('-edge')), fills = roads.filter((l) => !l.id.endsWith('-edge'));
  const font = ['Noto Sans Regular'], bold = ['Noto Sans Bold'];
  const halo = { 'text-color': c.text, 'text-halo-color': c.halo, 'text-halo-width': 1.6 };

  return {
    version: 8,
    glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    sources: { omt: { type: 'vector', url: 'https://tiles.openfreemap.org/planet', attribution: '© OpenStreetMap, OpenMapTiles, OpenFreeMap' } },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': c.bg } },
      { id: 'built', type: 'fill', ...src, 'source-layer': 'landuse', filter: cls('residential', 'commercial', 'industrial', 'retail', 'suburb', 'neighbourhood'), paint: { 'fill-color': c.built } },
      { id: 'wood', type: 'fill', ...src, 'source-layer': 'landcover', filter: cls('wood', 'grass', 'farmland', 'wetland'), paint: { 'fill-color': c.wood, 'fill-opacity': ['match', ['get', 'class'], 'wood', 1, 0.45] as unknown as ExpressionSpecification } },
      { id: 'park', type: 'fill', ...src, 'source-layer': 'park', minzoom: 9, paint: { 'fill-color': c.park, 'fill-opacity': 0.5 } },
      { id: 'water', type: 'fill', ...src, 'source-layer': 'water', filter: ['!=', ['get', 'brunnel'], 'tunnel'] as unknown as ExpressionSpecification, paint: { 'fill-color': c.water } },
      { id: 'river', type: 'line', ...src, 'source-layer': 'waterway', minzoom: 9, paint: { 'line-color': c.water, 'line-width': w(9, 0.5, 14, 2, 18, 8) } },
      { id: 'border', type: 'line', ...src, 'source-layer': 'boundary', filter: ['<=', ['get', 'admin_level'], 4] as unknown as ExpressionSpecification, paint: { 'line-color': c.border, 'line-width': 1, 'line-dasharray': [3, 3], 'line-opacity': 0.6 } },
      { id: 'rail', type: 'line', ...src, 'source-layer': 'transportation', minzoom: 12, filter: all(line, cls('rail', 'transit')), paint: { 'line-color': c.rail, 'line-width': w(12, 0.6, 18, 4), 'line-dasharray': [4, 2] } },
      ...edges,
      ...fills,
      { id: 'ferry', type: 'line', ...src, 'source-layer': 'transportation', filter: all(line, cls('ferry')), paint: { 'line-color': c.waterText, 'line-width': 1.2, 'line-dasharray': [3, 3] } },
      {
        id: 'houses', type: 'fill-extrusion', ...src, 'source-layer': 'building', minzoom: 15,
        paint: { 'fill-extrusion-color': c.house, 'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], 15, 0, 16, ['*', 0.7, ['coalesce', ['get', 'render_height'], 6]]] as unknown as ExpressionSpecification, 'fill-extrusion-base': 0, 'fill-extrusion-opacity': 0.75 },
      },
      { id: 'river-name', type: 'symbol', ...src, 'source-layer': 'waterway', minzoom: 13, layout: { 'symbol-placement': 'line', 'text-field': NAME, 'text-font': font, 'text-size': 12 }, paint: { 'text-color': c.waterText, 'text-halo-color': c.halo, 'text-halo-width': 1 } },
      { id: 'road-name', type: 'symbol', ...src, 'source-layer': 'transportation_name', minzoom: 13, filter: cls('minor', 'service', 'tertiary', 'secondary', 'primary', 'trunk'), layout: { 'symbol-placement': 'line', 'text-field': NAME, 'text-font': font, 'text-size': ['interpolate', ['linear'], ['zoom'], 13, 11, 17, 15] as unknown as ExpressionSpecification, 'text-max-angle': 32, 'symbol-spacing': 320 }, paint: halo },
      {
        id: 'road-ref', type: 'symbol', ...src, 'source-layer': 'transportation_name', minzoom: 8, filter: all(['has', 'ref'], ['<=', ['length', ['get', 'ref']], 6], cls('motorway', 'trunk', 'primary', 'secondary')),
        layout: { 'symbol-placement': ['step', ['zoom'], 'point', 11, 'line'] as never, 'symbol-spacing': 420, 'text-field': ['get', 'ref'] as unknown as ExpressionSpecification, 'text-font': bold, 'text-size': 12, 'text-rotation-alignment': 'viewport', 'icon-image': ['concat', 'shield-', ['match', ['get', 'class'], 'motorway', 'green', 'blue']] as unknown as ExpressionSpecification, 'icon-text-fit': 'both', 'icon-text-fit-padding': [2, 5, 2, 5], 'icon-rotation-alignment': 'viewport' },
        paint: { 'text-color': '#ffffff' },
      },
      { id: 'place-small', type: 'symbol', ...src, 'source-layer': 'place', minzoom: 11, filter: cls('village', 'hamlet', 'suburb', 'neighbourhood'), layout: { 'text-field': NAME, 'text-font': font, 'text-size': 13, 'text-max-width': 8 }, paint: halo },
      { id: 'place-town', type: 'symbol', ...src, 'source-layer': 'place', minzoom: 8, maxzoom: 15, filter: cls('town'), layout: { 'text-field': NAME, 'text-font': font, 'text-size': 15 }, paint: { ...halo, 'text-color': c.place } },
      { id: 'place-city', type: 'symbol', ...src, 'source-layer': 'place', maxzoom: 14, filter: cls('city'), layout: { 'text-field': NAME, 'text-font': bold, 'text-size': ['interpolate', ['linear'], ['zoom'], 5, 12, 11, 20] as unknown as ExpressionSpecification }, paint: { ...halo, 'text-color': c.place } },
    ],
  };
}
