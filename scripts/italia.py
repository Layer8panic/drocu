"""Dall'estratto OpenStreetMap dell'Italia ricava i dati che Drocu si porta dietro. Uso: italia.py estratto.pbf cartella
  strade/<i>_<j>.bin   strade con limite e senso unico, riquadri da 0,1° x 0,14°
  vie/<comune>.bin     vie e numeri civici di un comune
  luoghi.bin           comuni, paesi e frazioni
  nomi.txt             nomi da far dire alla voce, i più usati davanti (non si pubblica)
Tutti i .bin sono JSON compressi con gzip."""
import collections, gzip, json, math, os, re, sys
import numpy as np, osmium, shapely

src, out = sys.argv[1:3]
LA, LO = 0.1, 0.14
ROADS = {'motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street'}
WEIGHT = {'motorway': 40, 'trunk': 30, 'primary': 25, 'secondary': 15, 'tertiary': 8, 'unclassified': 2, 'residential': 1, 'living_street': 1}
PLACES = {'city': 5, 'town': 4, 'village': 3, 'suburb': 2, 'hamlet': 1}
e5 = lambda x: int(round(x * 1e5))


def save(path, data):
    path = f'{out}/{path}'
    os.makedirs(os.path.dirname(path), exist_ok=True)
    b = gzip.compress(json.dumps(data, ensure_ascii=False, separators=(',', ':')).encode(), 9, mtime=0)
    with open(path, 'wb') as f:
        f.write(b)
    return len(b)


tiles = collections.defaultdict(list)
street_name, street_pt = [], []
addr, addr_pt = [], []
places, comuni, prov = [], [], []
say = collections.Counter()
wkb = osmium.geom.WKBFactory()
batch = []


def flush():
    if not batch:
        return
    lines = shapely.simplify(np.array([shapely.LineString(p) for _, p in batch], dtype=object), 0.00002)
    for (tags, _), l in zip(batch, lines):
        c = [(e5(y), e5(x)) for x, y in l.coords]
        flat = [*c[0]]
        for a, b in zip(c, c[1:]):
            flat += [b[0] - a[0], b[1] - a[1]]
        for k in {(math.floor(a / 1e5 / LA), math.floor(b / 1e5 / LO)) for a, b in c}:
            tiles[k].append((tags, flat))
    batch.clear()


def spoken(name, ref, w):
    # come clean() in src/core/clips.ts: via le iniziali puntate e ciò che sta tra parentesi
    name = re.sub(r'(^|\s)[a-zà-ù]\.\s?', r'\1', name.lower())
    if name and not re.search(r'[,.:;\d]', name):
        say[re.sub(r'\s+', ' ', re.sub(r"['’`]", '’', re.sub(r'\s*\(.*?\)', '', name))).strip()] += w
    for r in ref.split(';'):
        m = re.fullmatch(r'\s*(A|SS|SP|SR|RA)\s?(\d+)\s*', r)
        if m:
            say[{'A': 'a', 'SS': 'statale', 'SP': 'provinciale', 'SR': 'regionale', 'RA': 'raccordo'}[m[1]] + ' ' + m[2]] += w


fp = osmium.FileProcessor(src).with_locations().with_areas(osmium.filter.TagFilter(('boundary', 'administrative')))
for o in fp:
    t = o.tags
    if o.is_way():
        hw = t.get('highway', '')
        if hw.replace('_link', '') in ROADS and t.get('area') != 'yes' and t.get('access') not in ('no', 'private'):
            pts = [(n.lon, n.lat) for n in o.nodes if n.location.valid()]
            if len(pts) > 1:
                name, ref = t.get('name', ''), t.get('ref', '')
                flags = (1 if t.get('oneway') == 'yes' or t.get('junction') == 'roundabout' else 0) | (2 if t.get('lit') == 'yes' or t.get('sidewalk', 'no') not in ('no', 'none') else 0) | (4 if t.get('tunnel') == 'yes' else 0)
                batch.append(((name, ref, hw, t.get('maxspeed', ''), flags), pts))
                if name:
                    street_name.append(name)
                    street_pt.append(pts[len(pts) // 2])
                spoken(name, ref, WEIGHT[hw.replace('_link', '')])
                if len(batch) >= 50_000:
                    flush()
    if o.is_node() and t.get('place') in PLACES and t.get('name'):
        places.append((t['name'], PLACES[t['place']], o.location.lon, o.location.lat, int(re.sub(r'\D', '', t.get('population', '')) or 0)))
    if t.get('addr:housenumber') and (t.get('addr:street') or t.get('addr:place')) and not o.is_relation() and not o.is_area():
        if o.is_node():
            p = (o.location.lon, o.location.lat)
        else:
            q = [(n.lon, n.lat) for n in o.nodes if n.location.valid()]
            if not q:
                continue
            p = tuple(np.mean(q, axis=0))
        addr.append((t.get('addr:street') or t.get('addr:place'), t['addr:housenumber'].strip()[:8]))
        addr_pt.append(p)
    if o.is_area() and t.get('name') and t.get('admin_level') in ('6', '8'):
        try:
            (comuni if t['admin_level'] == '8' else prov).append((t['name'], shapely.from_wkb(wkb.create_multipolygon(o))))
        except RuntimeError:
            pass
flush()
print('strade', len(street_name), 'civici', len(addr), 'luoghi', len(places), 'comuni', len(comuni), 'province', len(prov), 'riquadri', len(tiles), flush=True)

size = collections.Counter()
for (i, j), ways in tiles.items():
    words, idx = [], {}

    def w(s):
        if s not in idx:
            idx[s] = len(words)
            words.append(s)
        return idx[s]
    rows = [[w(a), w(b), w(c), w(d), f, *pts] for (a, b, c, d, f), pts in ways]
    size['strade'] += save(f'strade/{i}_{j}.bin', {'s': words, 'w': rows})
tiles.clear()


def inside(polys, pts):
    """Indice del poligono che contiene ogni punto, -1 se nessuno."""
    r = np.full(len(pts), -1)
    if polys and len(pts):
        a = np.asarray(pts)
        for k in range(0, len(a), 500_000):
            q, g = shapely.STRtree([p for _, p in polys]).query(shapely.points(a[k:k + 500_000]), predicate='within')
            r[k + q] = g
    return r


for _, g in comuni:
    shapely.prepare(g)
centre = [(c.x, c.y) for c in (g.representative_point() for _, g in comuni)]
cp = inside(prov, centre)
province = [re.sub(r'^(Provincia (autonoma )?(di|del|dell’|dell\'|della|dei)|Città metropolitana di|Libero consorzio comunale di)\s*', '', prov[k][0]).split(' - ')[0] if k >= 0 else '' for k in cp]
vie = collections.defaultdict(dict)
for k, name, p in zip(inside(comuni, street_pt), street_name, street_pt):
    if k >= 0:
        vie[k].setdefault(name, [p, []])
for k, (street, num), p in zip(inside(comuni, addr_pt), addr, addr_pt):
    if k >= 0:
        vie[k].setdefault(street, [p, []])[1].append((num, p))
for k, d in vie.items():
    rows = []
    for name, (p, nums) in sorted(d.items()):
        y, x = e5(p[1]), e5(p[0])
        seen = {n: q for n, q in nums}
        rows.append([name, y, x, *[v for n, q in seen.items() for v in (n, e5(q[1]) - y, e5(q[0]) - x)]])
    size['vie'] += save(f'vie/{k}.bin', rows)

pc = inside(comuni, [(p[2], p[3]) for p in places])
main = {}
rows = []
for (name, rank, x, y, pop), k in zip(places, pc):
    town = comuni[k][0] if k >= 0 else ''
    if k >= 0 and name == town and rank >= main.get(k, (0,))[0]:
        main[k] = (rank, x, y, pop)
    elif name != town:
        rows.append([name, town, province[k] if k >= 0 else '', e5(y), e5(x), rank, int(k)])
for k, (name, _) in enumerate(comuni):
    rank, x, y, pop = main.get(k, (3, *centre[k], 0))
    rows.append([name, '', province[k], e5(y), e5(x), rank + 1, k])
    say[f"direzione {name.lower().split(' - ')[0]}"] += 60 * rank + pop / 500
    say[name.lower().split(' - ')[0]] += 10 * rank
rows.sort(key=lambda r: -r[5])
size['luoghi'] += save('luoghi.bin', rows)
with open(f'{out}/nomi.txt', 'w', encoding='utf8') as f:
    f.write('\n'.join(k for k, _ in say.most_common() if 2 < len(k) < 60))
print('MB:', {k: round(v / 1e6, 1) for k, v in size.items()}, 'nomi', len(say))
