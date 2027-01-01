// Parking places: decode the records and rank them for a destination.

import { decodeXY, toXY, toLatLon, sampleLine, nearestOnLine, inRing } from './geo.js';

export const KIND_LABEL = {
  street: 'Вдоль улицы',
  lot: 'Площадка',
  multi: 'Многоэтажный паркинг',
  under: 'Подземный паркинг',
};

const WALK_M_PER_MIN = 80; // 4.8 km/h
const SEARCH_RADIUS = 1100; // straight-line metres considered around the destination
const WALK_LIMIT = 1500; // metres on foot we are willing to follow along the network
const DETOUR = 1.35; // straight line -> walking estimate where the network is unknown

/** Turn raw records into objects with metric geometry. Done once after loading. */
export function prepareParking(records) {
  return records.map((r, index) => {
    const [cx, cy] = toXY(r.p[0] / 1e5, r.p[1] / 1e5);
    const p = {
      index,
      id: r.i,
      kind: r.k,
      access: r.a, // y public · u not stated · c customers · p private · q probably residents only
      fee: r.f, // 1 paid · 0 free · -1 not stated
      cap: r.c || 0,
      capEstimated: !!r.ce,
      name: r.n || '',
      street: r.s || '',
      info: r.t || '',
      isLine: !!r.l,
      lat: r.p[0] / 1e5,
      lon: r.p[1] / 1e5,
      x: cx,
      y: cy,
      raw: r,
      xy: null,
      samples: null,
      minX: cx,
      maxX: cx,
      minY: cy,
      maxY: cy,
    };
    if (r.g) {
      p.xy = decodeXY(r.g);
      for (let i = 0; i < p.xy.length; i += 2) {
        if (p.xy[i] < p.minX) p.minX = p.xy[i];
        if (p.xy[i] > p.maxX) p.maxX = p.xy[i];
        if (p.xy[i + 1] < p.minY) p.minY = p.xy[i + 1];
        if (p.xy[i + 1] > p.maxY) p.maxY = p.xy[i + 1];
      }
    }
    if (r.e) {
      const [ex, ey] = toXY(r.e[0] / 1e5, r.e[1] / 1e5);
      p.entrance = [ex, ey];
    }
    return p;
  });
}

function samplesOf(p) {
  if (p.samples) return p.samples;
  if (p.entrance) p.samples = [p.entrance];
  else if (p.xy) {
    p.samples = sampleLine(p.xy, 18);
    p.samples.push([p.x, p.y]);
  } else p.samples = [[p.x, p.y]];
  return p.samples;
}

export function title(p) {
  if (p.name) return p.name;
  if (p.street) return p.street;
  return KIND_LABEL[p.kind] || 'Парковка';
}

export function feeLabel(p) {
  return p.fee === 1 ? 'платно' : p.fee === 0 ? 'бесплатно' : 'оплата не указана';
}

export function accessLabel(p) {
  return { c: 'для клиентов', p: 'частная', q: 'вероятно, для жильцов' }[p.access] || '';
}

export function capLabel(p) {
  if (!p.cap) return '';
  let n = p.cap;
  // a count worked out from the area is only a rough figure: do not show it to the last digit
  if (p.capEstimated) n = n >= 1000 ? Math.round(n / 100) * 100 : n >= 200 ? Math.round(n / 50) * 50 : n >= 40 ? Math.round(n / 10) * 10 : n >= 15 ? Math.round(n / 5) * 5 : n;
  const word = n % 10 === 1 && n % 100 !== 11 ? 'место' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'места' : 'мест';
  return (p.capEstimated ? '≈' : '') + n + ' ' + word;
}

export function passes(p, f) {
  if (!f.showPrivate && (p.access === 'p' || p.access === 'q')) return false;
  if (f.noCustomers && p.access === 'c') return false;
  if (f.freeOnly && p.fee !== 0) return false;
  if (f.kind === 'street' && p.kind !== 'street') return false;
  if (f.kind === 'lot' && p.kind !== 'lot') return false;
  if (f.kind === 'garage' && p.kind !== 'multi' && p.kind !== 'under') return false;
  return true;
}

/**
 * Walking distance from the destination to one parking place.
 * `field` comes from graph.walkField(); returns { walk, straight, tx, ty, approx } or null when out of reach.
 */
export function measure(p, dest, field) {
  const pts = samplesOf(p);
  let best = null;
  // a destination inside the car park itself (a mall's own lot, a square that is a car park)
  const inside = p.xy && !p.isLine && inRing(p.xy, dest.x, dest.y);
  for (const [sx, sy] of pts) {
    const straight = Math.hypot(sx - dest.x, sy - dest.y);
    if (straight > SEARCH_RADIUS + 50) continue;
    let walk;
    let approx = false;
    const net = field ? field.at(sx, sy) : NaN;
    if (straight < 45) walk = straight * 1.15; // next door: the network detour would only mislead
    else if (!field || Number.isNaN(net) || !field.seeded) {
      walk = straight * DETOUR;
      approx = true;
    } else if (net === Infinity) continue; // on the map, but not reachable on foot within the limit
    else walk = Math.max(net, straight);
    if (!best || walk < best.walk) best = { walk, straight, tx: sx, ty: sy, approx };
  }
  if (!best) return null;
  if (inside) {
    best.walk = Math.min(best.walk, 20);
    best.approx = false;
  }
  return best;
}

/** Where a driver should be sent: the closest part of a kerb strip, the entrance of a garage, the middle of a lot. */
export function driveTarget(p, m) {
  if (p.entrance) return toLatLon(p.entrance[0], p.entrance[1]);
  if (p.kind === 'street' && m) {
    if (p.isLine) return toLatLon(m.tx, m.ty);
    // for a strip drawn as an area, aim at the point of its outline nearest to the chosen sample
    const q = nearestOnLine(p.xy, m.tx, m.ty);
    return toLatLon(q.x, q.y);
  }
  return [p.lat, p.lon];
}

export function minutes(walk) {
  return Math.max(1, Math.round(walk / WALK_M_PER_MIN));
}

/**
 * Nearest parking places for a destination.
 * dest: { x, y } in local metres. Returns [{ p, walk, straight, mins, approx, target: [lat, lon] }], nearest first.
 */
export function rank(parks, graph, dest, filters, limit = 12) {
  const field = graph ? graph.walkField(dest.x, dest.y, WALK_LIMIT) : null;
  const out = [];
  for (const p of parks) {
    if (!passes(p, filters)) continue;
    if (
      p.minX - dest.x > SEARCH_RADIUS ||
      dest.x - p.maxX > SEARCH_RADIUS ||
      p.minY - dest.y > SEARCH_RADIUS ||
      dest.y - p.maxY > SEARCH_RADIUS
    )
      continue;
    const m = measure(p, dest, field);
    if (!m) continue;
    out.push({ p, walk: m.walk, straight: m.straight, mins: minutes(m.walk), approx: m.approx, target: driveTarget(p, m), exit: [m.tx, m.ty] });
  }
  out.sort((a, b) => a.walk - b.walk || b.p.cap - a.p.cap);
  return { list: out.slice(0, limit), total: out.length, field };
}
