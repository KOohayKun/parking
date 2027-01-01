// Coordinates in the data files are integers: degrees × 1e5, delta-encoded along each line.
// Distances are computed on a flat local grid in metres, which is accurate to well under 1 % across the city.

export const LAT0 = 45.2551;
export const LON0 = 19.8452;
const KX = 111320 * Math.cos((LAT0 * Math.PI) / 180);
const KY = 110540;

/** degrees -> local metres */
export function toXY(lat, lon) {
  return [(lon - LON0) * KX, (lat - LAT0) * KY];
}

/** local metres -> degrees */
export function toLatLon(x, y) {
  return [y / KY + LAT0, x / KX + LON0];
}

/** [lat0, lon0, dlat, dlon, …] (1e5 ints) -> flat Float64Array of local metres [x0, y0, x1, y1, …] */
export function decodeXY(g) {
  const n = g.length >> 1;
  const out = new Float64Array(n * 2);
  let la = 0;
  let lo = 0;
  for (let i = 0; i < n; i++) {
    la = i === 0 ? g[0] : la + g[i * 2];
    lo = i === 0 ? g[1] : lo + g[i * 2 + 1];
    out[i * 2] = (lo / 1e5 - LON0) * KX;
    out[i * 2 + 1] = (la / 1e5 - LAT0) * KY;
  }
  return out;
}

/** [lat0, lon0, dlat, dlon, …] (1e5 ints) -> [[lon, lat], …] for GeoJSON */
export function decodeLonLat(g) {
  const n = g.length >> 1;
  const out = new Array(n);
  let la = 0;
  let lo = 0;
  for (let i = 0; i < n; i++) {
    la = i === 0 ? g[0] : la + g[i * 2];
    lo = i === 0 ? g[1] : lo + g[i * 2 + 1];
    out[i] = [lo / 1e5, la / 1e5];
  }
  return out;
}

export function dist(ax, ay, bx, by) {
  return Math.hypot(ax - bx, ay - by);
}

/** Points every `step` metres along a polyline given as flat [x, y, …]; always includes both ends. */
export function sampleLine(xy, step) {
  const out = [];
  const n = xy.length >> 1;
  if (n === 0) return out;
  out.push([xy[0], xy[1]]);
  for (let i = 1; i < n; i++) {
    const ax = xy[i * 2 - 2];
    const ay = xy[i * 2 - 1];
    const bx = xy[i * 2];
    const by = xy[i * 2 + 1];
    const len = Math.hypot(bx - ax, by - ay);
    const parts = Math.max(1, Math.ceil(len / step));
    for (let k = 1; k <= parts; k++) {
      out.push([ax + ((bx - ax) * k) / parts, ay + ((by - ay) * k) / parts]);
    }
  }
  return out;
}

/** Shortest distance from a point to a polyline (flat [x, y, …]) and the closest point on it. */
export function nearestOnLine(xy, px, py) {
  let best = Infinity;
  let bx = xy[0];
  let by = xy[1];
  const n = xy.length >> 1;
  for (let i = 1; i < n; i++) {
    const ax = xy[i * 2 - 2];
    const ay = xy[i * 2 - 1];
    const dx = xy[i * 2] - ax;
    const dy = xy[i * 2 + 1] - ay;
    const l2 = dx * dx + dy * dy;
    let t = l2 === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / l2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const qx = ax + t * dx;
    const qy = ay + t * dy;
    const d = Math.hypot(px - qx, py - qy);
    if (d < best) {
      best = d;
      bx = qx;
      by = qy;
    }
  }
  if (n === 1) best = Math.hypot(px - xy[0], py - xy[1]);
  return { d: best, x: bx, y: by };
}

/** Even-odd test: is the point inside the ring (flat [x, y, …], closed or not)? */
export function inRing(xy, px, py) {
  let inside = false;
  const n = xy.length >> 1;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = xy[i * 2];
    const yi = xy[i * 2 + 1];
    const xj = xy[j * 2];
    const yj = xy[j * 2 + 1];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
