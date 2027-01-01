// The map is drawn from the bundled data (no tile server): this file turns the data into GeoJSON
// and describes how each layer looks in the light and the dark theme.

import { decodeLonLat } from './geo.js';
import { signImage, feeKind, KINDS, FEES } from './icons.js';

export const PALETTE = {
  light: {
    land: '#eef0ec', green: '#d4e4c9', water: '#a9c9e8', rail: '#b6bcc6', foot: '#c4cad3',
    road: ['#ffc56e', '#ffe08f', '#fff0bf', '#ffffff', '#ffffff', '#ffffff', '#efe9f6'],
    casing: ['#d99a3a', '#d9b65a', '#d8c98f', '#c9cfd7', '#cfd5dc', '#d6dbe1', '#d3c9e3'],
    label: '#3b4654', halo: '#ffffff', place: '#566173', house: '#7b8696', poi: '#5d6878',
    street: '#f08c00', lot: '#2563eb', garage: '#6d3fd9', priv: '#9aa3af', streetEdge: '#b86400', lotEdge: '#1d4ed8',
    garageEdge: '#5327b8', sel: '#0b1220', pkText: '#ffffff', route: '#1652d9', routeCase: '#ffffff', walk: '#0f1826',
  },
  dark: {
    land: '#10141b', green: '#14241a', water: '#0d2944', rail: '#3b4452', foot: '#2e3643',
    road: ['#6b5a34', '#59503a', '#47485a', '#343f51', '#2b3545', '#232b38', '#2d2740'],
    casing: ['#3d331e', '#332e22', '#272a36', '#1c2330', '#191f2a', '#171c26', '#1e1a2c'],
    label: '#c6cfdb', halo: '#10141b', place: '#93a0b3', house: '#6f7b8c', poi: '#8e9aab',
    street: '#ffa630', lot: '#5b93ff', garage: '#a98bff', priv: '#5b6472', streetEdge: '#ffc878', lotEdge: '#9dbdff',
    garageEdge: '#cdbcff', sel: '#ffffff', pkText: '#0b1220', route: '#6b9bff', routeCase: '#0b1220', walk: '#eef2f7',
  },
};

// line widths in px at zoom levels, per road class (0 motorway … 5 service, 6 pedestrian)
const WIDTH = [
  [10, 1.4, 14, 4.5, 18, 18],
  [10, 1.1, 14, 4, 18, 16],
  [11, 0.8, 14, 3.2, 18, 14],
  [12, 0.6, 14, 2.6, 18, 12],
  [13, 0.5, 15, 2.2, 18, 10],
  [14.5, 0.4, 16, 1.4, 18, 6],
  [13, 0.5, 15, 2.2, 18, 9],
];
const MINZ = [9, 9, 10, 11, 12.5, 14.5, 13];
const ORDER = [5, 6, 4, 3, 2, 1, 0]; // drawn bottom to top

const grow = (stops, add = 0) => {
  const s = [];
  for (let i = 0; i < stops.length; i += 2) s.push(stops[i], stops[i + 1] + add);
  return ['interpolate', ['exponential', 1.6], ['zoom'], ...s];
};

export function roadsGeoJSON(roads) {
  const features = [];
  for (const r of roads) {
    const props = { c: r[0] };
    if (r[2]) props.n = r[2];
    if (r[1] & 2) props.t = 1;
    features.push({ type: 'Feature', properties: props, geometry: { type: 'LineString', coordinates: decodeLonLat(r[3]) } });
  }
  return { type: 'FeatureCollection', features };
}

export function baseGeoJSON(base) {
  const areas = [];
  const lines = [];
  const labels = [];
  for (const b of base) {
    if (b[0] === 'w' || b[0] === 'g') {
      areas.push({ type: 'Feature', properties: { k: b[0] }, geometry: { type: 'Polygon', coordinates: b[1].map(decodeLonLat) } });
    } else if (b[0] === 'r' || b[0] === 'l') {
      lines.push({ type: 'Feature', properties: { k: b[0] }, geometry: { type: 'LineString', coordinates: decodeLonLat(b[1]) } });
    } else if (b[0] === 'p') {
      labels.push({ type: 'Feature', properties: { n: b[1], t: b[2] }, geometry: { type: 'Point', coordinates: [b[4] / 1e5, b[3] / 1e5] } });
    }
  }
  return {
    areas: { type: 'FeatureCollection', features: areas },
    lines: { type: 'FeatureCollection', features: lines },
    labels: { type: 'FeatureCollection', features: labels },
  };
}

export function parkingGeoJSON(parks) {
  const shapes = [];
  const points = [];
  for (const p of parks) {
    const props = { i: p.index, k: p.kind === 'multi' || p.kind === 'under' ? 'garage' : p.kind, a: p.access, c: p.cap || 0, f: feeKind(p) };
    if (p.raw.g) {
      const coords = decodeLonLat(p.raw.g);
      if (p.isLine) shapes.push({ type: 'Feature', properties: { ...props, l: 1 }, geometry: { type: 'LineString', coordinates: coords } });
      else {
        const first = coords[0];
        const last = coords[coords.length - 1];
        if (first[0] !== last[0] || first[1] !== last[1]) coords.push(first);
        shapes.push({ type: 'Feature', properties: props, geometry: { type: 'Polygon', coordinates: [coords] } });
      }
    }
    points.push({ type: 'Feature', properties: props, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } });
  }
  return { shapes: { type: 'FeatureCollection', features: shapes }, points: { type: 'FeatureCollection', features: points } };
}

/** House numbers and named places for the closest zoom levels. Built only when first needed. */
export function detailGeoJSON(places) {
  const houses = [];
  const pois = [];
  for (const r of places) {
    if (r[0] === 's') {
      const h = r[6];
      for (let i = 0; i < h.length; i += 3) {
        houses.push({ type: 'Feature', properties: { h: String(h[i]) }, geometry: { type: 'Point', coordinates: [(r[4] + h[i + 2]) / 1e5, (r[3] + h[i + 1]) / 1e5] } });
      }
    } else if (r[0] === 'p') {
      pois.push({ type: 'Feature', properties: { n: r[1] }, geometry: { type: 'Point', coordinates: [r[4] / 1e5, r[3] / 1e5] } });
    }
  }
  return { houses: { type: 'FeatureCollection', features: houses }, pois: { type: 'FeatureCollection', features: pois } };
}

const kindColor = (P) => ['match', ['get', 'k'], 'street', P.street, 'garage', P.garage, P.lot];
const kindEdge = (P) => ['match', ['get', 'k'], 'street', P.streetEdge, 'garage', P.garageEdge, P.lotEdge];

/** Which parking places are drawn: private ones only when asked for. */
export function parkingFilter(showPrivate) {
  return showPrivate ? ['has', 'k'] : ['in', ['get', 'a'], ['literal', ['y', 'u', 'c']]];
}

export function layers(theme, showPrivate) {
  const P = PALETTE[theme];
  const vis = parkingFilter(showPrivate);
  const pkColor = ['case', ['in', ['get', 'a'], ['literal', ['p', 'q']]], P.priv, kindColor(P)];
  const L = [
    { id: 'bg', type: 'background', paint: { 'background-color': P.land } },
    { id: 'green', type: 'fill', source: 'areas', filter: ['==', ['get', 'k'], 'g'], paint: { 'fill-color': P.green } },
    { id: 'water', type: 'fill', source: 'areas', filter: ['==', ['get', 'k'], 'w'], paint: { 'fill-color': P.water } },
    { id: 'waterway', type: 'line', source: 'lines', filter: ['==', ['get', 'k'], 'l'], minzoom: 12, paint: { 'line-color': P.water, 'line-width': grow([12, 1, 16, 4]) } },
    { id: 'rail', type: 'line', source: 'lines', filter: ['==', ['get', 'k'], 'r'], minzoom: 11, paint: { 'line-color': P.rail, 'line-width': grow([11, 0.6, 16, 2]), 'line-dasharray': [5, 3] } },
    { id: 'foot', type: 'line', source: 'roads', filter: ['==', ['get', 'c'], 7], minzoom: 15.5, paint: { 'line-color': P.foot, 'line-width': grow([15.5, 0.6, 18, 2]), 'line-dasharray': [2, 2] } },
  ];
  for (const c of ORDER) {
    L.push({ id: 'road-case-' + c, type: 'line', source: 'roads', filter: ['==', ['get', 'c'], c], minzoom: MINZ[c],
      layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': P.casing[c], 'line-width': grow(WIDTH[c], c <= 2 ? 2 : 1.4) } });
  }
  for (const c of ORDER) {
    L.push({ id: 'road-' + c, type: 'line', source: 'roads', filter: ['==', ['get', 'c'], c], minzoom: MINZ[c],
      layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': P.road[c], 'line-width': grow(WIDTH[c]) } });
  }
  L.push(
    { id: 'pk-fill', type: 'fill', source: 'parking', minzoom: 13.5, filter: ['all', ['==', ['geometry-type'], 'Polygon'], vis],
      paint: { 'fill-color': pkColor, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 13.5, 0.35, 16, theme === 'dark' ? 0.55 : 0.5, 18, 0.62] } },
    { id: 'pk-edge', type: 'line', source: 'parking', minzoom: 15, filter: ['all', ['==', ['geometry-type'], 'Polygon'], ['!=', ['get', 'a'], 'c'], vis],
      paint: { 'line-color': ['case', ['in', ['get', 'a'], ['literal', ['p', 'q']]], P.priv, kindEdge(P)], 'line-width': grow([15, 0.6, 18, 1.6]) } },
    // customers-only car parks get a dashed outline
    { id: 'pk-edge-c', type: 'line', source: 'parking', minzoom: 15, filter: ['all', ['==', ['geometry-type'], 'Polygon'], ['==', ['get', 'a'], 'c'], vis],
      paint: { 'line-color': kindEdge(P), 'line-width': grow([15, 0.8, 18, 1.8]), 'line-dasharray': [2, 2] } },
    { id: 'pk-kerb', type: 'line', source: 'parking', minzoom: 13.5, filter: ['all', ['==', ['geometry-type'], 'LineString'], vis],
      layout: { 'line-cap': 'round' }, paint: { 'line-color': P.street, 'line-opacity': 0.75, 'line-width': grow([13.5, 2, 16, 5, 18, 12]) } },
  );
  // the route: a solid line for the drive, dots for the walk from the parking place
  const isDrive = ['==', ['get', 'k'], 'd'];
  const isWalk = ['==', ['get', 'k'], 'w'];
  const round = { 'line-cap': 'round', 'line-join': 'round' };
  L.push(
    { id: 'route-case', type: 'line', source: 'route', filter: isDrive, layout: round, paint: { 'line-color': P.routeCase, 'line-width': grow([10, 5.5, 14, 9, 18, 15]) } },
    { id: 'route-drive', type: 'line', source: 'route', filter: isDrive, layout: round, paint: { 'line-color': P.route, 'line-width': grow([10, 3.2, 14, 5.5, 18, 10]) } },
    { id: 'route-walk-case', type: 'line', source: 'route', filter: isWalk, layout: round, paint: { 'line-color': P.routeCase, 'line-width': grow([12, 5, 18, 10]) } },
    { id: 'route-walk', type: 'line', source: 'route', filter: isWalk, layout: round, paint: { 'line-color': P.walk, 'line-width': grow([12, 3, 18, 6]), 'line-dasharray': [0, 2] } },
  );
  // street names
  const label = (id, classes, minzoom, size) => ({
    id, type: 'symbol', source: 'roads', minzoom, filter: ['all', ['has', 'n'], ['in', ['get', 'c'], ['literal', classes]]],
    layout: { 'symbol-placement': 'line', 'text-field': ['get', 'n'], 'text-font': ['regular'], 'text-size': size, 'symbol-spacing': 340,
      'text-max-angle': 32, 'text-letter-spacing': 0.02, 'text-padding': 3 },
    paint: { 'text-color': P.label, 'text-halo-color': P.halo, 'text-halo-width': 1.6 },
  });
  L.push(
    label('label-minor', [5, 7], 16.6, 10.5),
    label('label-local', [4, 6], 14.6, ['interpolate', ['linear'], ['zoom'], 14.6, 10.5, 18, 13]),
    label('label-major', [0, 1, 2, 3], 12.6, ['interpolate', ['linear'], ['zoom'], 12.6, 10.5, 18, 14]),
  );
  L.push(
    { id: 'pk-dot', type: 'circle', source: 'parking-pt', maxzoom: 14.8, filter: vis,
      paint: { 'circle-color': pkColor, 'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 1.2, 13, 2.6, 15.5, 5],
        'circle-stroke-color': P.halo, 'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 12, 0, 14, 1] } },
// every parking place carries a sign that says what it is: car park, garage or kerbside, paid or free
    { id: 'pk-sign', type: 'symbol', source: 'parking-pt', minzoom: 14.8, filter: vis,
      layout: { 'icon-image': ['concat', 'pk-', ['get', 'k'], '-', ['get', 'f']], 'icon-size': ['interpolate', ['linear'], ['zoom'], 14.8, 0.6, 17, 0.88, 18.5, 1.05],
        'icon-padding': 0, 'symbol-sort-key': ['-', 0, ['get', 'c']] } },
    { id: 'house', type: 'symbol', source: 'houses', minzoom: 17, layout: { 'text-field': ['get', 'h'], 'text-font': ['regular'], 'text-size': 9.5, 'text-padding': 2 },
      paint: { 'text-color': P.house, 'text-halo-color': P.halo, 'text-halo-width': 1 } },
    { id: 'poi', type: 'symbol', source: 'pois', minzoom: 16.6,
      layout: { 'text-field': ['get', 'n'], 'text-font': ['regular'], 'text-size': 10.5, 'text-max-width': 7, 'text-padding': 14 },
      paint: { 'text-color': P.poi, 'text-halo-color': P.halo, 'text-halo-width': 1.2 } },
    { id: 'place-small', type: 'symbol', source: 'labels', minzoom: 12, maxzoom: 16.5,
      filter: ['in', ['get', 't'], ['literal', ['quarter', 'neighbourhood', 'suburb', 'hamlet']]],
      layout: { 'text-field': ['get', 'n'], 'text-font': ['bold'], 'text-size': ['interpolate', ['linear'], ['zoom'], 12, 9.5, 16, 12.5], 'text-transform': 'uppercase',
        'text-letter-spacing': 0.1, 'text-max-width': 7, 'text-padding': 8 },
      paint: { 'text-color': P.place, 'text-halo-color': P.halo, 'text-halo-width': 1.6 } },
    { id: 'place-big', type: 'symbol', source: 'labels', maxzoom: 14.5, filter: ['in', ['get', 't'], ['literal', ['city', 'town', 'village']]],
      layout: { 'text-field': ['get', 'n'], 'text-font': ['bold'], 'text-size': ['match', ['get', 't'], 'city', 17, 'town', 13, 11.5], 'text-max-width': 8, 'text-padding': 6 },
      paint: { 'text-color': P.label, 'text-halo-color': P.halo, 'text-halo-width': 1.8 } },
    // direction of travel along the drive
    { id: 'route-arrows', type: 'symbol', source: 'route', minzoom: 13.5, filter: isDrive,
      layout: { 'symbol-placement': 'line', 'text-field': '›', 'text-font': ['regular'], 'text-size': ['interpolate', ['linear'], ['zoom'], 13.5, 13, 18, 22], 'symbol-spacing': 70,
        'text-keep-upright': false, 'text-allow-overlap': true, 'text-ignore-placement': true },
      paint: { 'text-color': P.routeCase } },
    // how precise the viewer's position is
    { id: 'me-area', type: 'fill', source: 'me', paint: { 'fill-color': P.route, 'fill-opacity': 0.13 } },
    { id: 'me-edge', type: 'line', source: 'me', paint: { 'line-color': P.route, 'line-opacity': 0.45, 'line-width': 1 } },
    // the chosen parking place
    { id: 'sel-fill', type: 'fill', source: 'sel', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': P.sel, 'fill-opacity': 0.12 } },
    { id: 'sel-line', type: 'line', source: 'sel', filter: ['!=', ['geometry-type'], 'Point'], layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': P.sel, 'line-width': grow([13, 2, 18, 4]) } },
    { id: 'sel-pt', type: 'circle', source: 'sel', filter: ['==', ['geometry-type'], 'Point'],
      paint: { 'circle-radius': 13, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': P.sel, 'circle-stroke-width': 3 } },
  );
  return L;
}

export function buildStyle(theme, data, showPrivate) {
  const empty = { type: 'FeatureCollection', features: [] };
  return {
    version: 8,
    glyphs: 'glyph://{fontstack}/{range}',
    sources: {
      areas: { type: 'geojson', data: data.areas, tolerance: 0.3 },
      lines: { type: 'geojson', data: data.lines, tolerance: 0.3 },
      labels: { type: 'geojson', data: data.labels },
      roads: { type: 'geojson', data: data.roads, tolerance: 0.25, maxzoom: 15 },
      parking: { type: 'geojson', data: data.parking, tolerance: 0.1, maxzoom: 16 },
      'parking-pt': { type: 'geojson', data: data.parkingPt },
      houses: { type: 'geojson', data: empty },
      pois: { type: 'geojson', data: empty },
      sel: { type: 'geojson', data: empty },
      route: { type: 'geojson', data: empty, tolerance: 0.1 },
      me: { type: 'geojson', data: empty },
    },
    layers: layers(theme, showPrivate),
  };
}

/** The sign images the map needs. They are drawn on demand: the map asks for a missing image by name. */
export function ensureSign(map, id, theme) {
  const m = /^pk-(lot|garage|street)-(paid|free|unknown)$/.exec(id);
  if (!m || map.hasImage(id)) return;
  map.addImage(id, signImage(m[1], m[2], signColors(theme)), { pixelRatio: 2 });
}
function signColors(theme) {
  const P = PALETTE[theme];
  return { lot: P.lot, garage: P.garage, street: P.street, ink: theme === 'dark' ? '#241500' : '#2a1a00', edge: P.halo };
}

/** Recolour an existing map for another theme without reloading its data. */
export function repaint(map, theme, showPrivate) {
  for (const l of layers(theme, showPrivate)) {
    if (!map.getLayer(l.id)) continue;
    for (const [k, v] of Object.entries(l.paint || {})) map.setPaintProperty(l.id, k, v);
  }
  for (const kind of KINDS) {
    for (const fee of FEES) {
      const id = `pk-${kind}-${fee}`;
      if (map.hasImage(id)) map.updateImage(id, signImage(kind, fee, signColors(theme)));
    }
  }
}
