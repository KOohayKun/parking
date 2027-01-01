// Walking network built from the road and footpath lines.
// Used to measure how far a parking place really is on foot (rivers, railways and long blocks included),
// instead of trusting the straight-line distance.

import { decodeXY } from './geo.js';

const CELL = 60; // metres, grid for "which network points are near here"
const STEP = 25; // long segments are split so that no network point is further than this from its neighbour

export function buildGraph(roads) {
  const key = new Map(); // quantised coordinate -> node id
  const xs = [];
  const ys = [];
  const eu = [];
  const ev = [];
  const ew = [];

  const node = (x, y) => {
    const k = Math.round(x * 2) * 400000 + Math.round(y * 2); // 0.5 m grid: shared OSM nodes meet exactly
    let id = key.get(k);
    if (id === undefined) {
      id = xs.length;
      key.set(k, id);
      xs.push(x);
      ys.push(y);
    }
    return id;
  };
  const free = (x, y) => {
    xs.push(x);
    ys.push(y);
    return xs.length - 1;
  };

  for (const r of roads) {
    const cls = r[0];
    const flags = r[1];
    if (cls === 0) continue; // motorways and trunk roads are not for walking
    if (flags & 8) continue; // private or closed ways
    const xy = decodeXY(r[3]);
    const n = xy.length >> 1;
    let prev = node(xy[0], xy[1]);
    for (let i = 1; i < n; i++) {
      const ax = xy[i * 2 - 2];
      const ay = xy[i * 2 - 1];
      const bx = xy[i * 2];
      const by = xy[i * 2 + 1];
      const len = Math.hypot(bx - ax, by - ay);
      const end = node(bx, by);
      const parts = Math.max(1, Math.ceil(len / STEP));
      let a = prev;
      for (let k = 1; k <= parts; k++) {
        const b = k === parts ? end : free(ax + ((bx - ax) * k) / parts, ay + ((by - ay) * k) / parts);
        eu.push(a);
        ev.push(b);
        ew.push(len / parts);
        a = b;
      }
      prev = end;
    }
  }

  const N = xs.length;
  const X = Float64Array.from(xs);
  const Y = Float64Array.from(ys);
  // compressed adjacency lists
  const deg = new Int32Array(N + 1);
  for (let i = 0; i < eu.length; i++) {
    deg[eu[i] + 1]++;
    deg[ev[i] + 1]++;
  }
  for (let i = 0; i < N; i++) deg[i + 1] += deg[i];
  const start = deg;
  const fill = start.slice(0, N);
  const to = new Int32Array(eu.length * 2);
  const wt = new Float32Array(eu.length * 2);
  for (let i = 0; i < eu.length; i++) {
    let p = fill[eu[i]]++;
    to[p] = ev[i];
    wt[p] = ew[i];
    p = fill[ev[i]]++;
    to[p] = eu[i];
    wt[p] = ew[i];
  }

  // spatial grid
  const grid = new Map();
  for (let i = 0; i < N; i++) {
    const c = Math.floor(X[i] / CELL) * 100000 + Math.floor(Y[i] / CELL);
    const a = grid.get(c);
    if (a) a.push(i);
    else grid.set(c, [i]);
  }

  /** Network points within `radius` metres of (x, y): [[node, distance], …]. */
  function near(x, y, radius) {
    const out = [];
    const c0 = Math.floor((x - radius) / CELL);
    const c1 = Math.floor((x + radius) / CELL);
    const r0 = Math.floor((y - radius) / CELL);
    const r1 = Math.floor((y + radius) / CELL);
    for (let cx = c0; cx <= c1; cx++) {
      for (let cy = r0; cy <= r1; cy++) {
        const a = grid.get(cx * 100000 + cy);
        if (!a) continue;
        for (const i of a) {
          const d = Math.hypot(X[i] - x, Y[i] - y);
          if (d <= radius) out.push([i, d]);
        }
      }
    }
    return out;
  }

  // Float64 on purpose: the heap keeps doubles, and comparing them with rounded 32-bit values would skip nodes
  const distArr = new Float64Array(N).fill(Infinity);

  /**
   * Walking distances from (x, y) to everything within `maxDist` metres along the network.
   * Returns { at(px, py) } where at() gives:
   *   a number  – metres on foot,
   *   Infinity  – the place is on the network but further than maxDist (e.g. across the river),
   *   NaN       – no network nearby, so we cannot tell.
   */
  function walkField(x, y, maxDist) {
    let seeds = near(x, y, 70);
    if (!seeds.length) {
      // destination in a spot with no mapped paths: take the closest network point within 400 m
      const far = near(x, y, 400);
      if (far.length) {
        far.sort((a, b) => a[1] - b[1]);
        seeds = far.slice(0, 3);
      }
    }
    const touched = [];
    // binary heap of [dist, node]
    const hd = [];
    const hn = [];
    const push = (d, n) => {
      let i = hd.length;
      hd.push(d);
      hn.push(n);
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (hd[p] <= d) break;
        hd[i] = hd[p];
        hn[i] = hn[p];
        i = p;
      }
      hd[i] = d;
      hn[i] = n;
    };
    const pop = () => {
      const d = hd[0];
      const n = hn[0];
      const ld = hd.pop();
      const ln = hn.pop();
      const len = hd.length;
      if (len) {
        let i = 0;
        for (;;) {
          let c = i * 2 + 1;
          if (c >= len) break;
          if (c + 1 < len && hd[c + 1] < hd[c]) c++;
          if (hd[c] >= ld) break;
          hd[i] = hd[c];
          hn[i] = hn[c];
          i = c;
        }
        hd[i] = ld;
        hn[i] = ln;
      }
      return [d, n];
    };
    for (const [n, d] of seeds) {
      if (d < distArr[n]) {
        if (distArr[n] === Infinity) touched.push(n);
        distArr[n] = d;
        push(d, n);
      }
    }
    while (hd.length) {
      const [d, n] = pop();
      if (d > distArr[n]) continue;
      if (d > maxDist) break;
      for (let p = start[n]; p < start[n + 1]; p++) {
        const m = to[p];
        const nd = d + wt[p];
        if (nd < distArr[m] && nd <= maxDist + 60) {
          if (distArr[m] === Infinity) touched.push(m);
          distArr[m] = nd;
          push(nd, m);
        }
      }
    }
    const snapshot = new Map();
    for (const n of touched) {
      snapshot.set(n, distArr[n]);
      distArr[n] = Infinity; // leave the shared buffer clean for the next query
    }
    return {
      seeded: seeds.length > 0,
      reached: snapshot.size,
      at(px, py) {
        const cand = near(px, py, 60);
        if (!cand.length) return NaN;
        let best = Infinity;
        for (const [n, off] of cand) {
          const d = snapshot.get(n);
          if (d !== undefined && d + off < best) best = d + off;
        }
        return best;
      },
    };
  }

  return { nodes: N, edges: eu.length, near, walkField };
}
