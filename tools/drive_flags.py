#!/usr/bin/env python3
"""Add driving details to app/data/roads.json and write app/data/drive.json.
Run after build.py:  python3 -I tools/drive_flags.py raw/drive.json app/data

raw/drive.json comes from OpenStreetMap (Overpass), 1 Jan 2027:
  rb  – ways that are one-way by implication (roundabouts) or one-way against their drawn direction:
        [lat5, lon5, dlat, dlon, kind] per way, kind 1 = forward, 2 = reversed
  no  – ways closed to cars by motor_vehicle / vehicle / motorcar tags: [lat5, lon5, dlat, dlon]
  bar – barrier nodes cars cannot pass (bollards, blocks, closed gates): lat delta from the previous, lon - 1960000

Road flags after this script: 1 one-way, 2 tunnel, 4 bridge, 8 private/closed, 16 one-way runs against the drawn direction,
32 closed to cars."""
import json, sys
src, out = sys.argv[1], sys.argv[2]
d = json.load(open(src, encoding='utf-8'))
path = out + '/roads.json'
roads = json.load(open(path, encoding='utf-8'))
index = {}
for i, r in enumerate(roads):
    g = r[3]
    index.setdefault((g[0], g[1], g[2], g[3]), []).append(i)
    r[1] &= ~(16 | 32)

first = {}
for i, r in enumerate(roads):
    first.setdefault((r[3][0], r[3][1]), []).append(i)

def find(la, lo, d1, d2):
    hit = index.get((la, lo, d1, d2))
    if hit:
        return hit
    # the first download thinned some lines, so the second point can differ: take the way that starts
    # at the same point and heads the same way
    best, score = None, 0.8
    for a in (-1, 0, 1):
        for b in (-1, 0, 1):
            for i in first.get((la + a, lo + b), []):
                g = roads[i][3]
                n1 = (d1 * d1 * 2 + d2 * d2) ** 0.5
                n2 = (g[2] * g[2] * 2 + g[3] * g[3]) ** 0.5
                if not n1 or not n2:
                    continue
                c = (d1 * g[2] * 2 + d2 * g[3]) / (n1 * n2)  # latitude units are about 1.4 times longer
                if c > score:
                    best, score = i, c
    return [best] if best is not None else []

stats = {'oneway': 0, 'reversed': 0, 'closed': 0, 'missed': 0}
rb = d['rb']
for k in range(0, len(rb), 5):
    hit = [i for i in find(*rb[k:k + 4]) if roads[i][0] <= 5]
    if not hit:
        stats['missed'] += 1
        continue
    for i in hit:
        roads[i][1] |= 1
        if rb[k + 4] == 2:
            roads[i][1] |= 16
            stats['reversed'] += 1
        else:
            stats['oneway'] += 1
no = d['no']
for k in range(0, len(no), 4):
    hit = [i for i in find(*no[k:k + 4]) if roads[i][0] <= 5]
    if not hit:
        stats['missed'] += 1
        continue
    for i in hit:
        roads[i][1] |= 32
        stats['closed'] += 1
with open(path, 'w', encoding='utf-8') as f:
    f.write('[\n' + ',\n'.join(json.dumps(r, ensure_ascii=False, separators=(',', ':')) for r in roads) + '\n]\n')
bar = d['bar']
pts = []
la = 4500000
for k in range(0, len(bar), 2):
    la += bar[k]
    pts += [la, bar[k + 1] + 1960000]
with open(out + '/drive.json', 'w', encoding='utf-8') as f:
    f.write(json.dumps(pts, separators=(',', ':')) + '\n')
print(stats, 'barriers', len(pts) // 2)
