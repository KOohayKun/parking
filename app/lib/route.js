// Routes over the bundled street network: by car (one-way streets, closed roads and bollards respected) and on foot.
// There are no turn restrictions and no traffic in the data, so this answers "how do I get there",
// it does not replace live navigation.

import { decodeXY, toXY, toLatLon } from './geo.js';

const KMH = [70, 38, 34, 30, 22, 9]; // typical city speed by road class, traffic lights included
const CELL = 90; // metres, grid for "which street is near this point"
const WALK_M_PER_S = 80 / 60;

export function buildRouter(roads, barriers) {
  const key = new Map();
  const X = [];
  const Y = [];
  const nodeKey = (x, y) => Math.round(x * 2) * 400000 + Math.round(y * 2); // 0.5 m grid: shared OSM nodes meet exactly
  const node = (x, y) => {
    const k = nodeKey(x, y);
    let id = key.get(k);
    if (id === undefined) {
      id = X.length;
      key.set(k, id);
      X.push(x);
      Y.push(y);
    }
    return id;
  };

  // edges: ends a-b, length, road index, mode bits (1 = cars a→b, 2 = cars b→a, 4 = on foot, 8 = no stopping)
  const ea = [];
  const eb = [];
  const el = [];
  const er = [];
  const em = [];
  roads.forEach((r, ri) => {
    const cls = r[0];
    const f = r[1];
    const walk = cls !== 0 && !(f & 8);
    const drive = cls <= 5 && !(f & 40); // 8 private, 32 closed to cars
    if (!walk && !drive) return;
    let mode = walk ? 4 : 0;
    if (cls === 0 || f & 6) mode |= 8; // bridge, tunnel or motorway: a trip cannot start or end on it
    if (drive) {
      const one = f & 1;
      const rev = f & 16;
      if (!one || !rev) mode |= 1;
      if (!one || rev) mode |= 2;
    }
    const xy = decodeXY(r[3]);
    let prev = node(xy[0], xy[1]);
    for (let i = 2; i < xy.length; i += 2) {
      const cur = node(xy[i], xy[i + 1]);
      if (cur !== prev) {
        ea.push(prev);
        eb.push(cur);
        el.push(Math.hypot(X[cur] - X[prev], Y[cur] - Y[prev]));
        er.push(ri);
        em.push(mode);
      }
      prev = cur;
    }
  });

  const N = X.length;
  const E = ea.length;
  const start = new Int32Array(N + 1);
  for (let e = 0; e < E; e++) {
    start[ea[e] + 1]++;
    start[eb[e] + 1]++;
  }
  for (let i = 0; i < N; i++) start[i + 1] += start[i];
  const fill = start.slice(0, N);
  const adj = new Int32Array(E * 2);
  for (let e = 0; e < E; e++) {
    adj[fill[ea[e]]++] = e;
    adj[fill[eb[e]]++] = e;
  }

  // bollards, blocks and closed gates in the middle of a street: cars cannot pass that point
  let blockedCount = 0;
  for (let i = 0; i + 1 < (barriers ? barriers.length : 0); i += 2) {
    const [x, y] = toXY(barriers[i] / 1e5, barriers[i + 1] / 1e5);
    const id = key.get(nodeKey(x, y));
    if (id === undefined || start[id + 1] - start[id] > 2) continue; // at a junction the tag is too ambiguous to act on
    blockedCount++;
    for (let p = start[id]; p < start[id + 1]; p++) em[adj[p]] &= 4;
  }

  // Fragments that do not connect to the rest (cut off by private roads or by the edge of the data)
  // would only produce "no route": drop them so points snap to the main network instead.
  const keepMain = (bits) => {
    const parent = new Int32Array(N);
    for (let i = 0; i < N; i++) parent[i] = i;
    const find = (a) => {
      while (parent[a] !== a) {
        parent[a] = parent[parent[a]];
        a = parent[a];
      }
      return a;
    };
    for (let e = 0; e < E; e++) {
      if (!(em[e] & bits)) continue;
      const a = find(ea[e]);
      const b = find(eb[e]);
      if (a !== b) parent[a] = b;
    }
    const size = new Map();
    for (let e = 0; e < E; e++) {
      if (!(em[e] & bits)) continue;
      const r = find(ea[e]);
      size.set(r, (size.get(r) || 0) + 1);
    }
    let main = -1;
    let max = 0;
    for (const [r, c] of size) {
      if (c > max) {
        max = c;
        main = r;
      }
    }
    for (let e = 0; e < E; e++) if (em[e] & bits && find(ea[e]) !== main) em[e] &= ~bits;
  };
  keepMain(3);
  keepMain(4);

  // Cars also need every street to be both reachable and leavable: one-way dead ends are dropped the same way.
  const reach = (hub, forward) => {
    const seen = new Uint8Array(N);
    const stack = [hub];
    seen[hub] = 1;
    while (stack.length) {
      const n = stack.pop();
      for (let p = start[n]; p < start[n + 1]; p++) {
        const e = adj[p];
        const out = ea[e] === n;
        if (!(em[e] & (forward === out ? 1 : 2))) continue;
        const m = out ? eb[e] : ea[e];
        if (!seen[m]) {
          seen[m] = 1;
          stack.push(m);
        }
      }
    }
    return seen;
  };
  const hubs = [];
  for (let e = 0; e < E; e++) if ((em[e] & 3) === 3 && roads[er[e]][0] >= 1 && roads[er[e]][0] <= 3) hubs.push(ea[e]);
  let core = null;
  let coreSize = 0;
  for (const hub of hubs.length ? [hubs[0], hubs[hubs.length >> 1], hubs[hubs.length - 1]] : []) {
    const a = reach(hub, true);
    const b = reach(hub, false);
    let n = 0;
    for (let i = 0; i < N; i++) {
      a[i] &= b[i];
      n += a[i];
    }
    if (n > coreSize) {
      coreSize = n;
      core = a;
    }
  }
  if (core) for (let e = 0; e < E; e++) if (em[e] & 3 && !(core[ea[e]] && core[eb[e]])) em[e] &= ~3;

  const grid = new Map();
  for (let e = 0; e < E; e++) {
    const a = ea[e];
    const b = eb[e];
    const c0 = Math.floor(Math.min(X[a], X[b]) / CELL);
    const c1 = Math.floor(Math.max(X[a], X[b]) / CELL);
    const r0 = Math.floor(Math.min(Y[a], Y[b]) / CELL);
    const r1 = Math.floor(Math.max(Y[a], Y[b]) / CELL);
    for (let cx = c0; cx <= c1; cx++) {
      for (let cy = r0; cy <= r1; cy++) {
        const k = cx * 100000 + cy;
        const list = grid.get(k);
        if (list) list.push(e);
        else grid.set(k, [e]);
      }
    }
  }

  /** The closest point on a street usable in the given mode. */
  function snap(x, y, bits) {
    for (const radius of [70, 220, 600, 2500]) {
      let best = null;
      const c0 = Math.floor((x - radius) / CELL);
      const c1 = Math.floor((x + radius) / CELL);
      const r0 = Math.floor((y - radius) / CELL);
      const r1 = Math.floor((y + radius) / CELL);
      for (let cx = c0; cx <= c1; cx++) {
        for (let cy = r0; cy <= r1; cy++) {
          const list = grid.get(cx * 100000 + cy);
          if (!list) continue;
          for (const e of list) {
            if (!(em[e] & bits) || em[e] & 8) continue;
            const ax = X[ea[e]];
            const ay = Y[ea[e]];
            const dx = X[eb[e]] - ax;
            const dy = Y[eb[e]] - ay;
            const l2 = dx * dx + dy * dy;
            let t = l2 ? ((x - ax) * dx + (y - ay) * dy) / l2 : 0;
            t = t < 0 ? 0 : t > 1 ? 1 : t;
            const px = ax + dx * t;
            const py = ay + dy * t;
            const d = Math.hypot(px - x, py - y);
            if (d <= radius && (!best || d < best.d)) best = { e, t, x: px, y: py, d };
          }
        }
      }
      if (best) return best;
    }
    return null;
  }

  /** Every street within `radius` of a point, each with the closest point on it. */
  function around(x, y, bits, radius) {
    const out = [];
    const seen = new Set();
    const c0 = Math.floor((x - radius) / CELL);
    const c1 = Math.floor((x + radius) / CELL);
    const r0 = Math.floor((y - radius) / CELL);
    const r1 = Math.floor((y + radius) / CELL);
    for (let cx = c0; cx <= c1; cx++) {
      for (let cy = r0; cy <= r1; cy++) {
        const list = grid.get(cx * 100000 + cy);
        if (!list) continue;
        for (const e of list) {
          if (!(em[e] & bits) || em[e] & 8 || seen.has(e)) continue;
          seen.add(e);
          const ax = X[ea[e]];
          const ay = Y[ea[e]];
          const dx = X[eb[e]] - ax;
          const dy = Y[eb[e]] - ay;
          const l2 = dx * dx + dy * dy;
          let t = l2 ? ((x - ax) * dx + (y - ay) * dy) / l2 : 0;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          const px = ax + dx * t;
          const py = ay + dy * t;
          const d = Math.hypot(px - x, py - y);
          if (d <= radius) out.push({ e, t, x: px, y: py, d });
        }
      }
    }
    return out;
  }

  /** Binary heap of (distance, node). */
  function heap() {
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
    return { push, pop, size: () => hd.length };
  }

  // Float64 on purpose: the heap keeps doubles, comparing them with rounded 32-bit values would skip nodes
  const dist = new Float64Array(N).fill(Infinity);
  const prevN = new Int32Array(N);
  const prevE = new Int32Array(N);

  function run(from, to, driving) {
    const bits = driving ? 3 : 4;
    const s = snap(from.x, from.y, bits);
    const g = snap(to.x, to.y, bits);
    if (!s || !g) return null;
    const cost = (e, len) => (driving ? len / (KMH[roads[er[e]][0]] / 3.6) : len);
    const can = (e, forward) => !driving || (em[e] & (forward ? 1 : 2)) !== 0;

    const touched = [];
    const { push, pop, size } = heap();
    const relax = (n, d, from, edge) => {
      if (d >= dist[n]) return;
      if (dist[n] === Infinity) touched.push(n);
      dist[n] = d;
      prevN[n] = from;
      prevE[n] = edge;
      push(d, n);
    };

    const sl = el[s.e];
    if (can(s.e, true)) relax(eb[s.e], cost(s.e, sl * (1 - s.t)), -1, s.e);
    if (can(s.e, false)) relax(ea[s.e], cost(s.e, sl * s.t), -1, s.e);
    const gl = el[g.e];
    const viaA = can(g.e, true) ? cost(g.e, gl * g.t) : Infinity; // arrive at end a, drive on to the point
    const viaB = can(g.e, false) ? cost(g.e, gl * (1 - g.t)) : Infinity;
    let direct = Infinity; // both points on the same stretch of street
    if (s.e === g.e && can(s.e, g.t >= s.t)) direct = cost(s.e, sl * Math.abs(g.t - s.t));

    let best = Infinity;
    let bestNode = -1;
    while (size()) {
      const [d, n] = pop();
      if (d > dist[n]) continue;
      if (d >= best || d >= direct) break;
      if (n === ea[g.e] && d + viaA < best) {
        best = d + viaA;
        bestNode = n;
      }
      if (n === eb[g.e] && d + viaB < best) {
        best = d + viaB;
        bestNode = n;
      }
      for (let p = start[n]; p < start[n + 1]; p++) {
        const e = adj[p];
        const forward = ea[e] === n;
        if (driving ? !(em[e] & (forward ? 1 : 2)) : !(em[e] & 4)) continue;
        relax(forward ? eb[e] : ea[e], d + cost(e, el[e]), n, e);
      }
    }

    let result = null;
    if (direct <= best && direct < Infinity) {
      const len = sl * Math.abs(g.t - s.t);
      result = { total: direct, segs: [{ ri: er[s.e], len, dx: g.x - s.x, dy: g.y - s.y }], pts: [[s.x, s.y], [g.x, g.y]] };
    } else if (bestNode >= 0) {
      const nodes = [];
      for (let n = bestNode; n !== -1; n = prevN[n]) nodes.push(n);
      nodes.reverse();
      const pts = [[s.x, s.y]];
      const segs = [];
      let px = s.x;
      let py = s.y;
      for (const n of nodes) {
        const len = Math.hypot(X[n] - px, Y[n] - py);
        if (len > 0.01) segs.push({ ri: er[prevE[n]], len, dx: X[n] - px, dy: Y[n] - py });
        px = X[n];
        py = Y[n];
        pts.push([px, py]);
      }
      const last = Math.hypot(g.x - px, g.y - py);
      if (last > 0.01) segs.push({ ri: er[g.e], len: last, dx: g.x - px, dy: g.y - py });
      pts.push([g.x, g.y]);
      result = { total: best, segs, pts };
    }
    for (const n of touched) dist[n] = Infinity; // leave the shared buffer clean for the next query
    if (!result) return null;

    let meters = 0;
    for (const sg of result.segs) meters += sg.len;
    const pts = result.pts;
    if (s.d > 3) pts.unshift([from.x, from.y]); // the short hop between the chosen point and the street
    if (g.d > 3) pts.push([to.x, to.y]);
    return {
      meters: meters + s.d + g.d,
      seconds: driving ? result.total + (s.d + g.d) / 2 : (meters + s.d + g.d) / WALK_M_PER_S,
      coords: pts.map(([x, y]) => {
        const [la, lo] = toLatLon(x, y);
        return [lo, la];
      }),
      steps: driving ? steps(result.segs, s.d > 3 ? s.d : 0) : [],
    };
  }

  const seedOf = new Int32Array(N);
  const HOP = 70; // metres one may walk off the mapped paths at each end

  function walkRoute(from, to) {
    let S = around(from.x, from.y, 4, HOP);
    let G = around(to.x, to.y, 4, HOP);
    if (!S.length) {
      const s = snap(from.x, from.y, 4);
      if (s) S = [s];
    }
    if (!G.length) {
      const g = snap(to.x, to.y, 4);
      if (g) G = [g];
    }
    const straight = Math.hypot(from.x - to.x, from.y - to.y);
    let best = straight <= HOP * 1.4 || !S.length || !G.length ? straight * (straight <= HOP * 1.4 ? 1 : 1.35) : Infinity;
    let pts = [[from.x, from.y], [to.x, to.y]];
    if (S.length && G.length) {
      // both ends beside the same stretch of path
      for (const a of S) {
        for (const b of G) {
          if (a.e !== b.e) continue;
          const c = a.d + el[a.e] * Math.abs(a.t - b.t) + b.d;
          if (c < best) {
            best = c;
            pts = [[from.x, from.y], [a.x, a.y], [b.x, b.y], [to.x, to.y]];
          }
        }
      }
      const goals = new Map(); // node -> [[candidate, extra metres], …]
      G.forEach((g, i) => {
        for (const [n, extra] of [[ea[g.e], el[g.e] * g.t + g.d], [eb[g.e], el[g.e] * (1 - g.t) + g.d]]) {
          const list = goals.get(n);
          if (list) list.push([i, extra]);
          else goals.set(n, [[i, extra]]);
        }
      });
      const touched = [];
      const { push, pop, size } = heap();
      const relax = (n, d, prev, seed) => {
        if (d >= dist[n]) return;
        if (dist[n] === Infinity) touched.push(n);
        dist[n] = d;
        prevN[n] = prev;
        seedOf[n] = seed;
        push(d, n);
      };
      S.forEach((a, i) => {
        relax(ea[a.e], a.d + el[a.e] * a.t, -1, i);
        relax(eb[a.e], a.d + el[a.e] * (1 - a.t), -1, i);
      });
      let bestNode = -1;
      let bestGoal = -1;
      let net = Infinity;
      while (size()) {
        const [d, n] = pop();
        if (d > dist[n]) continue;
        if (d >= Math.min(best, net)) break;
        const list = goals.get(n);
        if (list) {
          for (const [i, extra] of list) {
            if (d + extra < net) {
              net = d + extra;
              bestNode = n;
              bestGoal = i;
            }
          }
        }
        for (let p = start[n]; p < start[n + 1]; p++) {
          const e = adj[p];
          if (em[e] & 4) relax(ea[e] === n ? eb[e] : ea[e], d + el[e], n, -1);
        }
      }
      if (net < best) {
        best = net;
        const nodes = [];
        for (let n = bestNode; n !== -1; n = prevN[n]) nodes.push(n);
        nodes.reverse();
        const a = S[seedOf[nodes[0]]];
        const b = G[bestGoal];
        pts = [[from.x, from.y], [a.x, a.y], ...nodes.map((n) => [X[n], Y[n]]), [b.x, b.y], [to.x, to.y]];
      }
      for (const n of touched) dist[n] = Infinity;
    }
    if (!Number.isFinite(best)) return null;
    return {
      meters: best,
      seconds: best / WALK_M_PER_S,
      coords: pts.map(([x, y]) => {
        const [la, lo] = toLatLon(x, y);
        return [lo, la];
      }),
      steps: [],
    };
  }

  /** Street-by-street directions: [{ name, cls, meters, turn, at }] with turn = start | s | l | r | u. */
  function steps(segs, lead) {
    const groups = [];
    for (const sg of segs) {
      const name = roads[sg.ri][2] || '';
      const g = groups[groups.length - 1];
      if (g && g.name === name) {
        g.meters += sg.len;
        g.out = sg;
      } else groups.push({ name, cls: roads[sg.ri][0], meters: sg.len, in: sg, out: sg });
    }
    const out = [];
    let carry = 0;
    groups.forEach((g, i) => {
      const prev = out[out.length - 1];
      const short = g.meters < 30 || (!g.name && g.meters < 45);
      if (short && i < groups.length - 1) {
        carry += g.meters; // a short link between two streets is part of the turn, not a step of its own
        return;
      }
      let turn = 'start';
      if (prev) {
        const a = prev.out;
        const b = g.in;
        const ang = (Math.atan2(a.dx * b.dy - a.dy * b.dx, a.dx * b.dx + a.dy * b.dy) * 180) / Math.PI;
        turn = Math.abs(ang) > 150 ? 'u' : ang > 28 ? 'l' : ang < -28 ? 'r' : 's';
        if ((prev.name === g.name && turn !== 'u') || (short && !g.name)) {
          prev.meters += g.meters + carry;
          prev.out = g.out;
          carry = 0;
          return;
        }
      }
      out.push({ name: g.name, cls: g.cls, meters: g.meters + carry, turn, in: g.in, out: g.out });
      carry = 0;
    });
    let at = lead; // metres from the start of the drawn line to the start of each step
    return out.map((s) => {
      const step = { name: s.name, cls: s.cls, meters: s.meters, turn: s.turn, at };
      at += s.meters;
      return step;
    });
  }

  return {
    nodes: N,
    edges: E,
    blocked: blockedCount,
    /** Driving route between two points given in local metres, or null when the streets do not connect them. */
    drive: (from, to) => run(from, to, true),
    /** Walking route between two points given in local metres. */
    walk: walkRoute,
  };
}
