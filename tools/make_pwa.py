#!/usr/bin/env python3
"""Build the installable app from app/ into pwa/: own fonts, icon, manifest and a service worker for offline use.
Usage: python3 -I tools/make_pwa.py <dir with @fontsource packages>
The result is a plain folder of static files; it works from any https address, in any sub-folder."""
import hashlib, json, os, re, shutil, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC, OUT, ASSETS = ROOT + '/app', ROOT + '/pwa', ROOT + '/pwa-assets'
FONTS = sys.argv[1]
shutil.rmtree(OUT, ignore_errors=True)
shutil.copytree(SRC, OUT)

# ---- fonts: the same two families the page otherwise takes from Google Fonts
os.makedirs(OUT + '/fonts')
css = ['/* Sofia Sans and Sofia Sans Condensed, SIL Open Font License 1.1 (see OFL.txt) */']
for pkg, family, weights in [('sofia-sans', 'Sofia Sans', [400, 500, 700]), ('sofia-sans-condensed', 'Sofia Sans Condensed', [600, 800])]:
    for w in weights:
        sheet = open(f'{FONTS}/{pkg}/{w}.css', encoding='utf-8').read()
        for subset in ['cyrillic', 'latin-ext', 'latin']:
            name = f'{pkg}-{subset}-{w}-normal.woff2'
            block = next(b for b in sheet.split('@font-face') if f'/{name})' in b)
            rng = re.search(r'unicode-range:\s*([^;]+);', block).group(1)
            shutil.copy(f'{FONTS}/{pkg}/files/{name}', f'{OUT}/fonts/{name}')
            css.append(f"@font-face{{font-family:'{family}';font-style:normal;font-weight:{w};font-display:swap;src:url({name}) format('woff2');unicode-range:{rng}}}")
open(OUT + '/fonts/fonts.css', 'w', encoding='utf-8').write('\n'.join(css) + '\n')
shutil.copy(f'{FONTS}/sofia-sans/LICENSE', OUT + '/fonts/OFL.txt')

# ---- icons and manifest
shutil.copytree(ASSETS + '/icons', OUT + '/icons')
manifest = {
    'name': 'Парковки Нови-Сада', 'short_name': 'Парковки', 'lang': 'ru',
    'description': 'Ближайшая парковка к любому месту в Нови-Саде и путь до неё: на машине и пешком.',
    'start_url': './', 'scope': './', 'display': 'standalone', 'background_color': '#eef0ec', 'theme_color': '#1652d9',
    'categories': ['navigation', 'travel'],
    'icons': [
        {'src': 'icons/icon-192.png', 'sizes': '192x192', 'type': 'image/png'},
        {'src': 'icons/icon-512.png', 'sizes': '512x512', 'type': 'image/png'},
        {'src': 'icons/maskable-512.png', 'sizes': '512x512', 'type': 'image/png', 'purpose': 'maskable'},
    ],
}
json.dump(manifest, open(OUT + '/manifest.webmanifest', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)

# ---- page: local fonts, app metadata, the flag that turns on the app-only behaviour
html = open(OUT + '/index.html', encoding='utf-8').read()
def swap(pattern, repl, count=1):
    global html
    html, n = re.subn(pattern, repl, html, count=count, flags=re.S)
    assert n == count, pattern
swap(r'<meta name="claude:search"[^>]*>\n', '<meta name="description" content="Ближайшая парковка к любому месту в Нови-Саде, включая места вдоль улиц, и путь до неё: на машине и пешком.">\n')
swap(r'<link rel="preconnect" href="https://fonts.googleapis.com">\n<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>\n<link href="https://fonts.googleapis.com[^>]*>\n',
     '<link href="fonts/fonts.css" rel="stylesheet">\n<link rel="manifest" href="manifest.webmanifest">\n'
     '<meta name="theme-color" content="#eef0ec" media="(prefers-color-scheme: light)">\n<meta name="theme-color" content="#10141b" media="(prefers-color-scheme: dark)">\n'
     '<meta name="mobile-web-app-capable" content="yes">\n<meta name="apple-mobile-web-app-capable" content="yes">\n<meta name="apple-mobile-web-app-title" content="Парковки">\n'
     '<link rel="icon" href="icons/favicon-48.png" type="image/png">\n<link rel="apple-touch-icon" href="icons/apple-touch-icon.png">\n')
swap(r'\s*<claude-share></claude-share>', '')
swap(r'<script type="module" src="app.js"></script>', '<script>window.PARKING_APP = 1;</script>\n<script type="module" src="app.js"></script>')
open(OUT + '/index.html', 'w', encoding='utf-8').write(html)
open(OUT + '/.nojekyll', 'w').write('')

# ---- service worker: everything is stored on the phone at first launch, later launches need no network
files = []
digest = hashlib.sha256()
for base, _, names in sorted(os.walk(OUT)):
    for n in sorted(names):
        rel = os.path.relpath(os.path.join(base, n), OUT).replace(os.sep, '/')
        if rel in ('sw.js', '.nojekyll', 'fonts/OFL.txt'):
            continue
        files.append(rel)
        digest.update(rel.encode() + hashlib.sha256(open(os.path.join(base, n), 'rb').read()).digest())
version = digest.hexdigest()[:12]
sw = f"""// Offline copy of the app. The version changes whenever any file changes, which makes the phone fetch the new set.
const CACHE = 'parking-{version}';
const FILES = {json.dumps(['./'] + files, ensure_ascii=False)};
self.addEventListener('install', (e) => {{
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
}});
self.addEventListener('activate', (e) => {{
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('parking-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
}});
self.addEventListener('fetch', (e) => {{
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.match(e.request, {{ ignoreSearch: true }}).then((hit) => hit || fetch(e.request)));
}});
"""
open(OUT + '/sw.js', 'w', encoding='utf-8').write(sw)
size = sum(os.path.getsize(os.path.join(b, n)) for b, _, ns in os.walk(OUT) for n in ns)
print(f'pwa/: {len(files) + 1} files, {size / 1e6:.1f} MB, version {version}')
