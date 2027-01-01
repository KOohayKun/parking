// Draw the app icons (the blue "P" sign) as PNG files.  node tools/icons.mjs <fontsource dir>
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire('/opt/npm-tools/node_modules/');
const { chromium } = require('playwright');
const font = fs.readFileSync(process.argv[2] + '/sofia-sans-condensed/files/sofia-sans-condensed-latin-800-normal.woff2').toString('base64');
const page = (size, maskable) => {
  const k = size / 512;
  const inset = (maskable ? 74 : 30) * k; // a maskable icon may be cropped to a circle: keep everything in the middle
  return `<!DOCTYPE html><style>@font-face{font-family:S;font-weight:800;src:url(data:font/woff2;base64,${font}) format('woff2')}
  html,body{margin:0;background:transparent}
  .i{position:relative;width:${size}px;height:${size}px;background:#1652d9;border-radius:${maskable ? 0 : 116 * k}px;display:grid;place-items:center;overflow:hidden}
  .k{position:absolute;inset:${inset}px;border:${(maskable ? 12 : 15) * k}px solid #fff;border-radius:${(maskable ? 70 : 92) * k}px}
  b{font:800 ${(maskable ? 250 : 336) * k}px/1 S;color:#fff;transform:translateY(${4 * k}px)}</style><div class="i"><div class="k"></div><b>P</b></div>`;
};
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const out = 'pwa-assets/icons';
for (const [name, size, maskable] of [['icon-192', 192, false], ['icon-512', 512, false], ['maskable-512', 512, true], ['apple-touch-icon', 180, true], ['favicon-48', 48, false]]) {
  const ctx = await browser.newContext({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  await p.setContent(page(size, maskable));
  await p.evaluate(() => document.fonts.ready);
  await p.waitForTimeout(150);
  await p.screenshot({ path: `${out}/${name}.png`, omitBackground: true });
  await ctx.close();
}
await browser.close();
console.log(fs.readdirSync(out).map((f) => f + ' ' + fs.statSync(out + '/' + f).size).join(', '));
