// Parking finder for Novi Sad: type a place, get the nearest parking (lots, garages and kerbside) ranked by walking time,
// then see the way there on the same map: by car to the parking place, on foot from it to the destination.

import { toXY, decodeXY, nearestOnLine } from './lib/geo.js';
import { escapeHtml } from './lib/text.js';
import { buildSearch } from './lib/search.js';
import { buildGraph } from './lib/graph.js';
import { buildRouter } from './lib/route.js';
import { makeTrack, locate, ahead, course, circle } from './lib/nav.js';
import { signSvg, signKind, feeKind } from './lib/icons.js';
import { prepareParking, rank, measure, driveTarget, minutes, title, feeLabel, accessLabel, capLabel, KIND_LABEL } from './lib/parking.js';
import { buildStyle, repaint, layers, parkingFilter, ensureSign, roadsGeoJSON, baseGeoJSON, parkingGeoJSON, detailGeoJSON } from './lib/mapstyle.js';

const $ = (id) => document.getElementById(id);
const el = {
  app: $('app'), q: $('q'), clear: $('q-clear'), sug: $('sug'), top: $('top'), sheet: $('sheet'), grip: $('grip'), handle: $('handle'), body: $('sheet-body'),
  status: $('status'), head: $('dest-head'), eyebrow: $('dest-eyebrow'), dtitle: $('dest-title'), dsub: $('dest-sub'), summary: $('summary'),
  chips: $('chips'), results: $('results'), empty: $('empty'), hint: $('hint'), about: $('about'), stats: $('stats'),
  pick: $('pick'), cross: $('cross'), pickbar: $('pickbar'), pickText: $('pick-text'), pickOk: $('pick-ok'), locate: $('locate'), toast: $('toast'),
  listView: $('list-view'), routeView: $('route-view'), routeHead: $('route-head'), routeTitle: $('route-title'), routeSub: $('route-sub'), routeTotal: $('route-total'),
  homeLine: $('home-line'),
};

const STORE = 'parking-ns:v1';
const PLACEHOLDER = 'Куда едем? Адрес или место';
// For turn-by-turn guidance while driving the page hands over to a navigator app: it cannot see the viewer's position itself.
const NAV = {
  google: { name: 'Google Карты', url: (la, lo) => `https://www.google.com/maps/dir/?api=1&destination=${la},${lo}&travelmode=driving` },
  waze: { name: 'Waze', url: (la, lo) => `https://waze.com/ul?ll=${la}%2C${lo}&navigate=yes` },
  yandex: { name: 'Яндекс Карты', url: (la, lo) => `https://yandex.com/maps/?rtext=~${la}%2C${lo}&rtt=auto` },
};
const EXAMPLES = ['Trg slobode', 'Spens', 'Štrand', 'Bulevar oslobođenja 100'];

const svg = (d, size = 20, w = 2) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const I = {
  route: svg('<path d="M12 2.5l9.5 9.5-9.5 9.5L2.5 12z"/><path d="M9 15v-2.5a2 2 0 0 1 2-2h4M13 8l2.5 2.5L13 13"/>', 22),
  car: svg('<path d="M3 16v-3l2-5.2A2 2 0 0 1 6.9 6.5h10.2A2 2 0 0 1 19 7.8l2 5.2v3zM5.5 16v2M18.5 16v2"/><circle cx="7.5" cy="13" r="1"/><circle cx="16.5" cy="13" r="1"/>', 24),
  walk: svg('<circle cx="13" cy="4.5" r="1.8"/><path d="M8.5 21l3-6.5-2-2.5 1-4.5 3.5 1 1.8 3.5 3.2 1M10.5 7.8L7 10v3M13.2 15l2.3 6"/>', 24),
  home: svg('<path d="M4 11l8-7 8 7v9h-5v-6H9v6H4z"/>', 16),
  target: svg('<circle cx="12" cy="12" r="6"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>', 16),
  search: svg('<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.6-3.6"/>', 16),
  loc: svg('<path d="M20 4L4 11l6.5 2.5L13 20z"/>', 16),
  ext: svg('<path d="M14 5h5v5M19 5l-8 8M11 6H6v12h12v-5"/>', 16),
  go: svg('<path d="M20 4L4 11l6.5 2.5L13 20z"/>', 20, 2.2),
  sound: svg('<path d="M4 9.5v5h3.5L12 18V6L7.5 9.5zM15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>', 22),
  mute: svg('<path d="M4 9.5v5h3.5L12 18V6L7.5 9.5zM16 9.5l5 5M21 9.5l-5 5"/>', 22),
};
const TURN = {
  start: '<path d="M12 20V5M6 11l6-6 6 6"/>',
  s: '<path d="M12 20V5M6 11l6-6 6 6"/>',
  l: '<path d="M18 20v-7a4 4 0 0 0-4-4H6M10 5L6 9l4 4"/>',
  r: '<path d="M6 20v-7a4 4 0 0 1 4-4h8M14 5l4 4-4 4"/>',
  u: '<path d="M18 20V10a5 5 0 0 0-10 0v7M4 13l4 4 4-4"/>',
};
const ARROW = Object.fromEntries(Object.entries(TURN).map(([k, d]) => [k, svg(d, 16, 2.4)]));

// Everything worth keeping across a reload of the page lives here (plain JSON).
const state = {
  q: '',
  dest: null, // { lat, lon, label, sub, example }
  filters: { kind: 'all', freeOnly: false, noCustomers: false, showPrivate: false },
  nav: 'google',
  sheet: 'half',
  picked: null, // index of a parking place chosen on the map
  recent: [],
  origin: null, // where the drive starts: { lat, lon, label, kind: 'home' | 'point' | 'address' | 'gps' }
  home: null, // saved start point: { lat, lon, label }
  route: null, // index of the parking place the route view is open for
};

let data = null; // { roads, parks, places, meta, drive }
let map = null;
let graph = null;
let search = null;
let router = null; // built on the first route request
let ranked = { list: [], total: 0, field: null };
let route = null; // { entry, drive, walk } for state.route
let stepsOpen = false;
let selected = -1; // parking index of the expanded row
let markers = [];
let destMarker = null;
let originMarker = null;
let detailLoaded = false;
let ignoreClickUntil = 0;
let pickTarget = null; // 'dest' | 'origin' while the crosshair is shown
let searchTarget = 'dest'; // the search box can also be borrowed to type the start address
const geo = { ok: false, denied: false, id: null, pos: null, marker: null, follow: false, course: null, prev: null, last: null, wantOrigin: false, wantDest: false, wantNav: false };
// guidance along the route while the position moves: the drive to the parking place, then the walk from it
const nav = { on: false, phase: 'drive', track: null, steps: [], s: 0, off: 0, said: new Set(), voice: true, voiceName: 'denis', wake: null };
const DIRECT = 'dest'; // state.route when the drive goes straight to the destination, not to a parking place

const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const wide = () => matchMedia('(min-width: 900px)').matches;
const f6 = (v) => v.toFixed(6);
const km = (m) => (m < 950 ? Math.max(10, Math.round(m / 10) * 10) + ' м' : (m / 1000).toFixed(m < 9950 ? 1 : 0).replace('.', ',') + ' км');
const plural = (n, f) => (n % 10 === 1 && n % 100 !== 11 ? f[0] : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? f[1] : f[2]);

function theme() {
  const t = document.documentElement.getAttribute('data-theme');
  if (t === 'dark' || t === 'light') return t;
  return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

let toastTimer = 0;
function toast(text) {
  el.toast.textContent = text;
  el.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.toast.hidden = true; }, 2800);
}

// ---------------------------------------------------------------- storage
const isPlace = (p) => p && Number.isFinite(p.lat) && Number.isFinite(p.lon);
function loadStore() {
  try {
    const s = JSON.parse(localStorage.getItem(STORE) || 'null');
    if (!s) return;
    if (NAV[s.nav]) state.nav = s.nav;
    if (s.filters) Object.assign(state.filters, s.filters);
    if (Array.isArray(s.recent)) state.recent = s.recent.slice(0, 6);
    if (isPlace(s.home)) state.home = s.home;
    if (isPlace(s.origin)) state.origin = s.origin;
    if (s.voice === false) nav.voice = false;
    if (['denis', 'dmitri', 'system'].includes(s.voiceName)) nav.voiceName = s.voiceName;
  } catch (e) { /* storage may be unavailable: the page works without it */ }
}
function saveStore() {
  try {
    const origin = state.origin && state.origin.kind !== 'gps' ? state.origin : null;
    localStorage.setItem(STORE, JSON.stringify({ nav: state.nav, filters: state.filters, recent: state.recent, home: state.home, origin, voice: nav.voice, voiceName: nav.voiceName }));
  } catch (e) { /* ignore */ }
}

// ---------------------------------------------------------------- loading
function setStatus(text, done, total) {
  el.status.innerHTML = `${escapeHtml(text)}<span class="bar"><i style="width:${Math.round((done / total) * 100)}%"></i></span>`;
}
async function loadAll() {
  const files = ['meta', 'glyphs', 'base', 'roads', 'parking', 'places', 'drive'];
  let done = 0;
  const get = async (name) => {
    const r = await fetch('data/' + name + '.json');
    if (!r.ok) throw new Error(name + ': ' + r.status);
    const j = await r.json();
    done++;
    setStatus('Загружаю карту Нови-Сада…', done, files.length + 1);
    return j;
  };
  const [meta, glyphs, base, roads, parking, places, drive] = await Promise.all(files.map(get));
  return { meta: meta[0], glyphs, base, roads, parking, places, drive };
}

// The map library comes from the CDN; if the network blocks it, the copy shipped next to the page is used instead.
const MAP_LIB = 'https://cdnjs.cloudflare.com/ajax/libs/maplibre-gl/4.7.1/maplibre-gl.min.js';
function loadScript(src, ms) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    s.src = src;
    s.async = true;
    s.onload = () => { clearTimeout(timer); resolve(); };
    s.onerror = () => { clearTimeout(timer); reject(new Error('failed')); };
    document.head.appendChild(s);
  });
}
async function loadMapLibrary() {
  if (window.maplibregl) return true;
  if (!window.PARKING_APP) {
    try { await loadScript(MAP_LIB, 7000); } catch (e) { /* blocked or very slow: fall through */ }
  }
  if (window.maplibregl) return true;
  try { await loadScript('vendor/maplibre-gl.js', 30000); } catch (e) { /* no map this time */ }
  return !!window.maplibregl;
}

function registerGlyphs(glyphs) {
  const table = new Map();
  for (const [stack, range, b64] of glyphs) table.set(stack + '/' + range, b64);
  maplibregl.addProtocol('glyph', async (params) => {
    const key = decodeURIComponent(params.url.replace('glyph://', ''));
    const b64 = table.get(key);
    if (!b64) return { data: new ArrayBuffer(0) }; // a range we do not ship: those characters are simply not drawn
    const bin = atob(b64);
    const buf = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
    return { data: buf.buffer };
  });
}

// ---------------------------------------------------------------- map
function initMap(raw) {
  const base = baseGeoJSON(raw.base);
  const pk = parkingGeoJSON(data.parks);
  const style = buildStyle(theme(), {
    areas: base.areas, lines: base.lines, labels: base.labels, roads: roadsGeoJSON(raw.roads), parking: pk.shapes, parkingPt: pk.points,
  }, state.filters.showPrivate);
  map = new maplibregl.Map({
    container: 'map', style, center: [19.8452, 45.2551], zoom: 13.2, minZoom: 9.5, maxZoom: 19,
    maxBounds: [[19.5, 45.1], [20.15, 45.43]], attributionControl: false, dragRotate: false, pitchWithRotate: false, fadeDuration: 120,
  });
  map.on('styleimagemissing', (e) => ensureSign(map, e.id, theme()));
  map.touchZoomRotate.disableRotation();
  map.keyboard.disableRotation();

  map.on('click', (e) => {
    if (Date.now() < ignoreClickUntil || pickTarget || state.route !== null || nav.on) return;
    const pad = 9;
    const ids = ['pk-fill', 'pk-kerb', 'pk-dot', 'pk-sign'].filter((id) => map.getLayer(id));
    // what is exactly under the finger wins; only when nothing is there, look a few pixels around
    let feats = map.queryRenderedFeatures(e.point, { layers: ids });
    if (!feats.length) feats = map.queryRenderedFeatures([[e.point.x - pad, e.point.y - pad], [e.point.x + pad, e.point.y + pad]], { layers: ids });
    if (feats.length) pickParking(feats[0].properties.i);
  });
  map.on('contextmenu', (e) => { if (!pickTarget && !nav.on) setPoint(e.lngLat.lat, e.lngLat.lng); });
  map.on('dragstart', () => {
    geo.follow = false;
    el.locate.setAttribute('aria-pressed', 'false');
  });

  // long press on touch screens = "find parking near this spot"
  const box = map.getCanvasContainer();
  let press = null;
  const cancel = () => {
    if (press) clearTimeout(press.timer);
    press = null;
  };
  box.addEventListener('touchstart', (ev) => {
    cancel();
    if (ev.touches.length !== 1 || pickTarget || nav.on) return;
    const t = ev.touches[0];
    press = { x: t.clientX, y: t.clientY, timer: setTimeout(() => {
      const r = box.getBoundingClientRect();
      const ll = map.unproject([press.x - r.left, press.y - r.top]);
      press = null;
      ignoreClickUntil = Date.now() + 700;
      setPoint(ll.lat, ll.lng);
    }, 600) };
  }, { passive: true });
  box.addEventListener('touchmove', (ev) => {
    if (!press) return;
    const t = ev.touches[0];
    if (ev.touches.length !== 1 || Math.hypot(t.clientX - press.x, t.clientY - press.y) > 10) cancel();
  }, { passive: true });
  box.addEventListener('touchend', cancel, { passive: true });
  box.addEventListener('touchcancel', cancel, { passive: true });

  map.on('zoom', () => {
    if (!detailLoaded && map.getZoom() >= 15.8) loadDetail();
  });
  for (const id of ['pk-fill', 'pk-kerb', 'pk-dot', 'pk-sign']) {
    map.on('mouseenter', id, () => { map.getCanvas().style.cursor = 'pointer'; });
    map.on('mouseleave', id, () => { map.getCanvas().style.cursor = ''; });
  }

  // follow the viewer's light / dark setting
  const recolor = () => { if (map.isStyleLoaded()) repaint(map, theme(), state.filters.showPrivate); else map.once('idle', recolor); };
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', recolor);
  new MutationObserver(recolor).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  return new Promise((resolve) => map.once('load', resolve));
}

function loadDetail() {
  detailLoaded = true;
  const d = detailGeoJSON(data.places);
  map.getSource('houses').setData(d.houses);
  map.getSource('pois').setData(d.pois);
}

function applyParkingFilters() {
  if (!map) return;
  for (const l of layers(theme(), state.filters.showPrivate)) {
    if (l.id.startsWith('pk-') && map.getLayer(l.id)) map.setFilter(l.id, l.filter);
  }
  applySignFilter();
}

function viewPadding() {
  if (wide() && state.route !== null && route) return { top: 90, bottom: 40, left: 490, right: 70 };
  const sheet = el.sheet.hidden ? 0 : sheetPx(state.sheet === 'full' ? 'half' : state.sheet);
  return { top: wide() ? 90 : 128, bottom: sheet + (wide() ? 56 : 34), left: 40, right: 66 };
}

function fitTo(points, maxZoom = 17.2) {
  if (!points.length || !map) return;
  let minLa = 90, maxLa = -90, minLo = 180, maxLo = -180;
  for (const [la, lo] of points) {
    minLa = Math.min(minLa, la); maxLa = Math.max(maxLa, la); minLo = Math.min(minLo, lo); maxLo = Math.max(maxLo, lo);
  }
  map.fitBounds([[minLo, minLa], [maxLo, maxLa]], { padding: viewPadding(), maxZoom, duration: reduceMotion() ? 0 : 500 });
}

// ---------------------------------------------------------------- destination
function nearestStreetName(x, y) {
  let best = '';
  let bd = 120;
  for (const r of data.roads) {
    if (!r[2] || r[0] > 6) continue;
    const xy = r.__xy || (r.__xy = decodeXY(r[3]));
    // cheap reject by the first point before the exact distance
    if (Math.abs(xy[0] - x) > 1500 || Math.abs(xy[1] - y) > 1500) continue;
    const d = nearestOnLine(xy, x, y).d;
    if (d < bd) {
      bd = d;
      best = r[2];
    }
  }
  return best;
}
function pointLabel(lat, lon) {
  const [x, y] = toXY(lat, lon);
  const st = nearestStreetName(x, y);
  return st ? 'Точка у ' + st : 'Точка на карте';
}

function setPoint(lat, lon) {
  setDestination({ lat, lon, label: pointLabel(lat, lon), sub: f6(lat).slice(0, 8) + ', ' + f6(lon).slice(0, 8) });
  el.q.value = '';
  state.q = '';
  syncClear();
}

function setDestination(d, opts = {}) {
  state.dest = { lat: d.lat, lon: d.lon, label: d.label, sub: d.sub || '', example: !!d.example };
  state.picked = null;
  state.route = null;
  route = null;
  selected = -1;
  if (!d.example && !opts.silent) {
    state.recent = [{ lat: d.lat, lon: d.lon, label: d.label, sub: d.sub || '' }].concat(state.recent.filter((r) => r.label !== d.label)).slice(0, 6);
    saveStore();
  }
  if (!destMarker && map) {
    const pin = document.createElement('div');
    pin.innerHTML = '<svg class="pin" viewBox="0 0 30 40" aria-hidden="true"><path fill="currentColor" d="M15 0C6.7 0 0 6.6 0 14.8 0 25.6 15 40 15 40s15-14.4 15-25.2C30 6.6 23.3 0 15 0z"/><circle cx="15" cy="14.5" r="5.5" fill="#fff"/></svg>';
    destMarker = new maplibregl.Marker({ element: pin, anchor: 'bottom' });
    pin.setAttribute('aria-label', 'Место назначения');
  }
  if (map) destMarker.setLngLat([d.lon, d.lat]).addTo(map);
  if (state.sheet === 'full') state.sheet = 'half';
  drawRoute();
  recompute(true);
}

function recompute(refit) {
  if (!state.dest) return;
  const [x, y] = toXY(state.dest.lat, state.dest.lon);
  ranked = rank(data.parks, graph, { x, y }, state.filters, 14);
  if (state.picked !== null && !ranked.list.some((r) => r.p.index === state.picked)) {
    const extra = entryFor(state.picked);
    if (extra) ranked.extra = extra;
  }
  render();
  drawMarkers();
  if (refit) fitList();
}
function fitList() {
  if (!state.dest) return;
  const pts = [[state.dest.lat, state.dest.lon]];
  for (const r of ranked.list.slice(0, 4)) pts.push(r.target);
  fitTo(pts);
}

/** A result entry for any parking place, measured from the current destination (or without one). */
function entryFor(index) {
  const p = data.parks[index];
  if (!p) return null;
  if (!state.dest) return { p, walk: NaN, mins: 0, approx: false, target: driveTarget(p, null), picked: true };
  const [x, y] = toXY(state.dest.lat, state.dest.lon);
  const field = ranked.field || (graph ? graph.walkField(x, y, 1500) : null);
  const m = measure(p, { x, y }, field);
  if (!m) return { p, walk: NaN, mins: 0, approx: false, target: driveTarget(p, null), picked: true, far: true };
  return { p, walk: m.walk, mins: minutes(m.walk), approx: m.approx, target: driveTarget(p, m), exit: [m.tx, m.ty], picked: true };
}

// ---------------------------------------------------------------- list of parking places
const kindClass = (p) => (p.kind === 'street' ? 'k-street' : p.kind === 'lot' ? 'k-lot' : 'k-garage');

function subLine(p) {
  const bits = [];
  const named = p.name || p.street;
  if (named) bits.push(escapeHtml(KIND_LABEL[p.kind] || 'Парковка'));
  bits.push(p.fee === 0 ? '<span class="free">бесплатно</span>' : escapeHtml(feeLabel(p)));
  const cap = capLabel(p);
  if (cap) bits.push(escapeHtml(cap));
  const acc = accessLabel(p);
  if (acc) bits.push('<span class="warn">' + escapeHtml(acc) + '</span>');
  return bits.join(' · ');
}

/** One parking place as a card: its sign, the walk, the name, and the way there. */
function rowHtml(r, hero) {
  const p = r.p;
  const name = escapeHtml(title(p));
  const time = Number.isFinite(r.walk) ? `<span class="res-time"><b>${r.mins} мин</b>пешком${r.approx ? ', примерно' : ''}</span>`
    : r.far ? '<span class="res-time">далеко: пешком больше 1,5 км</span>' : '';
  const tag = r.picked ? '<span class="picked-tag">Выбрано на карте</span>' : hero ? '<span class="tag">Ближайшая</span>' : '';
  return `<li class="res ${kindClass(p)}${hero ? ' hero' : ''}${selected === p.index ? ' on' : ''}" data-i="${p.index}">
    <button type="button" class="res-main" aria-label="Показать на карте: ${name}">${signSvg(signKind(p), feeKind(p), 46)}<span class="res-text">${tag}${time}<span class="res-title">${name}</span><span class="res-sub">${subLine(p)}</span></span></button>
    <button type="button" class="btn route" data-route="${p.index}">${I.route}Маршрут</button></li>`;
}

function renderList() {
  const d = state.dest;
  const extra = ranked.extra && state.picked !== null ? rowHtml(ranked.extra, false) : '';
  el.head.hidden = !d;
  el.chips.hidden = !d;
  el.hint.hidden = !d;
  el.empty.hidden = true;
  if (!d) {
    el.results.innerHTML = extra;
    return;
  }
  el.dtitle.textContent = d.label;
  el.dsub.textContent = d.sub || '';
  const list = ranked.list;
  el.summary.textContent = list.length ? `${ranked.total} ${plural(ranked.total, ['парковка', 'парковки', 'парковок'])} в радиусе 1 км` : '';
  el.results.innerHTML = extra + list.map((r, i) => rowHtml(r, i === 0)).join('');
  el.results.scrollLeft = 0;

  const f = state.filters;
  const filtered = f.kind !== 'all' || f.freeOnly || f.noCustomers;
  el.empty.hidden = list.length > 0;
  if (!list.length) {
    el.empty.innerHTML = filtered
      ? 'С такими фильтрами рядом ничего нет. <button type="button" class="btn ghost" id="reset-filters">Сбросить фильтры</button>'
      : 'В радиусе километра от этого места парковок в данных нет. Попробуй соседнюю улицу или подвинь точку.';
  }
  for (const c of el.chips.querySelectorAll('.chip')) {
    if (c.dataset.kind) c.setAttribute('aria-pressed', String(f.kind === c.dataset.kind));
    else c.setAttribute('aria-pressed', String(!!f[c.dataset.flag]));
  }
}

function render() {
  el.status.hidden = true;
  const routing = state.route !== null && !!route;
  el.listView.hidden = routing;
  el.routeView.hidden = !routing;
  el.routeHead.hidden = !routing;
  el.sheet.classList.toggle('routing', routing);
  if (routing) {
    el.head.hidden = true;
    renderRoute();
  } else renderList();
  syncSheet();
}

// ---------------------------------------------------------------- markers
// The nearest places get a large sign; all the others are drawn smaller by the map itself.
function addMarker(r, on) {
  const wrap = document.createElement('div');
  wrap.className = 'mkw';
  const sign = document.createElement('span');
  sign.className = 'mk' + (on ? ' on' : '');
  sign.innerHTML = signSvg(signKind(r.p), feeKind(r.p), 38);
  wrap.appendChild(sign);
  wrap.addEventListener('click', (ev) => {
    ev.stopPropagation();
    ignoreClickUntil = Date.now() + 300;
    if (state.route === null) select(r.p.index, false);
  });
  const m = new maplibregl.Marker({ element: wrap }).setLngLat([r.target[1], r.target[0]]).addTo(map);
  m.parkIndex = r.p.index;
  markers.push(m);
  wrap.setAttribute('role', 'button'); // set after creation: the library puts its own generic label on markers
  wrap.setAttribute('aria-label', `${KIND_LABEL[r.p.kind] || 'Парковка'}: ${title(r.p)}` + (Number.isFinite(r.walk) ? `, ${r.mins} мин пешком` : ''));
}

function applySignFilter() {
  if (!map || !map.getLayer('pk-sign')) return;
  const big = markers.map((m) => m.parkIndex); // those already have a large sign
  map.setFilter('pk-sign', ['all', parkingFilter(state.filters.showPrivate), ['!', ['in', ['get', 'i'], ['literal', big]]]]);
}

function drawMarkers() {
  if (!map) return;
  for (const m of markers) m.remove();
  markers = [];
  if (state.route !== null && route) {
    if (!route.entry.direct) addMarker(route.entry, true);
  } else {
    if (ranked.extra && state.picked !== null) addMarker(ranked.extra, selected === ranked.extra.p.index);
    ranked.list.slice(0, 9).forEach((r) => addMarker(r, selected === r.p.index));
  }
  applySignFilter();
  drawSelection();
}

function drawSelection() {
  const src = map && map.getSource('sel');
  if (!src) return;
  const p = Number.isInteger(selected) && selected >= 0 ? data.parks[selected] : null;
  if (!p) {
    src.setData({ type: 'FeatureCollection', features: [] });
    return;
  }
  const feat = map.getSource('parking') && p.raw.g
    ? parkingGeoJSON([p]).shapes.features[0]
    : { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } };
  src.setData({ type: 'FeatureCollection', features: [feat] });
}

let cardsBusyUntil = 0; // while the list scrolls because of us, its scroll events are not a choice by the viewer

function select(index, pan = true, scroll = true) {
  selected = index;
  for (const li of el.results.children) li.classList.toggle('on', +li.dataset.i === index);
  for (const m of markers) m.getElement().firstChild.classList.toggle('on', m.parkIndex === index);
  drawSelection();
  const row = el.results.querySelector(`.res[data-i="${index}"]`);
  if (row && scroll) {
    cardsBusyUntil = Date.now() + 800;
    row.scrollIntoView({ block: 'nearest', inline: 'start', behavior: reduceMotion() ? 'auto' : 'smooth' });
  }
  if (state.sheet === 'low') setSheet('half');
  if (pan && data.parks[index]) {
    const p = data.parks[index];
    const pts = [[p.lat, p.lon]];
    if (state.dest) pts.push([state.dest.lat, state.dest.lon]);
    fitTo(pts, 17);
  }
}

/** Swiping the cards: the one that stops at the front becomes the chosen one, and the map shows it. */
function onCardsSettled() {
  if (el.sheet.classList.contains('list') || Date.now() < cardsBusyUntil || state.route !== null) return;
  const left = el.results.getBoundingClientRect().left + 16;
  let best = null;
  let bd = Infinity;
  for (const li of el.results.children) {
    const d = Math.abs(li.getBoundingClientRect().left - left);
    if (d < bd) {
      bd = d;
      best = li;
    }
  }
  if (best && +best.dataset.i !== selected && el.results.scrollLeft > 8) select(+best.dataset.i, true, false);
}

/** A parking place tapped on the map: show it as the first card. */
function pickParking(index) {
  if (!data.parks[index]) return;
  const listed = ranked.list.some((r) => r.p.index === index);
  state.picked = listed ? null : index;
  ranked.extra = listed ? null : entryFor(index);
  selected = index;
  render();
  drawMarkers();
  select(index, false);
}

// ---------------------------------------------------------------- the phone's Back button
// Opening the route, the crosshair or the settings adds one history step, so Back closes them instead of leaving the page.
let backSteps = 0;
function addBackStep() {
  if (backSteps > 0) return; // one spare step is enough, whatever is open
  try {
    history.pushState({ parking: 1 }, '');
    backSteps = 1;
  } catch (e) { /* not allowed here: the on-screen buttons still work */ }
}
function onBack() {
  backSteps = 0;
  if (!el.about.hidden) el.about.hidden = true;
  else if (pickTarget) pickMode(null);
  else if (searchTarget === 'origin') endOriginSearch();
  else if (nav.on) stopNav();
  else if (state.route !== null) closeRoute();
}

// ---------------------------------------------------------------- route
function routeEntry(index) {
  if (index === DIRECT) return state.dest ? { direct: true, p: null, target: [state.dest.lat, state.dest.lon], walk: 0, mins: 0 } : null;
  return ranked.list.find((r) => r.p.index === index) || (ranked.extra && ranked.extra.p.index === index ? ranked.extra : entryFor(index));
}

function openRoute(index) {
  if (index !== DIRECT && !data.parks[index]) return;
  state.route = index;
  selected = index === DIRECT ? -1 : index;
  stepsOpen = false;
  addBackStep();
  if (!state.origin) {
    if (geo.ok && !geo.denied) chooseOrigin('gps');
    else if (state.home) state.origin = { ...state.home, kind: 'home' };
  }
  state.sheet = 'half';
  el.body.scrollTop = 0;
  updateRoute(true);
}

function closeRoute() {
  state.route = null;
  route = null;
  selected = -1;
  drawRoute();
  render();
  drawMarkers();
  fitList();
}

function updateRoute(refit) {
  const entry = state.route === null ? null : routeEntry(state.route);
  if (!entry) {
    state.route = null;
    route = null;
    render();
    return;
  }
  if (!router) router = buildRouter(data.roads, data.drive);
  const [tx, ty] = toXY(entry.target[0], entry.target[1]);
  const at = { x: tx, y: ty };
  let walk = null;
  let drive = null;
  if (state.dest && !entry.direct) {
    // on foot one leaves the car park at the side nearest to the destination, not from the point the car drove to
    const [x, y] = toXY(state.dest.lat, state.dest.lon);
    walk = router.walk(entry.exit ? { x: entry.exit[0], y: entry.exit[1] } : at, { x, y });
  }
  if (state.origin) {
    const [x, y] = toXY(state.origin.lat, state.origin.lon);
    drive = router.drive({ x, y }, at);
  }
  route = { entry, walk, drive };
  render();
  drawMarkers();
  drawRoute();
  if (refit) fitRoute('all');
}

function drawRoute() {
  if (!map) return;
  const src = map.getSource('route');
  if (!src) return;
  const features = [];
  const line = (coords, k) => features.push({ type: 'Feature', properties: { k }, geometry: { type: 'LineString', coordinates: coords } });
  let drive = route && route.drive ? route.drive.coords : null;
  let walk = route && route.walk ? route.walk.coords : null;
  if (nav.on && nav.track) {
    const rest = ahead(nav.track, nav.s);
    if (nav.phase === 'drive') drive = rest;
    else {
      drive = null;
      walk = rest;
    }
  }
  if (drive && drive.length > 1) line(drive, 'd');
  if (walk && walk.length > 1) line(walk, 'w');
  src.setData({ type: 'FeatureCollection', features });
  // while a route is shown the dots of all the other parking places would only clutter it
  for (const id of ['pk-dot', 'pk-sign']) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', route ? 'none' : 'visible');
  if (originMarker) originMarker.remove();
  originMarker = null;
  if (route && !nav.on && state.origin && state.origin.kind !== 'gps') {
    const dot = document.createElement('div');
    dot.className = 'omk';
    originMarker = new maplibregl.Marker({ element: dot }).setLngLat([state.origin.lon, state.origin.lat]).addTo(map);
    dot.setAttribute('aria-label', 'Откуда: ' + state.origin.label);
  }
}

function fitRoute(which) {
  if (!route) return;
  const pts = [];
  const add = (coords) => { for (const [lo, la] of coords) pts.push([la, lo]); };
  if (which !== 'walk' && route.drive) add(route.drive.coords);
  if (which !== 'drive' || !route.drive) {
    if (route.walk) add(route.walk.coords);
    pts.push(route.entry.target);
    if (state.dest) pts.push([state.dest.lat, state.dest.lon]);
  }
  fitTo(pts, 17);
}

function stepText(s) {
  const n = s.name;
  if (s.turn === 'u') return n ? 'Разворот, дальше по ' + n : 'Разворот';
  if (s.turn === 'l' || s.turn === 'r') {
    const side = s.turn === 'l' ? 'Налево' : 'Направо';
    return n ? `${side} на ${n}` : `${side}, в проезд`;
  }
  const lead = s.turn === 'start' ? 'По ' : 'Прямо по ';
  return lead + (n || 'проезду');
}

/** The drive switches from "to the place itself" to the parking place nearest to it (also in the middle of guidance). */
function toNearestParking() {
  const best = ranked.list[0];
  if (!best) {
    toast('Рядом с этим местом парковок в данных нет');
    return;
  }
  state.route = best.p.index;
  selected = best.p.index;
  if (nav.on) {
    state.origin = herePlace('Моё место');
    updateRoute(false);
    nav.phase = 'drive';
    document.body.classList.remove('direct');
    setTrack();
    speak('topark', 'Веду к ближайшей парковке');
    navTick();
  } else updateRoute(true);
}

function renderRoute() {
  const r = route;
  const direct = !!r.entry.direct;
  const p = r.entry.p;
  const o = state.origin;
  const [la, lo] = r.entry.target;
  $('route-eyebrow').textContent = direct ? 'Маршрут до места' : 'Маршрут до парковки';
  el.routeTitle.textContent = direct ? state.dest.label : title(p);
  el.routeSub.innerHTML = direct ? escapeHtml(state.dest.sub || '') : subLine(p);
  el.routeSub.hidden = !el.routeSub.innerHTML;

  const walkM = direct ? NaN : Number.isFinite(r.entry.walk) ? r.entry.walk : r.walk ? r.walk.meters : NaN;
  const walkMin = direct ? 0 : Number.isFinite(r.entry.walk) ? r.entry.mins : Number.isFinite(walkM) ? minutes(walkM) : 0;
  const driveMin = r.drive ? Math.max(1, Math.round(r.drive.seconds / 60)) : 0;
  if (r.drive && state.dest && Number.isFinite(walkM)) el.routeTotal.innerHTML = `≈ <b>${driveMin + walkMin} мин</b> до места: ${driveMin} на машине и ${walkMin} пешком`;
  else if (r.drive) el.routeTotal.innerHTML = `≈ <b>${driveMin} мин</b> на машине`;
  else el.routeTotal.textContent = '';

  const chip = (kind, label, ic, on) => `<button class="chip" type="button" data-from="${kind}" aria-pressed="${on}">${ic}${label}</button>`;
  let chips = '';
  if (geo.ok) chips += chip('gps', 'Моё место', I.loc, !!o && o.kind === 'gps');
  if (state.home) chips += chip('home', 'Дом', I.home, !!o && o.kind === 'home');
  chips += chip('map', 'На карте', I.target, !!o && o.kind === 'point');
  chips += chip('search', 'Адрес', I.search, !!o && o.kind === 'address');
  let note;
  if (!o) note = geo.wantOrigin ? 'Определяю, где ты…' : 'Выбери, откуда поедешь, и путь на машине появится на карте.';
  else {
    note = (o.kind === 'home' ? 'От дома: ' : 'От: ') + escapeHtml(o.label);
    if (o.kind === 'point' || o.kind === 'address') note += ' · <button type="button" class="link" data-act="save-home">Сохранить как «Дом»</button>';
  }

  const where = direct ? 'до места' : 'до парковки';
  let driveLeg;
  if (r.drive) {
    const all = r.drive.steps;
    const shown = stepsOpen ? all : all.slice(0, 4);
    const rows = shown.map((s) => `<li><span class="arr">${ARROW[s.turn] || ARROW.s}</span><span>${escapeHtml(stepText(s))}</span><span class="m">${km(s.meters)}</span></li>`).join('');
    const more = all.length > 4
      ? `<li class="more"><button type="button" class="link" data-act="steps">${stepsOpen ? 'Свернуть' : 'Показать все повороты: ещё ' + (all.length - 4)}</button></li>` : '';
    driveLeg = `<button type="button" class="leg" data-fit="drive"><span class="ic">${I.car}</span><span><b>≈ ${driveMin} мин</b><span>${km(r.drive.meters)} на машине ${where}</span></span></button><ol id="steps">${rows}${more}</ol>`;
  } else if (o) {
    driveLeg = `<div class="leg none"><span class="ic">${I.car}</span><span><b>От этой точки путь на машине не строится</b><span>Попробуй точку на соседней улице</span></span></div>`;
  } else {
    driveLeg = `<div class="leg none"><span class="ic">${I.car}</span><span><b>На машине: выбери, откуда едешь</b><span>Кнопки выше: ${state.home ? 'дом, ' : ''}точка на карте или адрес</span></span></div>`;
  }
  const walkLeg = state.dest && Number.isFinite(walkM)
    ? `<button type="button" class="leg walk" data-fit="walk"><span class="ic">${I.walk}</span><span><b>${walkMin} мин</b><span>${km(walkM)} пешком до места: ${escapeHtml(state.dest.label)}</span></span></button>` : '';

  // the other way to go: the nearest parking place instead of the door, or the door instead of the parking place
  const best = ranked.list[0];
  let other = '';
  if (direct && best) {
    other = `<button type="button" class="leg swap" data-act="to-parking">${signSvg(signKind(best.p), feeKind(best.p), 46)}<span><b>К ближайшей парковке</b><span>${escapeHtml(title(best.p))} · ${best.mins} мин пешком до места</span></span></button>`;
  } else if (!direct && state.dest) other = '<p class="swap-line"><button type="button" class="link" data-act="to-dest">Ехать прямо к месту, без парковки</button></p>';

  const notes = [];
  if (!direct) {
    if (r.entry.approx) notes.push('время пешком примерное');
    if (p.access === 'u') notes.push('доступ в карте не указан');
    if (p.kind === 'street' && p.isLine) notes.push('парковка вдоль всей улицы');
    if (p.capEstimated) notes.push('число мест оценено по площади');
    if (p.info) notes.push('из карты: ' + p.info);
  }
  const goBtn = geo.ok
    ? `<button type="button" class="btn go-nav" data-act="go">${I.go}Поехали</button><p class="fine go-note">Поведу от твоего места по GPS: повороты, перестроение${direct ? '' : ', пешая часть от парковки'}.</p>` : '';
  el.routeView.innerHTML = `${goBtn}<p class="eyebrow">Откуда едем</p><div class="chips" id="from-chips">${chips}</div><p id="from-note">${note}</p>${driveLeg}${walkLeg}${other}` +
    (notes.length ? `<p class="fine">${escapeHtml(notes.join(' · '))}</p>` : '') +
    `<div class="apps"><a class="go" href="${NAV[state.nav].url(f6(la), f6(lo))}" target="_blank" rel="noopener">${I.ext}Навигатор: ${NAV[state.nav].name}</a>` +
    `<button type="button" class="copy" data-c="${f6(la)}, ${f6(lo)}">${direct ? 'Координаты места' : 'Координаты парковки'}</button></div>` +
    '<p class="fine">Путь построен по карте улиц: одностороннее движение и закрытые проезды учтены, пробки и запреты поворотов нет. Время примерное.</p>';
}

// ---------------------------------------------------------------- where the drive starts
function setOrigin(o) {
  state.origin = o;
  geo.wantOrigin = false;
  saveStore();
  if (state.route !== null) updateRoute(true);
}

function chooseOrigin(kind) {
  if (kind === 'home' && state.home) setOrigin({ ...state.home, kind: 'home' });
  else if (kind === 'map') pickMode('origin');
  else if (kind === 'search') beginOriginSearch();
  else if (kind === 'gps' && geo.ok) {
    startGps();
    if (geo.pos) setOrigin(herePlace('Моё место'));
    else geo.wantOrigin = true; // the first position fix fills it in
  }
}

// ---------------------------------------------------------------- the viewer's own position
// A page opened inside another one (as inside Claude) may be forbidden to ask for the position: then all of this stays
// hidden. Opened at its own address, the page shows "Моё место", the moving dot and guidance along the route.
async function geoAvailable() {
  if (!('geolocation' in navigator) || !window.isSecureContext) return false;
  try {
    if (document.featurePolicy) return document.featurePolicy.allowsFeature('geolocation');
  } catch (e) { /* not every browser has this check */ }
  return window.self === window.top; // embedded, and no way to ask whether it is allowed: assume it is not
}

function startGps() {
  if (!geo.ok || geo.id !== null) return;
  geo.id = navigator.geolocation.watchPosition(onFix, onGeoError, { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 });
}

function herePlace(label) {
  return { lat: geo.pos.lat, lon: geo.pos.lon, label, kind: 'gps' };
}

function onFix(pos) {
  const c = pos.coords;
  const lat = c.latitude;
  const lon = c.longitude;
  const [x, y] = toXY(lat, lon);
  // direction of travel: from the device when it reports one, otherwise from the last real move
  let dir = Number.isFinite(c.heading) && (c.speed || 0) > 0.8 ? c.heading : null;
  const moved = geo.prev ? Math.hypot(x - geo.prev.x, y - geo.prev.y) : Infinity;
  if (dir === null && geo.prev && moved > 6) dir = course(geo.prev.x, geo.prev.y, x, y);
  if (moved > 6) geo.prev = { x, y };
  if (dir !== null) geo.course = dir;
  geo.pos = { lat, lon, x, y, acc: c.accuracy || 0 };
  drawMe();

  if (geo.wantDest) {
    geo.wantDest = false;
    setDestination({ lat, lon, label: 'Рядом со мной', sub: pointLabel(lat, lon).replace('Точка у ', 'у ') });
  }
  const first = geo.wantOrigin;
  if (first || (state.origin && state.origin.kind === 'gps')) {
    geo.wantOrigin = false;
    state.origin = herePlace('Моё место');
    // outside guidance the drawn way is refreshed only after a real move, not on every jitter of the signal
    if (state.route !== null && !nav.on && !geo.wantNav && (first || !geo.last || Math.hypot(x - geo.last.x, y - geo.last.y) > 15)) {
      geo.last = { x, y };
      updateRoute(first);
    }
  }
  if (geo.wantNav && state.route !== null) {
    geo.wantNav = false;
    beginNav();
  } else if (nav.on) navTick();
  else if (geo.follow && map) map.easeTo({ center: [lon, lat], zoom: Math.max(map.getZoom(), 15.5), duration: reduceMotion() ? 0 : 600 });
}

/** The dot, the direction it is moving in, and a circle as wide as the position is uncertain. */
function drawMe() {
  if (!map || !geo.pos) return;
  const { lat, lon, acc } = geo.pos;
  if (!geo.marker) {
    const dot = document.createElement('div');
    dot.className = 'gps';
    dot.innerHTML = '<i></i>';
    geo.marker = new maplibregl.Marker({ element: dot, rotationAlignment: 'map' }).setLngLat([lon, lat]).addTo(map);
    dot.setAttribute('aria-label', 'Ты здесь');
  } else geo.marker.setLngLat([lon, lat]);
  geo.marker.getElement().classList.toggle('dir', geo.course !== null);
  if (geo.course !== null) geo.marker.setRotation(geo.course);
  const src = map.getSource('me');
  if (src) {
    src.setData({ type: 'FeatureCollection', features: acc > 12
      ? [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [circle(lat, lon, Math.min(acc, 500))] } }] : [] });
  }
}

function onGeoError(err) {
  const waiting = geo.wantOrigin || geo.wantDest || geo.wantNav;
  if (err.code !== 1) { // no signal yet or a timeout: the watch keeps trying
    if (waiting) toast('Пока не получается определить место. Проверь, что геолокация на телефоне включена');
    return;
  }
  if (geo.id !== null) navigator.geolocation.clearWatch(geo.id);
  geo.id = null;
  geo.wantOrigin = false;
  geo.wantDest = false;
  geo.wantNav = false;
  if (/polic/i.test(err.message || '')) { // forbidden by the page this one is shown in: nothing the viewer can change
    geo.ok = false;
    el.locate.hidden = true;
    toast('Геолокация здесь недоступна');
  } else toast('Нет доступа к геолокации. Разреши её для этого сайта в настройках браузера и нажми ещё раз');
  geo.denied = true; // do not ask again by ourselves; an explicit tap on a position button still tries
  if (state.origin && state.origin.kind === 'gps') state.origin = null;
  if (nav.on) stopNav();
  else if (state.route !== null) updateRoute(false);
}

// ---------------------------------------------------------------- guidance along the route
const clips = new Map();
function speak(key, text) {
  if (!nav.voice) return;
  const phone = () => {
    if (!('speechSynthesis' in window)) return;
    try {
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'ru-RU';
      u.rate = 1.05;
      speechSynthesis.cancel();
      speechSynthesis.speak(u);
    } catch (e) { /* no voice on this device: the banner still shows everything */ }
  };
  if (nav.voiceName === 'system') return phone();
  try {
    const url = `voice/${nav.voiceName}/${key}.mp3`;
    let a = clips.get(url);
    if (!a) {
      a = new Audio(url);
      clips.set(url, a);
    }
    for (const other of clips.values()) if (other !== a) other.pause();
    a.currentTime = 0;
    a.play().catch(phone);
  } catch (e) { phone(); }
  return undefined;
}
function hush() {
  for (const a of clips.values()) a.pause();
  try { speechSynthesis.cancel(); } catch (e) { /* no voice */ }
}
async function holdScreen(on) {
  try {
    if (on && navigator.wakeLock) nav.wake = await navigator.wakeLock.request('screen'); // keep the display on while driving
    else if (!on && nav.wake) {
      await nav.wake.release();
      nav.wake = null;
    }
  } catch (e) { nav.wake = null; }
}

/** "Поехали": guidance starts from wherever the viewer is as soon as the first position arrives. */
function startNav() {
  if (!geo.ok || state.route === null) return;
  addBackStep();
  speak('go', 'Поехали'); // also lets the browser play the voice later without another tap
  startGps();
  if (geo.pos) beginNav();
  else {
    geo.wantNav = true;
    toast('Определяю, где ты…');
  }
}

function beginNav() {
  state.origin = herePlace('Моё место');
  updateRoute(false);
  if (!route) return;
  const [tx, ty] = toXY(route.entry.target[0], route.entry.target[1]);
  const atParking = Math.hypot(geo.pos.x - tx, geo.pos.y - ty) < 45;
  if (!route.drive && !atParking) {
    toast('От этого места путь на машине не строится');
    return;
  }
  nav.on = true;
  nav.phase = 'drive';
  document.body.classList.toggle('direct', !!route.entry.direct);
  geo.follow = true;
  el.locate.setAttribute('aria-pressed', 'true');
  document.body.classList.add('nav');
  el.app.style.setProperty('--sheet-h', '112px');
  holdScreen(true);
  if (atParking) arrive();
  else {
    setTrack();
    navTick();
  }
}

function setTrack() {
  const leg = nav.phase === 'drive' ? route.drive : route.walk;
  nav.track = leg ? makeTrack(leg.coords) : null;
  nav.steps = nav.phase === 'drive' && leg ? leg.steps : [];
  nav.s = 0;
  nav.off = 0;
  nav.said = new Set();
}

function stopNav(message) {
  if (!nav.on) return;
  nav.on = false;
  nav.track = null;
  geo.follow = false;
  el.locate.setAttribute('aria-pressed', 'false');
  document.body.classList.remove('nav', 'direct');
  holdScreen(false);
  hush();
  setSheet(state.sheet);
  if (map) map.easeTo({ bearing: 0, duration: reduceMotion() ? 0 : 400 });
  if (state.route !== null) updateRoute(false);
  if (message) toast(message);
}

/** At the parking place: from here the guidance is for the walk to the destination. */
function arrive() {
  const p = geo.pos;
  const d = state.dest;
  const [dx, dy] = d ? toXY(d.lat, d.lon) : [p.x, p.y];
  if (route.entry.direct || !d || Math.hypot(p.x - dx, p.y - dy) < 30) {
    speak('arrived', 'Ты на месте');
    stopNav('Ты на месте' + (d ? ': ' + d.label : ''));
    return;
  }
  nav.phase = 'walk';
  route.drive = null;
  route.walk = router.walk({ x: p.x, y: p.y }, { x: dx, y: dy });
  setTrack();
  speak('parked', 'Ты у парковки. Дальше пешком');
  if (map) map.easeTo({ bearing: 0, duration: reduceMotion() ? 0 : 400 });
  navTick();
}

/** One step of guidance for the newest position. */
function navTick() {
  const p = geo.pos;
  if (!nav.on || !p || !route) return;
  const sure = p.acc <= 80; // a vague position is shown but not trusted for "you left the route"
  if (nav.phase === 'drive') {
    const [tx, ty] = toXY(route.entry.target[0], route.entry.target[1]);
    if (Math.hypot(p.x - tx, p.y - ty) < 35) return arrive();
  } else if (state.dest) {
    const [dx, dy] = toXY(state.dest.lat, state.dest.lon);
    if (Math.hypot(p.x - dx, p.y - dy) < 25) {
      speak('arrived', 'Ты на месте');
      return stopNav('Ты на месте: ' + state.dest.label);
    }
  }
  const t = nav.track;
  if (t && t.n > 1) {
    // look near the last known place on the line first, so a route that doubles back does not confuse the match
    let m = locate(t, p.x, p.y, nav.s - 60, nav.s + 400);
    if (!m || m.d > 45) m = locate(t, p.x, p.y);
    const limit = Math.max(nav.phase === 'drive' ? 45 : 60, p.acc * 1.5);
    if (m.d <= limit) {
      nav.off = 0;
      nav.s = m.s;
      if (nav.phase === 'drive' && t.total - m.s < 20) return arrive();
    } else if (sure && (++nav.off >= 2 || m.d > 110)) return reroute();
  } else if (sure) return reroute();
  drawRoute();
  navRender();
  navCamera();
  return undefined;
}

function reroute() {
  const p = geo.pos;
  const here = { x: p.x, y: p.y };
  if (nav.phase === 'drive') {
    const [tx, ty] = toXY(route.entry.target[0], route.entry.target[1]);
    const fresh = router.drive(here, { x: tx, y: ty });
    if (fresh) {
      route.drive = fresh;
      speak('reroute', 'Маршрут перестроен');
    }
  } else if (state.dest) {
    const [dx, dy] = toXY(state.dest.lat, state.dest.lon);
    route.walk = router.walk(here, { x: dx, y: dy }) || route.walk;
  }
  state.origin = herePlace('Моё место');
  setTrack();
  drawRoute();
  navRender();
  navCamera();
}

function navRender() {
  const t = nav.track;
  const left = t ? Math.max(0, t.total - nav.s) : 0;
  const ic = $('nav-ic');
  const dist = $('nav-dist');
  const text = $('nav-text');
  if (nav.phase === 'drive') {
    let i = 0;
    while (i + 1 < nav.steps.length && nav.steps[i + 1].at <= nav.s + 5) i++;
    const next = nav.steps[i + 1];
    if (next) {
      const d = next.at - nav.s;
      ic.innerHTML = svg(TURN[next.turn] || TURN.s, 46, 2.6);
      dist.textContent = d < 25 ? 'Сейчас' : km(d);
      text.textContent = stepText(next);
      const phrase = { l: 'налево', r: 'направо', u: 'развернись' }[next.turn];
      if (phrase) {
        const far = `${i + 1}:far`;
        const near = `${i + 1}:near`;
        if (d <= 60 && !nav.said.has(near)) {
          nav.said.add(near).add(far);
          speak('near-' + next.turn, next.turn === 'u' ? 'Развернись' : 'Поверни ' + phrase);
        } else if (d <= 320 && d > 120 && !nav.said.has(far)) {
          nav.said.add(far);
          const round = Math.min(300, Math.max(100, Math.round(d / 50) * 50));
          speak(`far-${round}-${next.turn}`, `Через ${round} метров ${next.turn === 'u' ? 'разворот' : phrase}`);
        }
      }
    } else {
      ic.innerHTML = route.entry.direct ? svg('<path d="M12 21s7-6.2 7-11.500A7 7 0 0 0 5 9.500C5 14.800 12 21 12 21z"/><circle cx="12" cy="9.500" r="2.400"/>', 46, 2.2) : '<span class="sign">P</span>';
      dist.textContent = km(left);
      text.textContent = route.entry.direct ? 'до места: ' + state.dest.label : 'до парковки: ' + title(route.entry.p);
    }
    const secs = route.drive && t && t.total ? (route.drive.seconds * left) / t.total : 0;
    const when = new Date(Date.now() + secs * 1000).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
    $('nav-eta').textContent = `≈ ${Math.max(1, Math.round(secs / 60))} мин`;
    $('nav-left').textContent = `${km(left)} · ${route.entry.direct ? 'на месте' : 'на парковке'} в ${when}`;
  } else {
    ic.innerHTML = I.walk;
    dist.textContent = km(left);
    text.textContent = 'пешком до места' + (state.dest ? ': ' + state.dest.label : '');
    $('nav-eta').textContent = `${minutes(left)} мин пешком`;
    $('nav-left').textContent = 'машина осталась на парковке: ' + title(route.entry.p);
  }
}

/** Keep the position in view, a little below the middle, with the map turned the way the car is heading. */
function navCamera() {
  if (!map || !geo.follow || !geo.pos) return;
  const turning = nav.phase === 'drive' && geo.course !== null;
  map.easeTo({
    center: [geo.pos.lon, geo.pos.lat], zoom: nav.phase === 'drive' ? 16.6 : 17.3, bearing: turning ? geo.course : 0,
    offset: [0, Math.round(map.getContainer().clientHeight * 0.14)], duration: reduceMotion() ? 0 : 900, easing: (k) => k,
  });
}

// ---------------------------------------------------------------- sheet
// Three resting heights; the sheet follows the finger between them.
function sheetPx(s) {
  const h = el.app.clientHeight;
  const routing = state.route !== null && !!route;
  if (s === 'low') return Math.max(72, el.grip.offsetHeight);
  if (s === 'full') return Math.max(240, h - (wide() ? 110 : 76));
  if (routing) return wide() ? Math.min(h - 120, 640) : Math.round(h * 0.5);
  // the list: just tall enough for one row of cards
  return Math.min(Math.round(h * 0.6), el.grip.offsetHeight + el.listView.offsetHeight + 14);
}
function setSheet(s) {
  state.sheet = s;
  const routing = state.route !== null && !!route;
  el.sheet.classList.toggle('list', s === 'full' && !routing); // fully open, the cards become an ordinary list
  el.app.style.setProperty('--sheet-h', (el.sheet.hidden ? 0 : sheetPx(s)) + 'px');
}
/** The sheet is there only when it has something to show: results, a picked parking place or a route. */
function syncSheet() {
  const routing = state.route !== null && !!route;
  const has = routing || !!state.dest || (!!ranked.extra && state.picked !== null);
  el.sheet.hidden = !!data && (!has || !!pickTarget);
  setSheet(state.sheet);
}
function wireSheet() {
  const order = ['low', 'half', 'full'];
  const cycle = () => setSheet(order[(order.indexOf(state.sheet) + 1) % order.length]);
  let drag = null;
  el.grip.addEventListener('pointerdown', (e) => {
    const b = e.target.closest('button, a');
    if (b && b !== el.handle) return;
    drag = { y: e.clientY, h: el.sheet.offsetHeight, moved: false, onHandle: b === el.handle, lastY: e.clientY, lastT: performance.now(), v: 0 };
    el.grip.setPointerCapture(e.pointerId);
  });
  el.grip.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dy = e.clientY - drag.y;
    if (!drag.moved && Math.abs(dy) < 6) return;
    if (!drag.moved) {
      drag.moved = true;
      el.sheet.classList.add('dragging');
    }
    const now = performance.now();
    drag.v = (e.clientY - drag.lastY) / Math.max(1, now - drag.lastT);
    drag.lastY = e.clientY;
    drag.lastT = now;
    const h = Math.max(sheetPx('low') - 24, Math.min(sheetPx('full') + 24, drag.h - dy));
    el.app.style.setProperty('--sheet-h', h + 'px');
  });
  const end = (e) => {
    if (!drag) return;
    const d = drag;
    drag = null;
    el.sheet.classList.remove('dragging');
    if (!d.moved) {
      if (d.onHandle && e.type === 'pointerup') cycle(); // a tap on the handle steps through the three heights
      return;
    }
    const h = d.h - (e.clientY - d.y) - d.v * 160; // where a flick would carry it
    let best = state.sheet;
    let bd = Infinity;
    for (const s of order) {
      const diff = Math.abs(sheetPx(s) - h);
      if (diff < bd) {
        bd = diff;
        best = s;
      }
    }
    setSheet(best);
  };
  el.grip.addEventListener('pointerup', end);
  el.grip.addEventListener('pointercancel', end);
  el.handle.addEventListener('click', (e) => { if (e.detail === 0) cycle(); }); // keyboard
  addEventListener('resize', () => setSheet(state.sheet));
}

// ---------------------------------------------------------------- search box
const ICON = {
  street: '<path d="M4 20L9 4M20 20L15 4M12 6v3M12 12v3M12 18v2"/>',
  address: '<path d="M4 11l8-7 8 7v9H4z"/><path d="M10 20v-5h4v5"/>',
  poi: '<path d="M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.4"/>',
  area: '<path d="M4 6l5-2 6 2 5-2v14l-5 2-6-2-5 2z"/><path d="M9 4v14M15 6v14"/>',
  coord: '<circle cx="12" cy="12" r="6"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>',
  recent: '<circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/>',
  gps: '<path d="M20 4L4 11l6.5 2.5L13 20z"/>',
};
const icon = (t) => `<span class="sug-ic">${svg(ICON[t] || ICON.poi, 18, 1.9)}</span>`;

let sugItems = [];
let sugActive = -1;

function syncClear() {
  el.clear.hidden = !el.q.value;
}

function showSuggestions(items, heading) {
  sugItems = items;
  sugActive = -1;
  if (!items.length) {
    el.sug.hidden = true;
    return;
  }
  let html = heading ? `<li class="head" role="presentation">${escapeHtml(heading)}</li>` : '';
  items.forEach((it, i) => {
    if (it.type === 'note') html += `<li class="note" role="presentation"><span><span class="sug-t">${escapeHtml(it.title)}</span><span class="sug-s">${escapeHtml(it.sub || '')}</span></span></li>`;
    else html += `<li role="option" id="sug-${i}" data-n="${i}" aria-selected="false">${icon(it.icon || it.type)}<span><span class="sug-t">${escapeHtml(it.title)}</span><span class="sug-s">${escapeHtml(it.sub || '')}</span></span></li>`;
  });
  el.sug.innerHTML = html;
  el.sug.hidden = false;
}

function suggest() {
  const text = el.q.value.trim();
  if (searchTarget === 'dest') state.q = el.q.value;
  syncClear();
  if (!search) return;
  if (!text) {
    const here = geo.ok
      ? [{ type: 'gps', icon: 'gps', title: searchTarget === 'origin' ? 'Моё место' : 'Парковки рядом со мной', sub: 'по геолокации телефона' }] : [];
    if (state.recent.length) showSuggestions(here.concat(state.recent.map((r) => ({ ...r, title: r.label, type: 'recent', icon: 'recent' }))), 'Недавние');
    else showSuggestions(here.concat(EXAMPLES.map((t) => ({ type: 'example', icon: 'poi', title: t, sub: '' }))), 'Например');
    return;
  }
  let near = null;
  if (map) {
    const c = map.getCenter();
    const [x, y] = toXY(c.lat, c.lng);
    near = { x, y };
  }
  const res = search.query(text, near, 8);
  if (!res.length) {
    showSuggestions([{ type: 'note', title: 'Ничего не нашлось', sub: 'Попробуй название улицы латиницей, как на табличках, или вставь координаты из Google Карт' }]);
    return;
  }
  showSuggestions(res);
}

function beginOriginSearch() {
  searchTarget = 'origin';
  el.top.classList.add('from-mode');
  el.q.placeholder = 'Откуда едем? Адрес или место';
  el.q.value = '';
  syncClear();
  el.q.focus();
  suggest();
}
function endOriginSearch() {
  if (searchTarget !== 'origin') return;
  searchTarget = 'dest';
  el.top.classList.remove('from-mode');
  el.q.placeholder = PLACEHOLDER;
  el.q.value = state.q;
  el.sug.hidden = true;
  syncClear();
}

function choose(i) {
  const it = sugItems[i];
  if (!it || it.type === 'note') return;
  if (it.type === 'gps') {
    const origin = searchTarget === 'origin';
    endOriginSearch();
    el.sug.hidden = true;
    el.q.blur();
    if (origin) chooseOrigin('gps');
    else {
      el.q.value = '';
      state.q = '';
      syncClear();
      startGps();
      if (geo.pos) setDestination({ lat: geo.pos.lat, lon: geo.pos.lon, label: 'Рядом со мной', sub: pointLabel(geo.pos.lat, geo.pos.lon).replace('Точка у ', 'у ') });
      else {
        geo.wantDest = true;
        toast('Определяю, где ты…');
      }
    }
    return;
  }
  let place = it;
  if (it.type === 'example') {
    place = search.query(it.title, null, 1)[0];
    if (!place || !Number.isFinite(place.lat)) return;
  }
  if (searchTarget === 'origin') {
    endOriginSearch();
    el.q.blur();
    setOrigin({ lat: place.lat, lon: place.lon, label: place.title, kind: 'address' });
    return;
  }
  el.q.value = place.title;
  state.q = place.title;
  el.sug.hidden = true;
  el.q.blur();
  syncClear();
  setDestination({ lat: place.lat, lon: place.lon, label: place.title, sub: place.sub });
}

function wireSearch() {
  let timer = 0;
  el.q.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(suggest, 70);
  });
  el.q.addEventListener('focus', suggest);
  el.q.addEventListener('keydown', (e) => {
    const options = sugItems.filter((it) => it.type !== 'note');
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!options.length) return;
      e.preventDefault();
      sugActive = (sugActive + (e.key === 'ArrowDown' ? 1 : -1) + sugItems.length) % sugItems.length;
      for (const li of el.sug.querySelectorAll('li[role="option"]')) li.setAttribute('aria-selected', String(+li.dataset.n === sugActive));
      el.q.setAttribute('aria-activedescendant', 'sug-' + sugActive);
    } else if (e.key === 'Escape') {
      el.sug.hidden = true;
      endOriginSearch();
    }
  });
  el.top.addEventListener('submit', (e) => {
    e.preventDefault();
    clearTimeout(timer);
    suggest();
    const i = sugActive >= 0 ? sugActive : sugItems.findIndex((it) => it.type !== 'note');
    if (i >= 0) choose(i);
  });
  el.sug.addEventListener('pointerdown', (e) => e.preventDefault()); // keep the keyboard open while tapping a row
  el.sug.addEventListener('click', (e) => {
    const li = e.target.closest('li[role="option"]');
    if (li) choose(+li.dataset.n);
  });
  el.clear.addEventListener('click', () => {
    el.q.value = '';
    el.q.focus();
    suggest();
  });
  document.addEventListener('pointerdown', (e) => {
    if (el.top.contains(e.target)) return;
    el.sug.hidden = true;
    endOriginSearch();
  });
}

// ---------------------------------------------------------------- other controls
// "point at the map" mode: the crosshair picks either the destination or the place the drive starts from
function pickMode(target) {
  pickTarget = target;
  const on = !!target;
  if (on) addBackStep();
  el.cross.hidden = !on;
  el.pickbar.hidden = !on;
  el.pick.setAttribute('aria-pressed', String(target === 'dest'));
  el.pickText.textContent = target === 'origin' ? 'Поставь перекрестие туда, откуда поедешь' : 'Подвинь карту, чтобы перекрестие встало на нужное место';
  el.pickOk.textContent = target === 'origin' ? 'Еду отсюда' : 'Искать здесь';
  if (on) el.sug.hidden = true;
  syncSheet();
}

function copyCoords(btn) {
  const done = () => { btn.textContent = 'Скопировано'; };
  if (navigator.clipboard) navigator.clipboard.writeText(btn.dataset.c).then(done, () => { btn.textContent = btn.dataset.c; });
  else btn.textContent = btn.dataset.c;
}

function wireControls() {
  el.results.addEventListener('click', (e) => {
    const copy = e.target.closest('.copy');
    if (copy) return copyCoords(copy);
    if (e.target.closest('a')) return undefined;
    const go = e.target.closest('[data-route]');
    if (go) return openRoute(+go.dataset.route);
    const row = e.target.closest('.res');
    if (row) select(+row.dataset.i);
    return undefined;
  });
  el.routeView.addEventListener('click', (e) => {
    const copy = e.target.closest('.copy');
    if (copy) return copyCoords(copy);
    const from = e.target.closest('[data-from]');
    if (from) return chooseOrigin(from.dataset.from);
    const fit = e.target.closest('[data-fit]');
    if (fit) return fitRoute(fit.dataset.fit);
    const act = e.target.closest('[data-act]');
    if (act && act.dataset.act === 'go') return startNav();
    if (act && act.dataset.act === 'to-parking') return toNearestParking();
    if (act && act.dataset.act === 'to-dest') return openRoute(DIRECT);
    if (act && act.dataset.act === 'steps') {
      stepsOpen = !stepsOpen;
      renderRoute();
    } else if (act && act.dataset.act === 'save-home' && state.origin) {
      state.home = { lat: state.origin.lat, lon: state.origin.lon, label: state.origin.label };
      state.origin = { ...state.home, kind: 'home' };
      saveStore();
      syncSettings();
      renderRoute();
      toast('Дом сохранён: в следующий раз маршрут сразу пойдёт от него');
    }
    return undefined;
  });
  $('route-back').addEventListener('click', closeRoute);
  $('go-direct').addEventListener('click', () => openRoute(DIRECT));
  $('nav-park').addEventListener('click', toNearestParking);
  let settle = 0;
  el.results.addEventListener('scroll', () => {
    clearTimeout(settle);
    settle = setTimeout(onCardsSettled, 140);
  }, { passive: true });
  for (const e of document.querySelectorAll('[data-sig]')) {
    const [kind, fee] = e.dataset.sig.split(':');
    e.innerHTML = signSvg(kind, fee, +e.dataset.size || 20);
  }
  $('voice-opts').addEventListener('change', (e) => {
    if (!e.target.value) return;
    nav.voiceName = e.target.value;
    saveStore();
  });
  $('voice-test').addEventListener('click', () => {
    const was = nav.voice;
    nav.voice = true;
    speak('far-200-l', 'Через 200 метров налево');
    nav.voice = was;
  });
  el.chips.addEventListener('click', (e) => {
    const c = e.target.closest('.chip');
    if (!c) return;
    if (c.dataset.kind) state.filters.kind = c.dataset.kind;
    else state.filters[c.dataset.flag] = !state.filters[c.dataset.flag];
    selected = -1;
    saveStore();
    recompute(false);
  });
  el.empty.addEventListener('click', (e) => {
    if (e.target.id !== 'reset-filters') return;
    Object.assign(state.filters, { kind: 'all', freeOnly: false, noCustomers: false });
    saveStore();
    recompute(false);
  });

  el.pick.addEventListener('click', () => pickMode(pickTarget ? null : 'dest'));
  $('pick-cancel').addEventListener('click', () => pickMode(null));
  el.pickOk.addEventListener('click', () => {
    // the crosshair sits in the middle of the map element, whatever padding the camera uses
    if (!map) return;
    const r = map.getContainer().getBoundingClientRect();
    const c = map.unproject([r.width / 2, r.height / 2]);
    const target = pickTarget;
    pickMode(null);
    if (target === 'origin') setOrigin({ lat: c.lat, lon: c.lng, label: pointLabel(c.lat, c.lng), kind: 'point' });
    else setPoint(c.lat, c.lng);
  });
  $('zin').addEventListener('click', () => map && map.zoomIn());
  $('zout').addEventListener('click', () => map && map.zoomOut());
  el.locate.addEventListener('click', () => {
    startGps();
    geo.follow = true;
    el.locate.setAttribute('aria-pressed', 'true');
    if (nav.on) navCamera();
    else if (geo.pos && map) map.easeTo({ center: [geo.pos.lon, geo.pos.lat], zoom: Math.max(map.getZoom(), 15.5), duration: reduceMotion() ? 0 : 600 });
    else toast('Определяю, где ты…');
  });
  $('nav-stop').addEventListener('click', () => stopNav());
  const voiceBtn = $('nav-voice');
  const syncVoice = () => {
    voiceBtn.innerHTML = nav.voice ? I.sound : I.mute;
    voiceBtn.setAttribute('aria-pressed', String(nav.voice));
  };
  syncVoice();
  voiceBtn.addEventListener('click', () => {
    nav.voice = !nav.voice;
    if (!nav.voice) hush();
    saveStore();
    syncVoice();
  });
  document.addEventListener('visibilitychange', () => { if (nav.on && document.visibilityState === 'visible') holdScreen(true); });

  // about / settings
  const openAbout = (on) => {
    el.about.hidden = !on;
    if (on) {
      addBackStep();
      $('about-close').focus();
    }
  };
  addEventListener('popstate', onBack);
  $('about-open').addEventListener('click', () => openAbout(true));
  $('about-close').addEventListener('click', () => openAbout(false));
  el.about.addEventListener('click', (e) => { if (e.target === el.about) openAbout(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !el.about.hidden) openAbout(false); });
  $('nav-opts').addEventListener('change', (e) => {
    if (!NAV[e.target.value]) return;
    state.nav = e.target.value;
    saveStore();
    render();
  });
  $('opt-private').addEventListener('change', (e) => {
    state.filters.showPrivate = e.target.checked;
    saveStore();
    applyParkingFilters();
    recompute(false);
  });
  el.homeLine.addEventListener('click', (e) => {
    if (!e.target.closest('[data-act="home-clear"]')) return;
    state.home = null;
    if (state.origin && state.origin.kind === 'home') state.origin = null;
    saveStore();
    syncSettings();
    if (state.route !== null) updateRoute(false);
  });
}

function syncSettings() {
  const r = $('nav-' + state.nav);
  if (r) r.checked = true;
  $('opt-private').checked = state.filters.showPrivate;
  const v = document.querySelector(`#voice-opts input[value="${nav.voiceName}"]`);
  if (v) v.checked = true;
  $('voice-box').hidden = !geo.ok;
  el.homeLine.innerHTML = state.home
    ? `${escapeHtml(state.home.label)} · <button type="button" class="link" data-act="home-clear">Убрать</button>`
    : 'Пока не задан. Открой маршрут до любой парковки, укажи, откуда едешь («На карте» или «Адрес»), и нажми «Сохранить как Дом»: дальше маршруты будут строиться от него сами.';
}

function showStats(meta) {
  const d = meta.snapshot ? new Date(meta.snapshot) : null;
  const date = d && !Number.isNaN(+d) ? d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' }) : 'неизвестно';
  el.stats.textContent = `Парковок: ${meta.parking} (вдоль улиц ${meta.parkingStreet}, площадок ${meta.parkingLots}, гаражей ${meta.parkingGarages}). ` +
    `Для поиска: улиц ${meta.streets}, адресов ${meta.addresses}, мест ${meta.pois}. Снимок карты от ${date}.`;
}

// ---------------------------------------------------------------- start
async function start(saved) {
  loadStore();
  if (saved && typeof saved === 'object') {
    if (saved.filters) Object.assign(state.filters, saved.filters);
    if (NAV[saved.nav]) state.nav = saved.nav;
    if (isPlace(saved.dest)) state.dest = saved.dest;
    if (['low', 'half', 'full'].includes(saved.sheet)) state.sheet = saved.sheet;
    if (typeof saved.q === 'string') state.q = saved.q;
    if (Array.isArray(saved.recent) && !state.recent.length) state.recent = saved.recent;
    if (isPlace(saved.home)) state.home = saved.home;
    if (isPlace(saved.origin)) state.origin = saved.origin;
    if (Number.isInteger(saved.route) || saved.route === DIRECT) state.route = saved.route;
  }
  window.claude?.hot?.snapshot?.(() => ({
    q: state.q, dest: state.dest, filters: state.filters, nav: state.nav, sheet: state.sheet, recent: state.recent, home: state.home,
    origin: state.origin && state.origin.kind !== 'gps' ? state.origin : null, route: state.route,
  }));
  setSheet(state.sheet);
  wireSheet();
  wireSearch();
  wireControls();
  syncSettings();
  el.q.value = state.q;
  syncClear();
  geo.ok = await geoAvailable();
  el.locate.hidden = !geo.ok;
  syncSettings();

  if (window.PARKING_APP && 'serviceWorker' in navigator) {
    const had = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register('sw.js').catch(() => { /* the page still works online */ });
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (had) toast('Приложение обновилось. Закрой и открой его заново'); });
  }

  const library = loadMapLibrary(); // in parallel with the data
  let raw;
  try {
    raw = await loadAll();
  } catch (err) {
    el.status.innerHTML = 'Не получилось загрузить данные карты. Проверь соединение и попробуй ещё раз.<br><button type="button" class="btn" id="retry">Повторить</button>';
    $('retry').addEventListener('click', () => location.reload());
    return;
  }
  setStatus('Строю карту…', 7.5, 8);
  data = { roads: raw.roads, places: raw.places, meta: raw.meta, drive: raw.drive, parks: prepareParking(raw.parking) };
  showStats(raw.meta);
  search = buildSearch(raw.places);
  graph = buildGraph(raw.roads);
  try {
    if (!(await library)) throw new Error('map library missing');
    registerGlyphs(raw.glyphs);
    await initMap(raw);
  } catch (err) {
    map = null;
    $('map-note').hidden = false;
  }
  // handy when debugging in the console
  window.__parking = { state, data, geo, nav, get map() { return map; }, get ranked() { return ranked; }, get route() { return route; } };

  const reopen = state.route;
  if (state.dest) setDestination(state.dest, { silent: true });
  else render();
  if (state.dest && reopen !== null && (reopen === DIRECT || data.parks[reopen])) openRoute(reopen);
}

if (window.claude?.hot?.ready) window.claude.hot.ready(start);
else start(window.claude?.hot?.data ?? {});
