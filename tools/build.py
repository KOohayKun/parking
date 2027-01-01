#!/usr/bin/env python3
"""Turn the raw OpenStreetMap extract for Novi Sad into the compact data files the page loads.

Usage: python3 -I tools/build.py raw/novi-sad-osm.json app/data vendor/glyphs

Outputs (each a JSON array, one record per line):
  roads.json    [class, flags, name, [delta-encoded lat/lon ints at 1e5]]
  parking.json  one object per parking place (areas, street-side strips, tagged streets, garages)
  places.json   search index: streets with house numbers, points of interest, settlements
  base.json     water, green areas, railways, settlement labels for the map
  glyphs.json   map label fonts (base64), so the map needs no outside server
  meta.json     counts and the snapshot date
"""
import base64
import collections
import json
import math
import os
import re
import sys

from shapely.geometry import LineString, MultiPolygon, Point, Polygon
from shapely.ops import polygonize, unary_union
from shapely.strtree import STRtree

RAW, OUT, GLYPHS = sys.argv[1], sys.argv[2], sys.argv[3]
os.makedirs(OUT, exist_ok=True)


def undelta(d):
    """[lat0, lon0, dlat, dlon, ...] 1e5 ints -> flat [lat, lon, lat, lon, ...] floats."""
    out, la, lo = [], 0, 0
    for i in range(0, len(d) - 1, 2):
        la, lo = (d[i], d[i + 1]) if i == 0 else (la + d[i], lo + d[i + 1])
        out += [la / 1e5, lo / 1e5]
    return out


def load_payload(path):
    """Read the compact line-based extract (sections start with '#name count')."""
    sec, cur = {}, None
    for line in open(path, encoding='utf-8'):
        line = line.rstrip('\n')
        if line.startswith('#'):
            cur = line[1:].split(' ')[0]
            sec[cur] = []
        elif line and cur:
            sec[cur].append(json.loads(line))
    names = sec['names'][0]
    hwk = sec['hwkinds'][0]
    pk = sec['poikinds'][0]
    base_keys = ['natural', 'waterway', 'leisure', 'landuse', 'railway', 'place', 'service', 'tunnel']
    out = {'meta': sec['meta'][0], 'hw': [], 'parking': [], 'addr': [], 'poi': [], 'base': []}
    for i, r in enumerate(sec['roads']):
        w = {'id': r[5] if len(r) > 5 else -i - 1, 'k': hwk[r[0]], 'g': undelta(r[4])}
        if r[1] & 1:
            w['o'] = 'yes'
        if r[1] & 2:
            w['tu'] = 1
        if r[1] & 4:
            w['br'] = 1
        if r[1] & 8:
            w['ac'] = 'private'
        if r[2]:
            w['n'] = names[r[2]]
        if r[3]:
            w['nl'] = names[r[3]]
        if len(r) > 6:
            w['p'] = r[6]
        out['hw'].append(w)
    for t, pid, tags, g in sec['parking']:
        p = {'t': t, 'id': pid, 'tags': tags}
        if t == 'n':
            p['lat'], p['lon'] = g[0] / 1e5, g[1] / 1e5
        elif t == 'w':
            p['g'] = undelta(g)
        else:
            p['m'] = [{'r': 'inner' if m[0] else 'outer', 'g': undelta(m[1])} for m in g]
        out['parking'].append(p)
    for s, c, arr in sec['addr']:
        la = lo = 0
        for i in range(0, len(arr) - 2, 3):
            la, lo = (arr[i + 1], arr[i + 2]) if i == 0 else (la + arr[i + 1], lo + arr[i + 2])
            out['addr'].append([la / 1e5, lo / 1e5, names[s], str(arr[i]), names[c]])
    for la, lo, k, name, latn, s, hn, alts in sec['poi']:
        ex = {}
        if latn:
            ex['name:sr-Latn'] = latn
        if alts:
            ex['alt_name'] = alts
        out['poi'].append([la / 1e5, lo / 1e5, name, pk[k], names[s], hn, ex])
    for b in sec['base']:
        tags = {k: v for k, v in zip(base_keys, b[1].split('~')) if v}
        if b[0] == 'n':
            tags['name'] = b[4]
            if b[5]:
                tags['name:sr-Latn'] = b[5]
            if b[6]:
                tags['population'] = b[6]
            out['base'].append({'t': 'n', 'tags': tags, 'lat': b[2] / 1e5, 'lon': b[3] / 1e5})
        elif b[0] == 'w':
            out['base'].append({'t': 'w', 'tags': tags, 'g': undelta(b[2])})
        else:
            out['base'].append({'t': 'r', 'tags': tags, 'm': [{'r': 'inner' if m[0] else 'outer', 'g': undelta(m[1])} for m in b[2]]})
    return out


raw = load_payload(RAW) if RAW.endswith('.txt') else json.load(open(RAW, encoding='utf-8'))

# multipolygon relations (the Danube, large parks and forests) arrive in a second file, with their member outlines
RELS = sys.argv[4] if len(sys.argv) > 4 else None
if RELS:
    rel_keys = ['natural', 'waterway', 'leisure', 'landuse', 'railway', 'place', 'service', 'tunnel', 'amenity',
                'parking', 'access', 'fee', 'capacity', 'name', 'water']
    raw['parking'] = [p for p in raw['parking'] if p['t'] != 'r']
    for line in open(RELS, encoding='utf-8'):
        if line.startswith('#') or not line.strip():
            continue
        _, rid, tg, mem = json.loads(line)
        tags = {k: v for k, v in zip(rel_keys, tg.split('~')) if v}
        members = [{'r': 'inner' if x[0] else 'outer', 'g': undelta(x[1])} for x in mem]
        if tags.get('amenity') == 'parking':
            raw['parking'].append({'t': 'r', 'id': rid, 'tags': tags, 'm': members})
        else:
            raw['base'].append({'t': 'r', 'tags': tags, 'm': members})

LAT0, LON0 = 45.2551, 19.8452  # Novi Sad centre, origin of the local metre grid
KX = 111320.0 * math.cos(math.radians(LAT0))
KY = 110540.0


def xy(lat, lon):
    return ((lon - LON0) * KX, (lat - LAT0) * KY)


def ll(x, y):
    return (y / KY + LAT0, x / KX + LON0)


def i5(v):
    return int(round(v * 1e5))


def pairs(flat):
    return [(flat[i], flat[i + 1]) for i in range(0, len(flat) - 1, 2)]


def enc(points):
    """[(lat, lon), ...] -> [lat0, lon0, dlat, dlon, ...] as 1e5 ints, dropping repeats."""
    out, pl, po = [], None, None
    for lat, lon in points:
        a, b = i5(lat), i5(lon)
        if pl is None:
            out += [a, b]
        elif a == pl and b == po:
            continue
        else:
            out += [a - pl, b - po]
        pl, po = a, b
    return out


# ---------------------------------------------------------------- names
CYR = {
    'а': 'a', 'б': 'b', 'в': 'v', 'г': 'g', 'д': 'd', 'ђ': 'đ', 'е': 'e', 'ж': 'ž', 'з': 'z', 'и': 'i',
    'ј': 'j', 'к': 'k', 'л': 'l', 'љ': 'lj', 'м': 'm', 'н': 'n', 'њ': 'nj', 'о': 'o', 'п': 'p', 'р': 'r',
    'с': 's', 'т': 't', 'ћ': 'ć', 'у': 'u', 'ф': 'f', 'х': 'h', 'ц': 'c', 'ч': 'č', 'џ': 'dž', 'ш': 'š',
    # letters that only occur in Russian or other Cyrillic names
    'ё': 'jo', 'й': 'j', 'щ': 'šč', 'ъ': '', 'ы': 'y', 'ь': '', 'э': 'e', 'ю': 'ju', 'я': 'ja', 'і': 'i', 'ѕ': 'dz',
}


def latin(s):
    """Serbian Cyrillic -> Serbian Latin, keeping capitalisation."""
    if not s:
        return ''
    out = []
    for ch in s:
        lo = ch.lower()
        if lo in CYR:
            t = CYR[lo]
            if ch != lo and t:
                t = t[0].upper() + t[1:]
            out.append(t)
        else:
            out.append(ch)
    return ''.join(out)


FOLD = str.maketrans({'đ': 'dj', 'č': 'c', 'ć': 'c', 'š': 's', 'ž': 'z', 'á': 'a', 'é': 'e', 'í': 'i', 'ó': 'o',
                      'ö': 'o', 'ő': 'o', 'ú': 'u', 'ü': 'u', 'ű': 'u', 'ä': 'a', 'ß': 'ss', 'ë': 'e', 'è': 'e',
                      'à': 'a', 'â': 'a', 'ê': 'e', 'î': 'i', 'ô': 'o', 'û': 'u', 'ç': 'c', 'ñ': 'n', 'ý': 'y'})


def norm(s):
    """Search key: Latin, lower case, no diacritics, single spaces."""
    s = latin(s or '').lower().translate(FOLD)
    s = re.sub(r'[^a-z0-9]+', ' ', s)
    return re.sub(r'\s+', ' ', s).strip()


def disp(tags_name, tags_latn=None):
    n = (tags_latn or '').strip() or latin((tags_name or '').strip())
    return re.sub(r'\s+', ' ', n)


# ---------------------------------------------------------------- roads
CLS = {
    'motorway': 0, 'trunk': 0, 'motorway_link': 0, 'trunk_link': 0,
    'primary': 1, 'primary_link': 1,
    'secondary': 2, 'secondary_link': 2,
    'tertiary': 3, 'tertiary_link': 3,
    'residential': 4, 'unclassified': 4, 'living_street': 4,
    'service': 5,
    'pedestrian': 6,
    'footway': 7, 'path': 7, 'cycleway': 7, 'steps': 7, 'track': 7,
}
PRIVATE = {'private', 'no', 'customers', 'delivery', 'permit', 'military', 'agricultural', 'forestry'}

hw = {}
for w in raw['hw']:
    if w.get('k') in CLS and len(w.get('g', [])) >= 4:
        hw[w['id']] = w

roads = []          # output records
named = collections.defaultdict(list)  # norm name -> [(display, way)]
for w in hw.values():
    cls = CLS[w['k']]
    pts = pairs(w['g'])
    flags = 0
    if w.get('o') in ('yes', '1', 'true', '-1'):
        flags |= 1
    if w.get('tu'):
        flags |= 2
    if w.get('br'):
        flags |= 4
    if w.get('ac') in PRIVATE or w.get('ft') in ('no', 'private'):
        flags |= 8
    name = disp(w.get('n'), w.get('nl'))
    g = enc(pts)
    if len(g) < 4:
        continue
    roads.append([cls, flags, name, g])
    if name and cls <= 6:
        named[norm(name)].append((name, pts, cls))

roads.sort(key=lambda r: (r[0], r[2]))


# ---------------------------------------------------------------- settlements
SETTLE = {'city', 'town', 'village', 'suburb'}
places_nodes = []
for b in raw['base']:
    t = b.get('tags', {})
    if b['t'] == 'n' and t.get('place') and t.get('name'):
        places_nodes.append({'name': disp(t.get('name'), t.get('name:sr-Latn')), 'type': t['place'],
                             'lat': b['lat'], 'lon': b['lon'], 'pop': int(re.sub(r'\D', '', t.get('population', '0')) or 0)})
settlements = [p for p in places_nodes if p['type'] in SETTLE]


def nearest_settlement(lat, lon):
    best, bd = '', 1e18
    x, y = xy(lat, lon)
    for p in settlements:
        px, py = xy(p['lat'], p['lon'])
        # a city reaches much further than a village
        reach = {'city': 3.0, 'town': 2.0, 'village': 1.0, 'suburb': 1.3}[p['type']]
        d = math.hypot(px - x, py - y) / reach
        if d < bd:
            best, bd = p['name'], d
    return best


# ---------------------------------------------------------------- street clusters
def cluster(items, key_xy, thresh):
    """Single-linkage clustering of items by distance between representative points."""
    n = len(items)
    parent = list(range(n))

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    pts = [key_xy(it) for it in items]
    for i in range(n):
        for j in range(i + 1, n):
            # compare every sampled point pair; streets are short lists so this stays cheap
            close = False
            for (ax, ay) in pts[i]:
                for (bx, by) in pts[j]:
                    if abs(ax - bx) < thresh and abs(ay - by) < thresh and math.hypot(ax - bx, ay - by) < thresh:
                        close = True
                        break
                if close:
                    break
            if close:
                parent[find(i)] = find(j)
    groups = collections.defaultdict(list)
    for i in range(n):
        groups[find(i)].append(items[i])
    return list(groups.values())


def way_samples(pts):
    xs = [xy(a, b) for a, b in pts]
    step = max(1, len(xs) // 6)
    s = xs[::step]
    if xs[-1] not in s:
        s.append(xs[-1])
    return s


streets = []  # {name, key, ways:[pts], rep:(lat,lon), len, settle, addrs:{hn:(lat,lon)}}
for key, lst in named.items():
    for grp in cluster(lst, lambda it: way_samples(it[1]), 350.0):
        # most common spelling wins
        name = collections.Counter(g[0] for g in grp).most_common(1)[0][0]
        lines = [LineString([xy(a, b) for a, b in g[1]]) for g in grp]
        total = sum(l.length for l in lines)
        merged = unary_union(lines)
        c = merged.centroid
        # representative point: on the street itself, as close to the centroid as it gets
        rp = merged.interpolate(merged.project(c)) if merged.geom_type == 'LineString' else None
        if rp is None:
            best, bd = None, 1e18
            for l in lines:
                p = l.interpolate(l.project(c))
                d = p.distance(c)
                if d < bd:
                    best, bd = p, d
            rp = best
        rlat, rlon = ll(rp.x, rp.y)
        streets.append({'name': name, 'key': key, 'geom': merged, 'rep': (rlat, rlon), 'len': total,
                        'cls': min(g[2] for g in grp), 'addrs': {}, 'cities': collections.Counter()})

by_key = collections.defaultdict(list)
for s in streets:
    by_key[s['key']].append(s)


# ---------------------------------------------------------------- addresses
def hn_norm(h):
    h = latin(h or '').lower().strip()
    h = re.sub(r'\s+', '', h)
    return h


addr_only = collections.defaultdict(list)  # key -> [(lat, lon, hn, display street, city)]
n_addr = 0
for a in raw['addr']:
    lat, lon, street, hn, city = a[0], a[1], a[2], a[3], a[4] if len(a) > 4 else ''
    if lat is None or lon is None or not hn:
        continue
    hn = hn_norm(hn)
    if not hn or len(hn) > 12:
        continue
    sname = street or city
    if not sname:
        continue
    key = norm(sname)
    cands = by_key.get(key)
    if cands:
        p = Point(*xy(lat, lon))
        best, bd = None, 1e18
        for s in cands:
            d = s['geom'].distance(p)
            if d < bd:
                best, bd = s, d
        if bd < 400:
            if hn not in best['addrs']:
                best['addrs'][hn] = (lat, lon)
                n_addr += 1
            if city:
                best['cities'][disp(city)] += 1
            continue
    addr_only[key].append((lat, lon, hn, disp(sname), disp(city) if city else ''))

# address groups whose street has no matching road in the extract: cluster them into their own entries
def grid_clusters(lst, cell=300.0):
    """Group points whose grid cells touch; linear time, good enough for house numbers."""
    cells = collections.defaultdict(list)
    for it in lst:
        x, y = xy(it[0], it[1])
        cells[(int(x // cell), int(y // cell))].append(it)
    seen, groups = set(), []
    for c in cells:
        if c in seen:
            continue
        stack, grp = [c], []
        seen.add(c)
        while stack:
            cx, cy = stack.pop()
            grp += cells[(cx, cy)]
            for dx in (-1, 0, 1):
                for dy in (-1, 0, 1):
                    n = (cx + dx, cy + dy)
                    if n in cells and n not in seen:
                        seen.add(n)
                        stack.append(n)
        groups.append(grp)
    return groups


for key, lst in addr_only.items():
    for grp in grid_clusters(lst):
        lat = sum(g[0] for g in grp) / len(grp)
        lon = sum(g[1] for g in grp) / len(grp)
        # snap the representative point to a real address
        rep = min(grp, key=lambda g: (g[0] - lat) ** 2 + (g[1] - lon) ** 2)
        s = {'name': grp[0][3], 'key': key, 'geom': None, 'rep': (rep[0], rep[1]), 'len': 0, 'cls': 9,
             'addrs': {}, 'cities': collections.Counter(g[4] for g in grp if g[4])}
        for g in grp:
            if g[2] not in s['addrs']:
                s['addrs'][g[2]] = (g[0], g[1])
                n_addr += 1
        streets.append(s)


def hn_sort(h):
    m = re.match(r'(\d+)(.*)', h)
    return (int(m.group(1)), m.group(2)) if m else (10 ** 9, h)


places = []
canon = {norm(p['name']): p['name'] for p in places_nodes}
for s in streets:
    # addr:city is filled in too unevenly to trust, so every street is labelled by the settlement it lies in
    settle = nearest_settlement(*s['rep'])
    settle = canon.get(norm(settle), settle)
    rl, ro = i5(s['rep'][0]), i5(s['rep'][1])
    h = []
    for hn in sorted(s['addrs'], key=hn_sort):
        lat, lon = s['addrs'][hn]
        h += [hn, i5(lat) - rl, i5(lon) - ro]
    places.append(['s', s['name'], settle, rl, ro, int(round(s['len'])), h])

# ---------------------------------------------------------------- points of interest
seen_poi = set()
near_poi = []   # (index in places, lat, lon) of POIs that still need a street name
n_poi = 0
for p in raw['poi']:
    lat, lon, name, kind = p[0], p[1], p[2], p[3]
    if lat is None or not name or not kind:
        continue
    ex = p[6] if len(p) > 6 and isinstance(p[6], dict) else {}
    shown = disp(name, ex.get('name:sr-Latn'))
    alts = []
    for k in ('name:en', 'name:ru', 'alt_name', 'short_name', 'brand', 'old_name', 'official_name'):
        v = ex.get(k)
        if v:
            for part in re.split(r'[;|]', v):
                part = part.strip()
                if part and norm(part) != norm(shown) and part not in alts:
                    alts.append(part)
    dk = (norm(shown), kind, i5(lat) // 40, i5(lon) // 40)
    if dk in seen_poi:
        continue
    seen_poi.add(dk)
    street = disp(p[4]) if p[4] else ''
    hn = hn_norm(p[5]) if p[5] else ''
    if not street:
        near_poi.append((len(places), lat, lon))
    places.append(['p', shown, kind.split('=', 1)[1] if '=' in kind else kind, i5(lat), i5(lon),
                   (street + (' ' + hn if hn else '')).strip(), '; '.join(alts)])
    n_poi += 1

for p in places_nodes:
    places.append(['c', p['name'], p['type'], i5(p['lat']), i5(p['lon'])])


# ---------------------------------------------------------------- parking
def poly_from_flat(flat):
    pts = [xy(a, b) for a, b in pairs(flat)]
    if len(pts) < 3:
        return None
    if pts[0] != pts[-1]:
        pts.append(pts[0])
    if len(pts) < 4:
        return None
    try:
        pg = Polygon(pts)
        if not pg.is_valid:
            pg = pg.buffer(0)
        if pg.is_empty:
            return None
        if pg.geom_type == 'MultiPolygon':
            pg = max(pg.geoms, key=lambda g: g.area)
        return pg
    except Exception:
        return None


def ring_ll(poly, tol=0.4):
    p = poly.simplify(tol, preserve_topology=True)
    return [ll(x, y) for x, y in p.exterior.coords]


STREET_KINDS = {'street_side', 'lane', 'layby', 'on_kerb', 'half_on_kerb', 'shoulder', 'on_street'}
KIND = {'surface': 'lot', 'rooftop': 'lot', 'multi-storey': 'multi', 'underground': 'under'}
SKIP_KINDS = {'garage_boxes', 'sheds', 'carports', 'garage', 'carport'}


def access_code(tags):
    a = (tags.get('access') or '').lower()
    if a in ('yes', 'permissive', 'public', 'designated'):
        return 'y'
    if a in ('customers', 'destination'):
        return 'c'
    if a in ('private', 'no', 'permit', 'residents', 'delivery', 'employees', 'military', 'official'):
        return 'p'
    return 'u'


def fee_code(tags):
    f = (tags.get('fee') or '').lower()
    if f == 'no':
        return 0
    if f:
        return 1
    if tags.get('charge') or tags.get('payment:sms') == 'yes':
        return 1
    return -1


def info_text(tags):
    bits = []
    f = tags.get('fee', '')
    if f and f.lower() not in ('yes', 'no'):
        bits.append(f)
    for k in ('charge', 'fee:conditional', 'maxstay', 'opening_hours', 'description', 'note', 'operator'):
        v = tags.get(k)
        if v:
            v = latin(re.sub(r'\s+', ' ', v)).strip()
            if k == 'maxstay':
                v = 'maxstay ' + v
            if k == 'fee:conditional':
                v = 'fee ' + v
            if v not in bits:
                bits.append(v)
    return ' · '.join(bits)[:220]


def cap_of(tags):
    c = re.match(r'\d+', tags.get('capacity', '') or '')
    return int(c.group(0)) if c else 0


parking = []
polys = []       # (poly, record) for spatial joins
entrances = []
spaces = []

for p in raw['parking']:
    tags = p.get('tags', {})
    am = tags.get('amenity')
    if am == 'parking_entrance':
        if p['t'] == 'n':
            entrances.append(p)
        continue
    if am == 'parking_space':
        if p['t'] == 'w':
            pg = poly_from_flat(p.get('g', []))
            if pg is not None:
                spaces.append((pg, tags, p['id']))
        continue
    if am != 'parking':
        continue
    pk = (tags.get('parking') or '').lower()
    if pk in SKIP_KINDS:
        continue
    kind = 'street' if pk in STREET_KINDS else KIND.get(pk, 'lot')
    acc = access_code(tags)
    name = disp(tags.get('name'), tags.get('name:sr-Latn'))
    fee = fee_code(tags)
    if kind in ('under', 'multi') and acc == 'u' and not name and fee == -1 and not tags.get('operator'):
        acc = 'q'   # an untagged garage under a building: most likely residents only
    rec = {'i': p['t'] + str(p['id']), 'k': kind, 'a': acc, 'f': fee}
    cap = cap_of(tags)
    if name:
        rec['n'] = name
    t = info_text(tags)
    if t:
        rec['t'] = t
    if tags.get('orientation'):
        rec['o'] = tags['orientation'][:4]
    if p['t'] == 'n':
        rec['p'] = [i5(p['lat']), i5(p['lon'])]
        if cap:
            rec['c'] = cap
        parking.append(rec)
        continue
    if p['t'] == 'w':
        pg = poly_from_flat(p.get('g', []))
    else:
        lines = [LineString([xy(a, b) for a, b in pairs(m['g'])]) for m in p.get('m', []) if len(m.get('g', [])) >= 4 and m.get('r') != 'inner']
        pgs = list(polygonize(unary_union(lines))) if lines else []
        pg = max(pgs, key=lambda g: g.area) if pgs else None
    if pg is None or pg.area < 4:
        continue
    rp = pg.representative_point()
    c = pg.centroid if pg.contains(pg.centroid) else rp
    lat, lon = ll(c.x, c.y)
    rec['p'] = [i5(lat), i5(lon)]
    rec['g'] = enc(ring_ll(pg))
    rec['m'] = int(round(pg.area))
    if cap:
        rec['c'] = cap
    else:
        per = 13.0 if kind == 'street' else 27.0
        rec['c'] = max(1, int(round(pg.area / per)))
        rec['ce'] = 1
    parking.append(rec)
    polys.append((pg, rec))

# garage entrances: attach to the nearest garage polygon, or keep as a garage of their own
garage_polys = [(pg, rec) for pg, rec in polys if rec['k'] in ('under', 'multi')]
for e in entrances:
    tags = e.get('tags', {})
    pt = Point(*xy(e['lat'], e['lon']))
    best, bd = None, 1e18
    for pg, rec in garage_polys:
        d = pg.distance(pt)
        if d < bd:
            best, bd = rec, d
    if best is not None and bd < 60:
        best.setdefault('e', [i5(e['lat']), i5(e['lon'])])
        continue
    acc = access_code(tags)
    name = disp(tags.get('name'), tags.get('name:sr-Latn'))
    if acc == 'u' and not name:
        acc = 'q'
    rec = {'i': 'e' + str(e['id']), 'k': 'under' if tags.get('parking', 'underground') != 'multi-storey' else 'multi',
           'a': acc, 'f': fee_code(tags), 'p': [i5(e['lat']), i5(e['lon'])]}
    if name:
        rec['n'] = name
    parking.append(rec)

# single mapped spaces that are not part of a mapped car park: merge neighbours into small strips
if spaces:
    tree = STRtree([pg for pg, _ in polys]) if polys else None
    loose = []
    for pg, tags, wid in spaces:
        if tree is not None:
            near = tree.query(pg.buffer(6))
            if len(near) and any(polys[int(k)][0].distance(pg) < 6 for k in near):
                continue
        kind = (tags.get('parking_space') or '').lower()
        if kind in ('disabled', 'private', 'taxi', 'bus', 'delivery', 'loading', 'charging') or access_code(tags) == 'p':
            continue
        loose.append((pg, tags, wid))
    if loose:
        merged = unary_union([pg.buffer(1.5) for pg, _, _ in loose])
        parts = list(merged.geoms) if merged.geom_type == 'MultiPolygon' else [merged]
        for part in parts:
            members = [(pg, tags, wid) for pg, tags, wid in loose if part.intersects(pg)]
            shape = part.buffer(-1.2)
            if shape.is_empty or shape.geom_type != 'Polygon':
                shape = part
            c = shape.representative_point()
            lat, lon = ll(c.x, c.y)
            accs = [access_code(t) for _, t, _ in members]
            parking.append({'i': 's' + str(members[0][2]), 'k': 'street', 'a': 'c' if 'c' in accs else ('y' if 'y' in accs else 'u'),
                            'f': -1, 'p': [i5(lat), i5(lon)], 'g': enc(ring_ll(shape)), 'm': int(round(shape.area)), 'c': len(members)})

# streets tagged with parking along the kerb
SIDE_OK = {'lane', 'street_side', 'on_kerb', 'half_on_kerb', 'shoulder', 'yes', 'parallel', 'diagonal', 'perpendicular', 'marked'}
n_tagged = 0
for w in hw.values():
    pt = w.get('p')
    if not pt:
        continue
    sides = []
    for side in ('left', 'right'):
        v = pt.get('parking:' + side, pt.get('parking:both', ''))
        if v not in SIDE_OK:
            continue
        r = pt.get('parking:%s:restriction' % side, pt.get('parking:both:restriction', ''))
        if r in ('no_parking', 'no_stopping', 'no_standing', 'loading_only', 'charging_only'):
            continue
        a = pt.get('parking:%s:access' % side, pt.get('parking:both:access', ''))
        if a in ('private', 'no', 'permit', 'residents'):
            continue
        sides.append(side)
    if not sides:
        continue
    pts = pairs(w['g'])
    line = LineString([xy(a, b) for a, b in pts])
    if line.length < 8:
        continue
    orient = pt.get('parking:both:orientation') or pt.get('parking:left:orientation') or pt.get('parking:right:orientation') or 'parallel'
    per = {'parallel': 6.0, 'diagonal': 3.2, 'perpendicular': 2.6}.get(orient, 6.0)
    fees = {pt.get('parking:%s:fee' % s, pt.get('parking:both:fee', '')) for s in sides}
    fee = 1 if 'yes' in fees else (0 if fees == {'no'} else -1)
    mid = line.interpolate(0.5, normalized=True)
    lat, lon = ll(mid.x, mid.y)
    rec = {'i': 'h' + str(w['id']), 'k': 'street', 'a': 'u', 'f': fee, 'p': [i5(lat), i5(lon)], 'g': enc(pts), 'l': 1,
           'c': max(1, int(line.length / per * len(sides))), 'ce': 1, 'sd': 'b' if len(sides) == 2 else sides[0][0]}
    name = disp(w.get('n'), w.get('nl'))
    if name:
        rec['n'] = name
    bits = []
    for k in ('zone', 'maxstay', 'charge', 'fee:conditional'):
        for s in ('both',) + tuple(sides):
            v = pt.get('parking:%s:%s' % (s, k))
            if v and (k + ' ' + v) not in bits:
                bits.append(k + ' ' + v)
    if bits:
        rec['t'] = ' · '.join(bits)[:200]
    parking.append(rec)
    n_tagged += 1

# name unnamed places after the street they sit on, so a result reads "Улица X" instead of a bare type
street_lines, street_names = [], []
for r in roads:
    if r[2] and r[0] <= 5:
        pts, lat, lon = [], 0, 0
        g = r[3]
        lat, lon = g[0], g[1]
        pts.append(xy(lat / 1e5, lon / 1e5))
        for k in range(2, len(g), 2):
            lat += g[k]
            lon += g[k + 1]
            pts.append(xy(lat / 1e5, lon / 1e5))
        if len(pts) >= 2:
            street_lines.append(LineString(pts))
            street_names.append(r[2])
stree = STRtree(street_lines)
for idx_place, lat, lon in near_poi:
    pt = Point(*xy(lat, lon))
    best, bd = None, 1e18
    for k in stree.query(pt.buffer(70)):
        d = street_lines[int(k)].distance(pt)
        if d < bd:
            best, bd = street_names[int(k)], d
    if best is not None:
        places[idx_place][5] = best
for rec in parking:
    if rec.get('n'):
        continue
    pt = Point(*xy(rec['p'][0] / 1e5, rec['p'][1] / 1e5))
    idx = stree.query(pt.buffer(90))
    best, bd = None, 1e18
    for k in idx:
        d = street_lines[int(k)].distance(pt)
        if d < bd:
            best, bd = street_names[int(k)], d
    if best is not None:
        rec['s'] = best

parking.sort(key=lambda r: (r['p'][0], r['p'][1]))

# ---------------------------------------------------------------- base map
base = []
GREEN = {'park', 'garden', 'nature_reserve', 'forest', 'grass', 'cemetery', 'recreation_ground', 'wood'}


def area_polys(b):
    if b['t'] == 'w':
        g = b.get('g', [])
        if len(g) >= 8 and g[0] == g[-2] and g[1] == g[-1]:
            pg = poly_from_flat(g)
            return [pg] if pg is not None else []
        return []
    if b['t'] == 'r':
        outer = [LineString([xy(a, c) for a, c in pairs(m['g'])]) for m in b.get('m', []) if len(m.get('g', [])) >= 4 and m.get('r') != 'inner']
        inner = [LineString([xy(a, c) for a, c in pairs(m['g'])]) for m in b.get('m', []) if len(m.get('g', [])) >= 4 and m.get('r') == 'inner']
        if not outer:
            return []
        try:
            op = unary_union(list(polygonize(unary_union(outer))))
            if inner:
                ip = unary_union(list(polygonize(unary_union(inner))))
                op = op.difference(ip)
            if op.is_empty:
                return []
            return list(op.geoms) if op.geom_type in ('MultiPolygon', 'GeometryCollection') else [op]
        except Exception:
            return []
    return []


BOX = Polygon([xy(45.165, 19.64), xy(45.165, 20.0), xy(45.365, 20.0), xy(45.365, 19.64)])


def emit_area(code, geom, tol, min_area):
    geom = geom.intersection(BOX)
    if geom.is_empty:
        return
    geoms = list(geom.geoms) if geom.geom_type in ('MultiPolygon', 'GeometryCollection') else [geom]
    for pg in geoms:
        if pg.geom_type != 'Polygon' or pg.area < min_area:
            continue
        pg = pg.simplify(tol, preserve_topology=True)
        if pg.is_empty or pg.geom_type != 'Polygon':
            continue
        rings = [enc([ll(x, y) for x, y in pg.exterior.coords])]
        for hole in pg.interiors:
            if Polygon(hole).area > min_area:
                rings.append(enc([ll(x, y) for x, y in hole.coords]))
        base.append([code, rings])


water, green = [], []
for b in raw['base']:
    t = b.get('tags', {})
    if t.get('natural') == 'water':
        water += area_polys(b)
    elif t.get('leisure') in GREEN or t.get('landuse') in GREEN or t.get('natural') in GREEN:
        green += area_polys(b)
    elif t.get('railway') == 'rail' and b['t'] == 'w' and not t.get('service') and not t.get('tunnel'):
        g = enc(pairs(b['g']))
        if len(g) >= 4:
            base.append(['r', g])
    elif t.get('waterway') in ('river', 'canal') and b['t'] == 'w':
        g = enc(pairs(b['g']))
        if len(g) >= 4:
            base.append(['l', g])

if water:
    emit_area('w', unary_union([w for w in water if w is not None]), 2.0, 250)
if green:
    emit_area('g', unary_union([g for g in green if g is not None]), 2.0, 400)
for p in places_nodes:
    base.append(['p', p['name'], p['type'], i5(p['lat']), i5(p['lon'])])

# ---------------------------------------------------------------- glyphs
glyphs = []
for stack, folder, ranges in (
        ('regular', 'Klokantech Noto Sans Regular', ('0-255', '256-511', '1024-1279', '8192-8447')),
        ('bold', 'Klokantech Noto Sans Bold', ('0-255', '256-511'))):
    for r in ranges:
        path = os.path.join(GLYPHS, folder, r + '.pbf')
        glyphs.append([stack, r, base64.b64encode(open(path, 'rb').read()).decode('ascii')])


# ---------------------------------------------------------------- write
def dump(name, records):
    path = os.path.join(OUT, name)
    with open(path, 'w', encoding='utf-8') as f:
        f.write('[\n')
        f.write(',\n'.join(json.dumps(r, ensure_ascii=False, separators=(',', ':')) for r in records))
        f.write('\n]\n')
    return os.path.getsize(path)


kinds = collections.Counter((r['k'], r['a']) for r in parking)
meta = [{
    'city': 'Novi Sad',
    'snapshot': raw.get('meta', {}).get('ts', ''),
    'bbox': raw.get('meta', {}).get('bbox', [45.19, 19.68, 45.34, 19.96]),
    'roads': len(roads),
    'parking': len(parking),
    'parkingStreet': sum(1 for r in parking if r['k'] == 'street'),
    'parkingLots': sum(1 for r in parking if r['k'] == 'lot'),
    'parkingGarages': sum(1 for r in parking if r['k'] in ('multi', 'under')),
    'parkingPublic': sum(1 for r in parking if r['a'] in ('y', 'u', 'c')),
    'streets': sum(1 for p in places if p[0] == 's'),
    'addresses': n_addr,
    'pois': n_poi,
}]
sizes = {
    'roads.json': dump('roads.json', roads),
    'parking.json': dump('parking.json', parking),
    'places.json': dump('places.json', places),
    'base.json': dump('base.json', base),
    'glyphs.json': dump('glyphs.json', glyphs),
    'meta.json': dump('meta.json', meta),
}
print(json.dumps(meta[0], ensure_ascii=False, indent=1))
print('tagged streets with kerb parking:', n_tagged)
print('parking by kind/access:', dict(sorted(kinds.items())))
print('sizes (KB):', {k: round(v / 1024) for k, v in sizes.items()}, 'total', round(sum(sizes.values()) / 1024))
