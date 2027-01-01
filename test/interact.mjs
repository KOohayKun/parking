// Interaction checks in headless Chrome: filters, tapping a parking place, long press, "point at the map" mode, navigator choice.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
const require = createRequire('/opt/npm-tools/node_modules/');
const { chromium } = require('playwright');
const ROOT = path.resolve('app');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.css': 'text/css' };
const server = http.createServer((req, res) => {
  const p = path.join(ROOT, decodeURIComponent(req.url.split('?')[0].replace(/\/$/, '/index.html')));
  if (!p.startsWith(ROOT) || !fs.existsSync(p)) { res.writeHead(404); res.end('nf'); return; }
  res.writeHead(200, { 'content-type': TYPES[path.extname(p)] || 'application/octet-stream' });
  fs.createReadStream(p).pipe(res);
}).listen(8766);
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 780 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'ru-RU' });
const page = await ctx.newPage();
const errs = [];
page.on('pageerror', (e) => errs.push(String(e.message).slice(0, 300)));
await page.route('**/*', (route) => {
  const u = route.request().url();
  if (u.includes('maplibre-gl.min.js')) return route.fulfill({ path: 'node_modules/maplibre-gl/dist/maplibre-gl.js', contentType: 'text/javascript' });
  if (u.includes('maplibre-gl.min.css')) return route.fulfill({ path: 'node_modules/maplibre-gl/dist/maplibre-gl.css', contentType: 'text/css' });
  if (u.startsWith('http://localhost:8766')) return route.continue();
  return route.abort();
});
await page.goto('http://localhost:8766/');
await page.waitForFunction(() => window.__parking && window.__parking.map && window.__parking.map.loaded(), null, { timeout: 60000 });
await page.waitForTimeout(1500);
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? '  — ' + extra : ''));
const rows = () => page.locator('#results .res').count();
const firstSub = async () => (await page.locator('#results .res-sub').first().innerText()).replace(/\s+/g, ' ');

// 0. nothing but the map and the search until a place is chosen
ok('starts with a clean map: no example, no list', (await page.evaluate(() => window.__parking.state.dest)) === null && !(await page.locator('#sheet').isVisible()));

// 1. search by typing + Enter
await page.fill('#q', 'narodnog fronta 53'); await page.waitForTimeout(250); await page.keyboard.press('Enter'); await page.waitForTimeout(1500);
ok('search sets destination', (await page.locator('#dest-title').innerText()) === 'Narodnog fronta 53', await page.locator('#dest-title').innerText());
const n0 = await rows(); ok('results listed', n0 >= 5, n0 + ' rows');
const shape = await page.evaluate(() => { const r = document.getElementById('results'); const sheet = document.getElementById('sheet'); return { wide: r.scrollWidth > r.clientWidth + 50, part: sheet.offsetHeight / innerHeight, signs: document.querySelectorAll('.mk svg.sig').length, digits: [...document.querySelectorAll('.mk')].some((m) => /\d/.test(m.textContent)) }; });
ok('results are a row of cards at the bottom', shape.wide && shape.part < 0.5, `sheet takes ${Math.round(shape.part * 100)} % of the screen`);
ok('markers show the kind of parking, not numbers', shape.signs >= 5 && !shape.digits, shape.signs + ' signs');

// 2. filters
await page.locator('.chip[data-kind="street"]').click(); await page.waitForTimeout(400);
const subs = await page.locator('#results .res-sub').allInnerTexts();
ok('street filter', subs.length > 0 && subs.every((t) => /Вдоль улицы|бесплатно|платно|оплата/.test(t)) && (await page.locator('#results .res.k-street').count()) === subs.length, subs.length + ' street rows');
await page.locator('.chip[data-flag="freeOnly"]').click(); await page.waitForTimeout(400);
const subs2 = await page.locator('#results .res-sub').allInnerTexts();
ok('free-only filter', subs2.every((t) => t.includes('бесплатно')), subs2.length + ' rows; first: ' + (subs2[0] || '').replace(/\s+/g, ' '));
await page.locator('.chip[data-kind="garage"]').click(); await page.waitForTimeout(400);
ok('empty state with reset button', (await rows()) === 0 && (await page.locator('#reset-filters').count()) === 1, (await page.locator('#empty').innerText()).slice(0, 60));
await page.locator('#reset-filters').click(); await page.waitForTimeout(400);
ok('reset filters', (await rows()) === n0);

// 3. tap a parking place on the map that is not in the list
await page.evaluate(() => window.__parking.map.jumpTo({ zoom: 15.2 })); await page.waitForTimeout(900);
const target = await page.evaluate(() => {
  const P = window.__parking; const map = P.map; const inList = new Set(P.ranked.list.map((r) => r.p.index));
  const b = map.getBounds(); const r = map.getContainer().getBoundingClientRect();
  for (const p of P.data.parks) {
    if (inList.has(p.index) || p.access === 'p' || p.access === 'q' || !p.raw.g || p.isLine) continue;
    if (p.lat < b.getSouth() || p.lat > b.getNorth() || p.lon < b.getWest() || p.lon > b.getEast()) continue;
    const pt = map.project([p.lon, p.lat]);
    if (pt.y < 130 || pt.y > r.height * 0.5 - 60 || pt.x < 30 || pt.x > r.width - 70) continue; // clear of the search bar, the tools and the attribution link
    return { i: p.index, x: pt.x, y: pt.y, name: p.name || p.street };
  }
  return null;
});
if (target) {
  await page.touchscreen.tap(target.x, target.y); await page.waitForTimeout(700);
  const tag = await page.locator('.picked-tag').count();
  const on = await page.locator('.res.on').getAttribute('data-i').catch(() => null);
  ok('tap on a parking place selects it', tag === 1 && +on === target.i, `index ${target.i} (${target.name}) → selected ${on}`);
} else console.log('SKIP tap test: no off-list parking in view');

// 4. long press sets the destination
const before = await page.locator('#dest-title').innerText();
const cdp = await ctx.newCDPSession(page);
await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 120, y: 300 }] });
await page.waitForTimeout(800);
await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
await page.waitForTimeout(1200);
const after = await page.locator('#dest-title').innerText();
ok('long press sets a new destination', after !== before && after.startsWith('Точка'), after + ' / ' + await page.locator('#dest-sub').innerText());

// 5. point-at-the-map mode
await page.locator('#pick').click(); await page.waitForTimeout(200);
ok('pick mode shows crosshair and hides the sheet', (await page.locator('#cross').isVisible()) && !(await page.locator('#sheet').isVisible()));
await page.evaluate(() => window.__parking.map.jumpTo({ center: [19.8336, 45.2671], zoom: 16 }));
await page.locator('#pick-ok').click(); await page.waitForTimeout(1200);
const d = await page.evaluate(() => window.__parking.state.dest);
ok('pick mode uses the map centre', Math.abs(d.lat - 45.2671) < 0.0006 && Math.abs(d.lon - 19.8336) < 0.0006, `${d.lat.toFixed(5)}, ${d.lon.toFixed(5)} · ${d.label}`);

// 6. navigator preference changes the link to the navigator app
await page.locator('#about-open').click(); await page.locator('label:has(#nav-waze)').click(); await page.locator('#about-close').click(); await page.waitForTimeout(300);
await page.locator('.btn.route').first().click(); await page.waitForTimeout(900);
const href = await page.locator('#route-view .go').first().getAttribute('href');
await page.locator('#route-back').click(); await page.waitForTimeout(500);
ok('navigator choice applies', href.startsWith('https://waze.com/ul?ll='), href);

// 7. sheet sizes
const h0 = await page.locator('#sheet').evaluate((e) => e.offsetHeight);
await page.locator('#handle').click(); await page.waitForTimeout(400);
const h1 = await page.locator('#sheet').evaluate((e) => e.offsetHeight);
ok('handle changes the sheet size', h1 !== h0, `${h0} → ${h1}`);
ok('fully open, the cards stack into a list', await page.evaluate(() => { const r = document.getElementById('results'); return document.getElementById('sheet').classList.contains('list') && r.scrollWidth <= r.clientWidth + 2; }));
// dragging the header moves the sheet and it settles on the nearest height
const grip = await page.locator('#dest-title').boundingBox();
await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 200, y: grip.y + 10 }] });
for (let k = 1; k <= 8; k++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 200, y: grip.y + 10 + k * 60 }] }); await page.waitForTimeout(30); }
const hMid = await page.locator('#sheet').evaluate((e) => e.offsetHeight);
await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await page.waitForTimeout(500);
const h2 = await page.locator('#sheet').evaluate((e) => e.offsetHeight);
const sheetNow = await page.evaluate(() => window.__parking.state.sheet);
ok('dragging the header moves the sheet', hMid < h1 - 100 && h2 < h1 && ['low', 'half'].includes(sheetNow), `${h1} → ${hMid} while dragging → ${h2} (${sheetNow})`);

// 7b. route inside the page
await page.evaluate(() => { localStorage.clear(); const P = window.__parking; P.state.origin = null; P.state.home = null; });
await page.fill('#q', 'bulevar oslobodjenja 100'); await page.waitForTimeout(250); await page.keyboard.press('Enter'); await page.waitForTimeout(1400);
await page.locator('.btn.route').first().click(); await page.waitForTimeout(1200);
let R = await page.evaluate(() => { const r = window.__parking.route; return r && { drive: !!r.drive, walk: r.walk && Math.round(r.walk.meters), ranked: Math.round(r.entry.walk) }; });
ok('route view opens with the walk from the parking place', !!R && !R.drive && R.walk > 0 && (await page.locator('#route-view').isVisible()) && !(await page.locator('#list-view').isVisible()), JSON.stringify(R));
ok('no link to Google Maps is needed to see the way', (await page.locator('#route-view .leg.walk').count()) === 1 && (await page.locator('#route-view .leg.none').count()) === 1);
// start point picked on the map
await page.locator('[data-from="map"]').click(); await page.waitForTimeout(300);
ok('picking the start shows the crosshair', (await page.locator('#cross').isVisible()) && (await page.locator('#pick-ok').innerText()) === 'Еду отсюда');
await page.evaluate(() => window.__parking.map.jumpTo({ center: [19.8075, 45.2515], zoom: 15 }));
await page.locator('#pick-ok').click(); await page.waitForTimeout(1500);
R = await page.evaluate(() => { const P = window.__parking; const r = P.route; return r && r.drive && { km: +(r.drive.meters / 1000).toFixed(1), min: Math.round(r.drive.seconds / 60), steps: r.drive.steps.length, pts: r.drive.coords.length, origin: P.state.origin.label, dest: P.state.dest.label }; });
ok('driving route from the picked point', !!R && R.km > 1 && R.km < 12 && R.steps >= 2 && R.dest === 'Bulevar oslobođenja 100', JSON.stringify(R));
const total = await page.locator('#route-total').innerText();
ok('total time shown', /≈ \d+ мин до места: \d+ на машине и \d+ пешком/.test(total), total);
const drawn = await page.evaluate(() => { const m = window.__parking.map; const f = m.getSource('route').serialize().data.features; return f.map((x) => x.properties.k + ':' + x.geometry.coordinates.length).join(' '); });
ok('both legs drawn on the map', /d:\d+ w:\d+/.test(drawn), drawn);
await page.locator('[data-act="save-home"]').click(); await page.waitForTimeout(300);
const home = await page.evaluate(() => ({ home: window.__parking.state.home, kind: window.__parking.state.origin.kind, stored: JSON.parse(localStorage.getItem('parking-ns:v1')).home }));
ok('start point saved as home', !!home.home && home.kind === 'home' && !!home.stored && (await page.locator('[data-from="home"][aria-pressed="true"]').count()) === 1, home.home && home.home.label);
// start typed as an address
await page.locator('[data-from="search"]').click(); await page.fill('#q', 'futoska 100'); await page.waitForTimeout(300); await page.keyboard.press('Enter'); await page.waitForTimeout(1200);
const o2 = await page.evaluate(() => ({ o: window.__parking.state.origin, dest: window.__parking.state.dest.label, q: document.getElementById('q').value, steps: window.__parking.route.drive && window.__parking.route.drive.steps.length }));
ok('start typed as an address keeps the destination', o2.o.kind === 'address' && o2.o.label.startsWith('Futoška 100') && o2.dest === 'Bulevar oslobođenja 100' && o2.q === 'Bulevar oslobođenja 100' && o2.steps >= 2, JSON.stringify(o2));
await page.locator('[data-from="home"]').click(); await page.waitForTimeout(800);
ok('home chip switches the start back', (await page.evaluate(() => window.__parking.state.origin.kind)) === 'home');
await page.screenshot({ path: 'test/shots/t-route.png' });
await page.locator('#route-back').click(); await page.waitForTimeout(800);
ok('back returns to the list', (await page.locator('#list-view').isVisible()) && (await rows()) >= 5 && (await page.evaluate(() => window.__parking.route)) === null);
// next time the route starts from home by itself
await page.locator('.btn.route').nth(1).click(); await page.waitForTimeout(1200);
ok('next route starts from home at once', await page.evaluate(() => { const P = window.__parking; return !!P.route && !!P.route.drive && P.state.origin.kind === 'home'; }));
ok('route open again', await page.locator('#route-view').isVisible());
await page.goBack(); await page.waitForTimeout(700);
ok('the Back button of the phone closes the route and stays on the page', (await page.locator('#list-view').isVisible()) && page.url().startsWith('http://localhost:8766') && (await rows()) >= 5);

// 7c. straight to the place, and from there to the nearest parking place
await page.locator('#go-direct').click(); await page.waitForTimeout(1200);
const D1 = await page.evaluate(() => { const r = window.__parking.route; return r && { direct: !!r.entry.direct, drive: !!r.drive, walk: !!r.walk, head: document.getElementById('route-eyebrow').textContent }; });
ok('"Ехать сюда" routes to the place itself', !!D1 && D1.direct && D1.drive && !D1.walk && D1.head === 'Маршрут до места', JSON.stringify(D1));
await page.locator('[data-act="to-parking"]').click(); await page.waitForTimeout(1200);
const D2 = await page.evaluate(() => { const W = window.__parking; const r = W.route; return r && { direct: !!r.entry.direct, same: r.entry.p && r.entry.p.index === W.ranked.list[0].p.index, walk: !!r.walk }; });
ok('one tap switches the route to the nearest parking place', !!D2 && !D2.direct && D2.same && D2.walk, JSON.stringify(D2));
await page.locator('[data-act="to-dest"]').click(); await page.waitForTimeout(900);
ok('and back to the place itself', await page.evaluate(() => !!window.__parking.route.entry.direct));
await page.locator('#route-back').click(); await page.waitForTimeout(500);

// 8. pasted coordinates
await page.fill('#q', '45.2478, 19.8369'); await page.waitForTimeout(250); await page.keyboard.press('Enter'); await page.waitForTimeout(1000);
ok('coordinates accepted', (await page.locator('#dest-title').innerText()).startsWith('45.2478'));
await page.screenshot({ path: 'test/shots/8-after-tests.png' });
console.log('page errors:', errs.length, errs.slice(0, 5));
await ctx.close();

// 9. when the page may see the viewer's position (its own address, permission given): route from "my place", updated as the position moves
const ctx2 = await browser.newContext({ viewport: { width: 412, height: 860 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'ru-RU', permissions: ['geolocation'], geolocation: { latitude: 45.2396, longitude: 19.8227 } });
const p2 = await ctx2.newPage();
const errs2 = [];
p2.on('pageerror', (e) => errs2.push(String(e.message).slice(0, 300)));
await p2.route('**/*', (route) => {
  const u = route.request().url();
  if (u.includes('maplibre-gl.min.js')) return route.fulfill({ path: 'node_modules/maplibre-gl/dist/maplibre-gl.js', contentType: 'text/javascript' });
  if (u.startsWith('http://localhost:8766')) return route.continue();
  return route.abort();
});
await p2.goto('http://localhost:8766/');
await p2.waitForFunction(() => window.__parking && window.__parking.map && window.__parking.map.loaded(), null, { timeout: 60000 });
await p2.waitForTimeout(1200);
ok('position button appears when the browser allows it', await p2.locator('#locate').isVisible());
await p2.fill('#q', 'spens'); await p2.waitForTimeout(250); await p2.keyboard.press('Enter'); await p2.waitForTimeout(1400);
await p2.locator('.btn.route').first().click(); await p2.waitForTimeout(2500);
let G = await p2.evaluate(() => { const P = window.__parking; return { kind: P.state.origin && P.state.origin.kind, km: P.route && P.route.drive && +(P.route.drive.meters / 1000).toFixed(2), dot: !!document.querySelector('.gps'), chip: !!document.querySelector('[data-from="gps"][aria-pressed="true"]') }; });
ok('route starts from the current position', G.kind === 'gps' && G.km > 0.5 && G.dot && G.chip, JSON.stringify(G));
await p2.screenshot({ path: 'test/shots/t-gps.png' });
await ctx2.setGeolocation({ latitude: 45.2432, longitude: 19.8318 }); await p2.waitForTimeout(3500);
const G2 = await p2.evaluate(() => { const P = window.__parking; return { km: P.route && P.route.drive && +(P.route.drive.meters / 1000).toFixed(2), lat: P.state.origin.lat }; });
ok('route follows the position as it moves', Math.abs(G2.lat - 45.2432) < 0.0005 && G2.km > 0 && G2.km < G.km, `${G.km} km → ${G2.km} km`);
console.log('page errors (position run):', errs2.length, errs2.slice(0, 5));
await browser.close(); server.close();
