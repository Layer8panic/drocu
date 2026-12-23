import test from 'node:test';
import assert from 'node:assert/strict';
// @ts-expect-error script senza tipi
import { cameras, csv, dir, fuel, rings, zones, warnings } from '../scripts/build-data.mjs';

test('CSV del Ministero, nuovo e vecchio separatore', () => {
  const now = Date.UTC(2026, 11, 23);
  const a = 'Estrazione del 2026-12-22\nidImpianto|Gestore|Bandiera|Tipo Impianto|Nome Impianto|Indirizzo|Comune|Provincia|Latitudine|Longitudine\n3464|X|Q8|Autostradale|N|VIA ROMA 1 50100|FIRENZE|FI|43.77|11.25\n9|X|Eni|Stradale|N|VIA A|ROMA|RM|NULL|NULL';
  const p = 'Estrazione del 2026-12-22\nidImpianto|descCarburante|prezzo|isSelf|dtComu\n3464|Benzina|2.249|0|18/12/2026 20:00:06\n3464|Benzina|1.899|1|18/12/2026 20:00:04\n3464|Gasolio|1.7|1|01/10/2026 20:00:04\n9|Benzina|1.8|1|18/12/2026 20:00:04';
  const { cells, n } = fuel(csv(a), csv(p), now);
  assert.equal(n, 1);
  assert.deepEqual(cells['43_11'], [[4377000, 1125000, 'Q8', 'VIA ROMA 1, FIRENZE', 1, 1899, 0, 0, 0]]);
  assert.equal(csv(p.replaceAll('|', ';')).length, 4);
});

test('autovelox: relazioni, Tutor, nodi sciolti', () => {
  const node = (id: number, lat: number, lon: number, tags?: object) => ({ type: 'node', id, lat, lon, tags });
  const c = cameras([
    node(1, 43, 11, { highway: 'speed_camera', maxspeed: '90', direction: 'NE' }),
    node(2, 43, 11.1), node(3, 43.1, 11.1), node(4, 43.05, 11.1, { highway: 'speed_camera' }),
    { type: 'relation', id: 50, tags: { type: 'enforcement', enforcement: 'maxspeed', maxspeed: '70' }, members: [{ type: 'node', ref: 2, role: 'from' }, { type: 'node', ref: 3, role: 'to' }, { type: 'node', ref: 4, role: 'device' }] },
    { type: 'relation', id: 51, tags: { type: 'enforcement', enforcement: 'average_speed', maxspeed: '130' }, members: [{ type: 'node', ref: 2, role: 'from' }, { type: 'node', ref: 3, role: 'to' }] },
  ]);
  assert.deepEqual(c, [[0, 4305000, 1110000, 0, 70, 0], [1, 4300000, 1110000, -1, 130, 51], [2, 4310000, 1110000, -1, 130, 51], [0, 4300000, 1100000, 45, 90, 0]]);
  assert.equal(dir('forward'), -1);
});

test('ZTL: segmenti sparsi ricuciti in un anello', () => {
  const p = (lat: number, lon: number) => ({ lat, lon });
  const segs = [[p(0, 0), p(0, 1)], [p(1, 1), p(0, 1)], [p(1, 1), p(1, 0), p(0, 0)]];
  assert.equal(rings(segs).length, 1);
  const z = zones([{ type: 'relation', tags: { name: 'Centro' }, members: segs.map((geometry) => ({ type: 'way', role: 'outer', geometry })) }]);
  assert.equal(z[0][0], 'Centro');
  assert.equal(z[0][2].length, 8);
});

test('allerte: solo le zone in allerta, col rischio più alto', () => {
  const none = 'Assenza di fenomeni significativi prevedibili / NESSUNA ALLERTA';
  const geometry = { type: 'Polygon', coordinates: [[[11, 43], [12, 43], [12, 44], [11, 43]]] };
  const p = { 'Per rischio temporali': 'Ordinaria / ALLERTA GIALLA', 'Per rischio idrogeologico': 'Moderata / ALLERTA ARANCIONE', 'Per rischio idraulico': none, 'Nome zona': 'A' };
  const w = warnings({ features: [{ properties: p, geometry }, { properties: { ...p, 'Per rischio temporali': none, 'Per rischio idrogeologico': none }, geometry }] });
  assert.equal(w.length, 1);
  assert.deepEqual(w[0].slice(0, 3), [2, 'frane e allagamenti', 'A']);
});
