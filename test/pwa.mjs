// The installable build: served from a sub-folder like on a real host, with no access to anything else.
import { createRequire } from 'node:module';
import fs from 'node:fs'; import http from 'node:http'; import path from 'node:path';
const require = createRequire('/opt/npm-tools/node_modules/');
const { chromium } = require('playwright');
const ROOT = path.resolve('pwa'); const BASE = '/parking/';
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.css': 'text/css', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.woff2': 'font/woff2' };
let online = true;
const server = http.createServer((req, res) => {
  const u = decodeURIComponent(req.url.split('?')[0]);
  if (!online || !u.startsWith(BASE)) { res.writeHead(online ? 404 : 503); res.end('x'); return; }
  const p = path.join(ROOT, u.slice(BASE.length).replace(/^$/, 'index.html').replace(/\/$/, '/index.html'));
  if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end('nf'); return; }
  res.writeHead(200, { 'content-type': TYPES[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(res);
}).listen(8769);
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 412, height: 860 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'ru-RU', permissions: ['geolocation'], geolocation: { latitude: 45.2492, longitude: 19.8179 } });
const page = await ctx.newPage();
const errs = []; const outside = new Set();
page.on('pageerror', (e) => errs.push(String(e.message).slice(0, 300)));
page.on('request', (r) => { const u = r.url(); if (!u.startsWith('http://localhost:8769') && !u.startsWith('blob:') && !u.startsWith('data:') && !u.startsWith('glyph:')) outside.add(new URL(u).host); });
const ok = (name, cond, extra = '') => console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? '  — ' + extra : ''));
const ready = () => page.waitForFunction(() => window.__parking && window.__parking.state.dest && window.__parking.map && window.__parking.map.loaded(), null, { timeout: 60000 });
const t0 = Date.now();
await page.goto('http://localhost:8769' + BASE); await ready();
const first = Date.now() - t0;
await page.waitForTimeout(2500);
ok('starts from a sub-folder address', true, `ready in ${first} ms`);
ok('asks nothing from other sites', outside.size === 0, [...outside].join(', '));
const fonts = await page.evaluate(async () => { await document.fonts.ready; return [document.fonts.check('700 16px "Sofia Sans"', 'Парковка Šč'), document.fonts.check('800 24px "Sofia Sans Condensed"', 'Парковка Šč'), [...document.fonts].filter((f) => f.status === 'loaded').length]; });
ok('own fonts are used', fonts[2] >= 4, `${fonts[2]} font files loaded`); // check() is false until every script in the sample has been needed on screen
const sw = await page.evaluate(async () => { const reg = await navigator.serviceWorker.ready; const keys = await caches.keys(); const c = await caches.open(keys[0]); return { scope: reg.scope, state: reg.active && reg.active.state, caches: keys, files: (await c.keys()).length }; });
ok('offline copy stored on the device', sw.state === 'activated' && sw.scope.endsWith(BASE) && sw.files >= 40, `${sw.files} files in ${sw.caches.join(', ')}`);
const man = await page.evaluate(async () => { const href = document.querySelector('link[rel=manifest]').href; const m = await (await fetch(href)).json(); const icons = await Promise.all(m.icons.map(async (i) => (await fetch(new URL(i.src, href))).ok)); return { name: m.name, display: m.display, start: m.start_url, icons }; });
ok('manifest and icons are in place', man.display === 'standalone' && man.icons.every(Boolean) && man.icons.length === 3, JSON.stringify(man));
const cdp = await ctx.newCDPSession(page);
const inst = await cdp.send('Page.getInstallabilityErrors').catch((e) => ({ error: e.message }));
ok('browser reports no obstacles to installing', Array.isArray(inst.installabilityErrors) && inst.installabilityErrors.filter((e) => e.errorId !== 'in-incognito').length === 0, JSON.stringify(inst.installabilityErrors || inst));
ok('position button is available', await page.locator('#locate').isVisible());

// no network at all: the second launch must work the same
online = false; await ctx.setOffline(true);
const t1 = Date.now();
await page.reload(); await ready(); await page.waitForTimeout(800);
ok('launches with no network', true, `ready in ${Date.now() - t1} ms`);
await page.fill('#q', 'zmaj jovina 4'); await page.waitForTimeout(250); await page.keyboard.press('Enter'); await page.waitForTimeout(1300);
await page.locator('.btn.route').first().click(); await page.waitForTimeout(2200);
const r = await page.evaluate(() => { const W = window.__parking; return { dest: W.state.dest.label, km: W.route && W.route.drive && +(W.route.drive.meters / 1000).toFixed(1), origin: W.state.origin && W.state.origin.kind }; });
ok('search and route work with no network', r.dest === 'Zmaj Jovina 4' && r.km > 0.5 && r.origin === 'gps', JSON.stringify(r));
await page.screenshot({ path: 'test/shots/p-offline-route.png' });
console.log('page errors:', errs.length, errs.slice(0, 5));
await browser.close(); server.close();
