import fs from 'node:fs';
import { buildSearch } from '../app/lib/search.js';
import { buildGraph } from '../app/lib/graph.js';
import { prepareParking, rank, title, feeLabel, capLabel, accessLabel, KIND_LABEL } from '../app/lib/parking.js';
import { toXY } from '../app/lib/geo.js';
const load = (f) => JSON.parse(fs.readFileSync(new URL('../app/data/' + f, import.meta.url), 'utf8'));
let t = Date.now();
const roads = load('roads.json'), parkingRaw = load('parking.json'), places = load('places.json');
console.log('load ms', Date.now() - t); t = Date.now();
const graph = buildGraph(roads); console.log('graph ms', Date.now() - t, 'nodes', graph.nodes, 'edges', graph.edges); t = Date.now();
const search = buildSearch(places); console.log('search ms', Date.now() - t, 'entries', search.size);
const parks = prepareParking(parkingRaw);
const F = { kind: 'all', freeOnly: false, noCustomers: false, showPrivate: false };
const queries = process.argv.slice(2).length ? process.argv.slice(2) : ['trg slobode', 'Bulevar oslobođenja 100', 'bulevar oslobodjenja 46', 'бул ослобођења 30', 'promenada', 'strand', 'štrand', 'zmaj jovina 4', 'spens', 'железничка станица', 'futoska 10', 'futoška pijaca', 'narodnog fronta 53', 'lidl', 'dunavski park', 'petrovaradinska tvrdjava', 'limanski park', 'big', 'riblja pijaca', 'bulevar evrope 22', 'nova 14', 'bulvar oslobodenja 12', '45.2551, 19.8452', 'https://www.google.com/maps/place/x/@45.2478,19.8369,17z', 'liman', 'kisacka 3', 'jevrejska 10'];
for (const q of queries) {
  t = Date.now(); const res = search.query(q, { x: 0, y: 0 }); const ms = Date.now() - t;
  console.log(`\n? ${q}  (${ms} ms)`);
  res.slice(0, 4).forEach((r, i) => console.log(`   ${i + 1}. ${r.title}  — ${r.sub}  [${r.type}] ${r.lat?.toFixed(5)},${r.lon?.toFixed(5)}`));
  const top = res[0];
  if (top && top.lat) {
    const [x, y] = toXY(top.lat, top.lon); t = Date.now();
    const { list, total } = rank(parks, graph, { x, y }, F, 5);
    console.log(`   parking (${Date.now() - t} ms, ${total} in reach):`);
    for (const r of list) console.log(`     ${String(r.mins).padStart(2)} мин ${String(Math.round(r.walk)).padStart(4)} м (по прямой ${Math.round(r.straight)}) ${r.approx ? '~' : ' '} ${KIND_LABEL[r.p.kind]} · ${title(r.p)} · ${feeLabel(r.p)} · ${capLabel(r.p)} ${accessLabel(r.p)}`);
  }
}
