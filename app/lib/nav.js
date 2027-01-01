// Following a route with a moving position: where along the drawn line the viewer is, and how far off it.

import { toXY, toLatLon } from './geo.js';

/** A route line prepared for matching: flat local metres and the running length at every point. */
export function makeTrack(coords) {
  const n = coords.length;
  const xy = new Float64Array(n * 2);
  const cum = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const [x, y] = toXY(coords[i][1], coords[i][0]);
    xy[i * 2] = x;
    xy[i * 2 + 1] = y;
    if (i) cum[i] = cum[i - 1] + Math.hypot(x - xy[i * 2 - 2], y - xy[i * 2 - 1]);
  }
  return { xy, cum, n, total: n ? cum[n - 1] : 0 };
}

/**
 * The point of the line closest to (x, y): { s: metres from the start, d: metres off the line, x, y }.
 * With `from` / `to` only that stretch is searched, so a route that doubles back (a U-turn on a boulevard)
 * does not make the position jump ahead.
 */
export function locate(track, x, y, from = -Infinity, to = Infinity) {
  let best = null;
  for (let i = 1; i < track.n; i++) {
    if (track.cum[i] < from || track.cum[i - 1] > to) continue;
    const ax = track.xy[i * 2 - 2];
    const ay = track.xy[i * 2 - 1];
    const dx = track.xy[i * 2] - ax;
    const dy = track.xy[i * 2 + 1] - ay;
    const l2 = dx * dx + dy * dy;
    let t = l2 ? ((x - ax) * dx + (y - ay) * dy) / l2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const px = ax + dx * t;
    const py = ay + dy * t;
    const d = Math.hypot(px - x, py - y);
    if (!best || d < best.d) best = { s: track.cum[i - 1] + Math.sqrt(l2) * t, d, x: px, y: py };
  }
  return best;
}

/** The part of the line still ahead, as [[lon, lat], …] starting at the matched point. */
export function ahead(track, s) {
  const out = [];
  for (let i = 1; i < track.n; i++) {
    if (track.cum[i] <= s) continue;
    if (!out.length) {
      const seg = track.cum[i] - track.cum[i - 1];
      const t = seg ? (s - track.cum[i - 1]) / seg : 0;
      const x = track.xy[i * 2 - 2] + (track.xy[i * 2] - track.xy[i * 2 - 2]) * t;
      const y = track.xy[i * 2 - 1] + (track.xy[i * 2 + 1] - track.xy[i * 2 - 1]) * t;
      const [la, lo] = toLatLon(x, y);
      out.push([lo, la]);
    }
    const [la, lo] = toLatLon(track.xy[i * 2], track.xy[i * 2 + 1]);
    out.push([lo, la]);
  }
  return out;
}

/** Compass course in degrees from one local point to another (0 = north, 90 = east). */
export function course(ax, ay, bx, by) {
  return ((Math.atan2(bx - ax, by - ay) * 180) / Math.PI + 360) % 360;
}

/** A circle of `radius` metres around a point, as a GeoJSON polygon ring. */
export function circle(lat, lon, radius) {
  const [x, y] = toXY(lat, lon);
  const ring = [];
  for (let k = 0; k <= 40; k++) {
    const a = (k / 40) * Math.PI * 2;
    const [la, lo] = toLatLon(x + Math.cos(a) * radius, y + Math.sin(a) * radius);
    ring.push([lo, la]);
  }
  return ring;
}
