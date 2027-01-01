// A simulated drive: the position is moved along the route, off it, to the parking place and on foot to the destination.
import { createRequire } from 'node:module';
import fs from 'node:fs'; import http from 'node:http'; import path from 'node:path';
const require = createRequire('/opt/npm-tools/node_modules/');
const { chromium } = require('playwright');
const ROOT = path.resolve(process.argv[2] || 'app');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.css': 'text/css', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.woff2': 'font/woff2' };
const server = http.createServer((req, res) => { const p = path.join(ROOT, decodeURIComponent(req.url.split('?')[0].replace(/\/$/, '/index.html'))); if (!p.startsWith(ROOT) || !fs.existsSync(p)) { res.writeHead(404); res.end('nf'); return; } res.writeHead(200, { 'content-type': TYPES[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(res); }).listen(8768);
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox'] });
const START = { latitude: 45.24919, longitude: 19.81788 }; // Futoška 100
const ctx = await browser.newContext({ viewport: { width: 412, height: 860 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'ru-RU', permissions: ['geolocation'], geolocation: START });
const page = await ctx.newPage();
const errs = []; page.on('pageerror', (e) => errs.push(String(e.message).slice(0, 300)));
const clips = []; page.on('request', (r) => { const m = /\/voice\/(\w+)\/([\w-]+)\.mp3/.exec(r.url()); if (m) clips.push(m[2]); });
await page.route('**/*', (route) => { const u = route.request().url(); if (u.includes('maplibre-gl.min.js')) return route.fulfill({ path: 'node_modules/maplibre-gl/dist/maplibre-gl.js', contentType: 'text/javascript' }); if (u.startsWith('http://localhost:8768')) return route.continue(); return route.abort(); });
await page.goto('http://localhost:8768/');
await page.waitForFunction(() => window.__parking && window.__parking.map && window.__parking.map.loaded(), null, { timeout: 60000 });
await page.waitForTimeout(1000);
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? '  — ' + extra : ''));
const P = (fn, arg) => page.evaluate(fn, arg);
const banner = async () => ({ dist: await page.locator('#nav-dist').innerText(), text: await page.locator('#nav-text').innerText(), eta: await page.locator('#nav-eta').innerText(), left: await page.locator('#nav-left').innerText() });
// metres between two lon/lat points (flat, good enough here)
const M = (a, b) => Math.hypot((a[0] - b[0]) * 78370, (a[1] - b[1]) * 110540);
async function follow(coords, from, to, stepM, each) {
  let walked = 0; let total = 0; for (let i = 1; i < coords.length; i++) total += M(coords[i - 1], coords[i]);
  let next = from * total; const end = to * total;
  for (let i = 1; i < coords.length && next <= end; i++) {
    const seg = M(coords[i - 1], coords[i]);
    while (next <= walked + seg && next <= end) {
      const t = seg ? (next - walked) / seg : 0;
      const lon = coords[i - 1][0] + (coords[i][0] - coords[i - 1][0]) * t, lat = coords[i - 1][1] + (coords[i][1] - coords[i - 1][1]) * t;
      await ctx.setGeolocation({ latitude: lat, longitude: lon, accuracy: 8 }); await page.waitForTimeout(140);
      if (each) await each(next / total);
      next += stepM;
    }
    walked += seg;
  }
}

await page.fill('#q', 'bulevar oslobodjenja 100'); await page.waitForTimeout(250); await page.keyboard.press('Enter'); await page.waitForTimeout(1300);
await page.locator('.btn.route').first().click(); await page.waitForTimeout(2000);
ok('route from the current position is ready', await P(() => { const r = window.__parking.route; return !!r && !!r.drive && window.__parking.state.origin.kind === 'gps'; }));
ok('start button is offered', (await page.locator('[data-act="go"]').count()) === 1);
await page.locator('[data-act="go"]').click(); await page.waitForTimeout(1200);
const A = await P(() => { const W = window.__parking; return { on: W.nav.on, coords: W.route.drive.coords, steps: W.route.drive.steps.map((s) => [s.turn, s.name, Math.round(s.at)]), km: W.route.drive.meters / 1000 }; });
ok('guidance started', A.on && (await page.locator('#nav-top').isVisible()) && (await page.locator('#nav-bar').isVisible()) && !(await page.locator('#sheet').isVisible()), `${A.km.toFixed(1)} km, steps ${JSON.stringify(A.steps)}`);
const first = await banner();
ok('first instruction names the first manoeuvre', /Разворот|Налево|Направо|Прямо/.test(first.text) && /м|км|Сейчас/.test(first.dist), JSON.stringify(first));
await page.screenshot({ path: 'test/shots/n1-start.png' });

// drive the first 45 % of the route
const seen = new Set(); let lastS = -1; let mono = true; let bearings = new Set();
await follow(A.coords, 0.02, 0.45, 35, async () => {
  const st = await P(() => ({ s: window.__parking.nav.s, b: Math.round(window.__parking.map.getBearing() / 20) }));
  if (st.s < lastS - 15) mono = false; lastS = st.s; bearings.add(st.b);
  seen.add((await page.locator('#nav-text').innerText()));
});
await page.waitForTimeout(1000);
const mid = await banner();
ok('position advances along the route', mono && lastS > A.km * 1000 * 0.35, `s = ${Math.round(lastS)} m of ${Math.round(A.km * 1000)}`);
ok('instructions change as turns are passed', seen.size >= 2, [...seen].join(' → '));
ok('map turns to the direction of travel', bearings.size >= 2, 'bearing buckets ' + [...bearings].join(','));
ok('time and distance count down', parseFloat(mid.left.replace(',', '.')) < A.km, `${mid.eta} · ${mid.left}`);
await page.screenshot({ path: 'test/shots/n2-driving.png' });
const dot = await P(() => { const e = document.querySelector('.gps'); return !!e && e.classList.contains('dir'); });
ok('position dot shows the direction', dot);

// leave the route: 160 m to the side, twice
const here = await P(() => [window.__parking.geo.pos.lon, window.__parking.geo.pos.lat]);
const before = await P(() => window.__parking.route.drive.coords.length + ':' + window.__parking.route.drive.coords[0].join(','));
for (const k of [1, 2, 3]) { await ctx.setGeolocation({ latitude: here[1] + 0.00145, longitude: here[0] + 0.0004 * k, accuracy: 8 }); await page.waitForTimeout(500); }
const after = await P(() => { const W = window.__parking; const c = W.route.drive.coords; return { key: c.length + ':' + c[0].join(','), s: Math.round(W.nav.s), on: W.nav.on, first: c[0], pos: [W.geo.pos.lon, W.geo.pos.lat], km: W.route.drive.meters / 1000, coords: c }; });
ok('leaving the route builds a new one from the new position', after.on && after.key !== before && M(after.first, after.pos) < 120, `new route ${after.km.toFixed(1)} km, starts ${Math.round(M(after.first, after.pos))} m from the position`);
await page.screenshot({ path: 'test/shots/n3-rerouted.png' });

// a vague position must not trigger a new route
const key2 = after.key;
await ctx.setGeolocation({ latitude: after.pos[1] + 0.002, longitude: after.pos[0], accuracy: 400 }); await page.waitForTimeout(500);
await ctx.setGeolocation({ latitude: after.pos[1] + 0.002, longitude: after.pos[0] + 0.0002, accuracy: 400 }); await page.waitForTimeout(500);
ok('an imprecise position does not rebuild the route', (await P(() => { const c = window.__parking.route.drive.coords; return c.length + ':' + c[0].join(','); })) === key2);

// drive the new route to the end: arrival at the parking place switches to the walk
await follow(after.coords, 0.03, 1, 40);
await page.waitForTimeout(1200);
const W1 = await P(() => { const W = window.__parking; return { on: W.nav.on, phase: W.nav.phase, walk: W.route.walk && W.route.walk.coords, bearing: Math.round(W.map.getBearing()) }; });
const wb = await banner();
ok('arriving at the parking place switches to the walk', W1.on && W1.phase === 'walk' && /пешком до места/.test(wb.text) && /пешком/.test(wb.eta), JSON.stringify(wb));
await page.screenshot({ path: 'test/shots/n4-walk.png' });
if (W1.walk) await follow(W1.walk, 0.1, 1, 12);
await page.waitForTimeout(1200);
const end = await P(() => ({ on: window.__parking.nav.on, toast: document.getElementById('toast').textContent, sheet: !document.getElementById('sheet').hidden && getComputedStyle(document.getElementById('sheet')).display !== 'none', bearing: Math.round(window.__parking.map.getBearing()) }));
ok('reaching the destination ends the guidance', !end.on && /Ты на месте/.test(end.toast) && end.sheet, JSON.stringify(end));

// "parking near me"
await page.locator('#route-back').click(); await page.waitForTimeout(500);
await page.locator('#q').click(); await page.locator('#q-clear').click().catch(() => {}); await page.waitForTimeout(300);
const item = page.locator('#sug li[role="option"]').first();
ok('search offers parking near me', (await item.innerText()).includes('Парковки рядом со мной'));
await item.click(); await page.waitForTimeout(1200);
const nm = await P(() => ({ label: window.__parking.state.dest.label, n: window.__parking.ranked.list.length, d: Math.round(window.__parking.ranked.list[0].walk) }));
ok('parking near me uses the current position', nm.label === 'Рядом со мной' && nm.n > 0, `${nm.n} places, nearest ${nm.d} m`);
ok('prompts are spoken with the recorded voice', clips.includes('go') && clips.some((c) => c.startsWith('far-')) && clips.some((c) => c.startsWith('near-')) && clips.includes('reroute') && clips.includes('parked'), [...new Set(clips)].join(' '));

// straight to the place; on the way one tap turns the guidance to the nearest parking place
await ctx.setGeolocation({ ...START, accuracy: 8 }); await page.waitForTimeout(600);
await page.fill('#q', 'zmaj jovina 4'); await page.waitForTimeout(250); await page.keyboard.press('Enter'); await page.waitForTimeout(1300);
await page.locator('#go-direct').click(); await page.waitForTimeout(1500);
await page.locator('[data-act="go"]').click(); await page.waitForTimeout(1500);
const G1 = await P(() => { const W = window.__parking; return { on: W.nav.on, direct: !!W.route.entry.direct, cls: document.body.className, coords: W.route.drive.coords }; });
ok('guidance straight to the place', G1.on && G1.direct && /direct/.test(G1.cls) && (await page.locator('#nav-park').isVisible()) && /до места|Направо|Налево|Прямо|Разворот/.test((await banner()).text), (await banner()).text);
await follow(G1.coords, 0.02, 0.3, 40);
await page.screenshot({ path: 'test/shots/n5-direct.png' });
await page.locator('#nav-park').click(); await page.waitForTimeout(1200);
const G2 = await P(() => { const W = window.__parking; return { on: W.nav.on, direct: !!W.route.entry.direct, park: W.route.entry.p && W.route.entry.p.index, best: W.ranked.list[0].p.index, cls: document.body.className, from: W.route.drive.coords[0], pos: [W.geo.pos.lon, W.geo.pos.lat] }; });
ok('the P button turns the guidance to the nearest parking place', G2.on && !G2.direct && G2.park === G2.best && !/direct/.test(G2.cls) && M(G2.from, G2.pos) < 120 && clips.includes('topark'), `parking #${G2.park}, route starts ${Math.round(M(G2.from, G2.pos))} m from the car`);
await page.locator('#nav-stop').click(); await page.waitForTimeout(600);
ok('stop returns to the route view', !(await P(() => window.__parking.nav.on)) && (await page.locator('#route-view').isVisible()));
console.log('page errors:', errs.length, errs.slice(0, 5));
await browser.close(); server.close();
