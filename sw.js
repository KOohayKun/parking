// Offline copy of the app. The version changes whenever any file changes, which makes the phone fetch the new set.
const CACHE = 'parking-7485be480fbb';
const FILES = ["./", "app.js", "index.html", "manifest.webmanifest", "data/base.json", "data/drive.json", "data/glyphs.json", "data/meta.json", "data/parking.json", "data/places.json", "data/roads.json", "fonts/fonts.css", "fonts/sofia-sans-condensed-cyrillic-600-normal.woff2", "fonts/sofia-sans-condensed-cyrillic-800-normal.woff2", "fonts/sofia-sans-condensed-latin-600-normal.woff2", "fonts/sofia-sans-condensed-latin-800-normal.woff2", "fonts/sofia-sans-condensed-latin-ext-600-normal.woff2", "fonts/sofia-sans-condensed-latin-ext-800-normal.woff2", "fonts/sofia-sans-cyrillic-400-normal.woff2", "fonts/sofia-sans-cyrillic-500-normal.woff2", "fonts/sofia-sans-cyrillic-700-normal.woff2", "fonts/sofia-sans-latin-400-normal.woff2", "fonts/sofia-sans-latin-500-normal.woff2", "fonts/sofia-sans-latin-700-normal.woff2", "fonts/sofia-sans-latin-ext-400-normal.woff2", "fonts/sofia-sans-latin-ext-500-normal.woff2", "fonts/sofia-sans-latin-ext-700-normal.woff2", "icons/apple-touch-icon.png", "icons/favicon-48.png", "icons/icon-192.png", "icons/icon-512.png", "icons/maskable-512.png", "lib/geo.js", "lib/graph.js", "lib/mapstyle.js", "lib/nav.js", "lib/parking.js", "lib/route.js", "lib/search.js", "lib/text.js", "vendor/maplibre-gl.css", "vendor/maplibre-gl.js"];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('parking-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request)));
});
