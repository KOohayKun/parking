#!/usr/bin/env python3
"""Rebuild the compact OSM payload from the saved browser tool outputs.
Usage: python3 -I reassemble.py <results dir> <out file> [expected_chars expected_checksum]"""
import glob, json, re, sys
src, out = sys.argv[1], sys.argv[2]
parts = {}
for f in sorted(glob.glob(src + '/toolu_*.json')):
    try:
        d = json.load(open(f, encoding='utf-8'))
    except Exception:
        continue
    t = d[0].get('text', '') if d and isinstance(d[0], dict) else ''
    m = re.match(r'\{\n  "a": \{\n    "from": (\d+),\n    "k": (\d+),\n    "n": (\d+),\n    "next": (\d+),\n    "parts": (\d+)\n  \},\n  "z": \[\n', t)
    if not m:
        continue
    frm, k, n, nxt, total = map(int, m.groups())
    chunks = []
    for line in t[m.end():].split('\n'):
        mm = re.match(r'^    (".*"),?$', line)
        if not mm:
            break
        try:
            chunks.append(json.loads(mm.group(1)))
        except Exception:
            break
        if len(chunks) == n:
            break
    if len(chunks) == n:
        parts[k] = (frm, nxt, total, chunks)
    else:
        print('part', k, 'incomplete: got', len(chunks), 'of', n, 'in', f)
if not parts:
    sys.exit('no parts found')
total = next(iter(parts.values()))[2]
missing = [k for k in range(total) if k not in parts]
print('have', len(parts), 'of', total, 'parts; missing:', missing)
if missing:
    sys.exit(1)
pos = 0
buf = []
for k in range(total):
    frm, nxt, _, chunks = parts[k]
    assert frm == pos, (k, frm, pos)
    pos = nxt
    buf += chunks
text = ''.join(buf)
# same checksum as the browser: UTF-16 code units, weight (i % 251) + 1, modulo 4294967291
units = text.encode('utf-16-le')
s = 0
for i in range(0, len(units), 2):
    s = (s + (units[i] | (units[i + 1] << 8)) * (((i // 2) % 251) + 1)) % 4294967291
print('chars', len(units) // 2, 'checksum', s)
if len(sys.argv) > 4:
    assert len(units) // 2 == int(sys.argv[3]), 'length mismatch'
    assert s == int(sys.argv[4]), 'checksum mismatch'
    print('verified OK')
open(out, 'w', encoding='utf-8').write(text)
