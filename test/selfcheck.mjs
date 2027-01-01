// How often does typing a known address or place (without diacritics, lower case) lead to the right spot?
import fs from 'node:fs';
import { buildSearch } from '../app/lib/search.js';
import { buildGraph } from '../app/lib/graph.js';
import { prepareParking, rank } from '../app/lib/parking.js';
import { norm } from '../app/lib/text.js';
import { toXY } from '../app/lib/geo.js';
const load = (f) => JSON.parse(fs.readFileSync(new URL('../app/data/' + f, import.meta.url), 'utf8'));
const places = load('places.json'); const search = buildSearch(places);
const graph = buildGraph(load('roads.json')); const parks = prepareParking(load('parking.json'));
let seed = 42; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const streets = places.filter((p) => p[0] === 's' && p[2] === 'Novi Sad' && p[6].length >= 9);
let ok = 0, n = 0, within = 0; const bad = [];
for (let k = 0; k < 600; k++) {
  const s = streets[Math.floor(rnd() * streets.length)]; const i = Math.floor(rnd() * (s[6].length / 3)) * 3;
  const hn = String(s[6][i]); const lat = (s[3] + s[6][i + 1]) / 1e5, lon = (s[4] + s[6][i + 2]) / 1e5;
  const q = norm(s[1]) + ' ' + hn; const res = search.query(q, { x: 0, y: 0 }, 8); n++;
  const hit = (r) => r && Math.abs(r.lat - lat) < 0.00002 && Math.abs(r.lon - lon) < 0.00002;
  if (hit(res[0])) ok++; else bad.push(q + ' → ' + (res[0] ? res[0].title + ' (' + res[0].sub + ')' : 'nothing'));
  if (res.some(hit)) within++;
}
console.log(`addresses: top-1 ${ok}/${n} (${(100 * ok / n).toFixed(1)} %), in the list ${within}/${n} (${(100 * within / n).toFixed(1)} %)`);
console.log('  misses:', bad.slice(0, 8));
const pois = places.filter((p) => p[0] === 'p'); let pok = 0, pn = 0; const pbad = [];
for (let k = 0; k < 600; k++) {
  const p = pois[Math.floor(rnd() * pois.length)]; const q = norm(p[1]); if (q.length < 3) continue; pn++;
  const res = search.query(q, { x: 0, y: 0 }, 8);
  if (res.some((r) => Math.abs(r.lat - p[3] / 1e5) < 0.00002 && Math.abs(r.lon - p[4] / 1e5) < 0.00002)) pok++; else pbad.push(q + ' → ' + (res[0] ? res[0].title : 'nothing'));
}
console.log(`named places: found in the list ${pok}/${pn} (${(100 * pok / pn).toFixed(1)} %)`); console.log('  misses:', pbad.slice(0, 8));
// parking coverage: for random addresses in the city, is there parking within 5 and 10 minutes on foot?
const F = { kind: 'all', freeOnly: false, noCustomers: false, showPrivate: false }; let c5 = 0, c10 = 0, cs = 0, m = 0, sumMs = 0;
for (let k = 0; k < 400; k++) {
  const s = streets[Math.floor(rnd() * streets.length)]; const i = Math.floor(rnd() * (s[6].length / 3)) * 3;
  const [x, y] = toXY((s[3] + s[6][i + 1]) / 1e5, (s[4] + s[6][i + 2]) / 1e5); const t = Date.now();
  const r = rank(parks, graph, { x, y }, F, 14); sumMs += Date.now() - t; m++;
  if (r.list[0] && r.list[0].mins <= 5) c5++; if (r.list[0] && r.list[0].mins <= 10) c10++;
  if (r.list.some((e) => e.p.kind === 'street' && e.mins <= 5)) cs++;
}
console.log(`parking near random city addresses: within 5 min ${(100 * c5 / m).toFixed(0)} %, within 10 min ${(100 * c10 / m).toFixed(0)} %, kerbside within 5 min ${(100 * cs / m).toFixed(0)} %; ${(sumMs / m).toFixed(0)} ms per lookup`);
