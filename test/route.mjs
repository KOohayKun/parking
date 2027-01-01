// Routing checks from the command line:  node test/route.mjs ["from" "to"]
import fs from 'node:fs';
import { toXY } from '../app/lib/geo.js';
import { buildSearch } from '../app/lib/search.js';
import { buildRouter } from '../app/lib/route.js';
const load = (n) => JSON.parse(fs.readFileSync(new URL(`../app/data/${n}.json`, import.meta.url), 'utf8'));
const roads = load('roads'); const places = load('places'); const drive = load('drive');
let t = performance.now();
const router = buildRouter(roads, drive);
console.log('router built in', Math.round(performance.now() - t), 'ms; nodes', router.nodes, 'edges', router.edges, 'blocked points', router.blocked);
const search = buildSearch(places);
const find = (q) => { const r = search.query(q, null, 1)[0]; if (!r) throw new Error('not found: ' + q); const [x, y] = toXY(r.lat, r.lon); return { x, y, label: r.title }; };
const pairs = process.argv.length > 3 ? [[process.argv[2], process.argv[3]]] : [
  ['Bulevar cara Lazara 50', 'Trg slobode'], ['Narodnog fronta 30', 'Spens'], ['Futoška 100', 'Štrand'], ['Petrovaradinska tvrđava', 'Bulevar oslobođenja 100'],
  ['Sremska Kamenica', 'Promenada'], ['Veternik', 'Železnička stanica'], ['Kisačka 50', 'Dunavski park']];
for (const [a, b] of pairs) {
  let A, B; try { A = find(a); B = find(b); } catch (e) { console.log(e.message); continue; }
  t = performance.now();
  const d = router.drive(A, B); const ms = performance.now() - t;
  const w = router.walk(A, B);
  if (!d) { console.log(`${A.label} → ${B.label}: NO DRIVE ROUTE`); continue; }
  const crow = Math.hypot(A.x - B.x, A.y - B.y);
  console.log(`\n${A.label} → ${B.label}: car ${(d.meters / 1000).toFixed(1)} km, ${Math.round(d.seconds / 60)} min (${ms.toFixed(0)} ms, ${d.coords.length} pts) | foot ${w ? (w.meters / 1000).toFixed(1) + ' km' : 'none'} | straight ${(crow / 1000).toFixed(1)} km`);
  console.log('  ' + d.steps.map((s) => `${s.turn}:${s.name || '—'} ${Math.round(s.meters)}m`).join(' | ').slice(0, 700));
}
// random pairs: how often is there a route, and how long does it take
let ok = 0, n = 0, worst = 0, sum = 0, ratio = 0;
const seed = (() => { let s = 12345; return () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648; })();
const st = places.filter((p) => p[0] === 's' && p[2] === 'Novi Sad' && p[6].length);
for (let i = 0; i < 300; i++) {
  const p = st[Math.floor(seed() * st.length)], q = st[Math.floor(seed() * st.length)];
  const [ax, ay] = toXY(p[3] / 1e5, p[4] / 1e5), [bx, by] = toXY(q[3] / 1e5, q[4] / 1e5);
  t = performance.now(); const d = router.drive({ x: ax, y: ay }, { x: bx, y: by }); const ms = performance.now() - t;
  n++; sum += ms; worst = Math.max(worst, ms);
  if (d) { ok++; ratio += d.meters / Math.max(50, Math.hypot(ax - bx, ay - by)); }
}
console.log(`\nrandom street pairs in Novi Sad: routed ${ok}/${n}; avg ${(sum / n).toFixed(1)} ms, worst ${worst.toFixed(0)} ms; route/straight ratio ${(ratio / ok).toFixed(2)}`);
