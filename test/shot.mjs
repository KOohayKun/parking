// Drive the page in headless Chrome and save screenshots.  node test/shot.mjs [scenario]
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
}).listen(8765);
const out = 'test/shots'; fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox'] });
const logs = [];
async function open(opts) {
  const ctx = await browser.newContext(opts);
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(`[${m.type()}] ${m.text().slice(0, 300)}`); });
  page.on('pageerror', (e) => logs.push('[pageerror] ' + String(e.message).slice(0, 400)));
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.includes('cdnjs.cloudflare.com/ajax/libs/maplibre-gl/4.7.1/maplibre-gl.min.js')) return route.fulfill({ path: 'node_modules/maplibre-gl/dist/maplibre-gl.js', contentType: 'text/javascript' });
    if (u.includes('maplibre-gl.min.css')) return route.fulfill({ path: 'node_modules/maplibre-gl/dist/maplibre-gl.css', contentType: 'text/css' });
    if (u.startsWith('http://localhost:8765')) return route.continue();
    return route.abort();
  });
  const t0 = Date.now();
  await page.goto('http://localhost:8765/', { waitUntil: 'load' });
  await page.waitForFunction(() => window.__parking && window.__parking.map && window.__parking.map.loaded(), null, { timeout: 60000 }).catch((e) => logs.push('wait failed: ' + e.message.slice(0, 200)));
  await page.waitForTimeout(1500);
  return { ctx, page, ms: Date.now() - t0 };
}
const idle = async (page, ms = 1300) => { await page.waitForTimeout(ms); };
const phone = { viewport: { width: 412, height: 860 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: 'light', locale: 'ru-RU' };
const which = process.argv[2] || 'all';
if (which === 'all' || which === 'phone') {
  const { page, ctx, ms } = await open(phone);
  console.log('phone ready in', ms, 'ms');
  await page.screenshot({ path: out + '/1-start.png' });
  await page.fill('#q', 'bulevar oslobodjenja 100');
  await idle(page, 400);
  await page.screenshot({ path: out + '/2-suggest.png' });
  await page.keyboard.press('Enter');
  await idle(page, 1800);
  await page.screenshot({ path: out + '/3-results.png' });
  await page.locator('.res-main').first().click();
  await idle(page, 1500);
  await page.screenshot({ path: out + '/4-selected.png' });
  console.log('first row:', (await page.locator('.res').first().innerText()).replace(/\n+/g, ' | ').slice(0, 300));
  console.log('summary:', await page.locator('#summary').innerText());
  // route: no start point yet, then a start typed as an address
  await page.locator('.btn.route').first().click();
  await idle(page, 1600);
  await page.screenshot({ path: out + '/5-route-walk.png' });
  await page.locator('[data-from="search"]').click();
  await page.fill('#q', 'futoska 100'); await idle(page, 400);
  await page.screenshot({ path: out + '/6-route-from.png' });
  await page.keyboard.press('Enter');
  await idle(page, 2200);
  await page.screenshot({ path: out + '/7-route.png' });
  console.log('route head:', (await page.locator('#route-head').innerText()).replace(/\n+/g, ' | '));
  console.log('route view:', (await page.locator('#route-view').innerText()).replace(/\n+/g, ' | ').slice(0, 600));
  await page.locator('#route-back').click(); await idle(page, 700);
  await page.locator('#go-direct').click(); await idle(page, 1800);
  await page.screenshot({ path: out + '/8-direct.png' });
  console.log('direct view:', (await page.locator('#route-head').innerText()).replace(/\n+/g, ' | '), '||', (await page.locator('.leg.swap').innerText()).replace(/\n+/g, ' | '));
  await page.locator('#route-back').click(); await idle(page, 500);
  await page.fill('#q', 'trg slobode'); await idle(page, 300); await page.keyboard.press('Enter'); await idle(page, 1800);
  await page.screenshot({ path: out + '/8b-center.png' });
  await ctx.close();
}
if (which === 'all' || which === 'dark') {
  const { page, ctx } = await open({ ...phone, colorScheme: 'dark' });
  await page.fill('#q', 'spens'); await idle(page, 300); await page.keyboard.press('Enter'); await idle(page, 1800);
  await page.screenshot({ path: out + '/9-dark.png' });
  await page.evaluate(() => { const P = window.__parking; P.state.origin = { lat: 45.2396, lon: 19.8227, label: 'Дом', kind: 'home' }; P.state.home = { lat: 45.2396, lon: 19.8227, label: 'Bulevar Evrope 20' }; });
  await page.locator('.btn.route').first().click(); await idle(page, 2200);
  await page.screenshot({ path: out + '/9b-dark-route.png' });
  await ctx.close();
}
if (which === 'all' || which === 'desktop') {
  const { page, ctx } = await open({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, colorScheme: 'light', locale: 'ru-RU' });
  await page.fill('#q', 'zmaj jovina 4'); await idle(page, 300); await page.keyboard.press('Enter'); await idle(page, 1800);
  await page.screenshot({ path: out + '/10-desktop.png' });
  await page.click('#about-open'); await idle(page, 300);
  await page.screenshot({ path: out + '/11-about.png' });
  await ctx.close();
}
console.log('console problems:', logs.length); for (const l of [...new Set(logs)].slice(0, 25)) console.log('  ', l);
await browser.close(); server.close();
