// Selects the member ways that make up a route's main line from an OSM route
// relation hierarchy. Long-distance trails are often superroutes: a parent
// relation whose members are stage relations, which may nest further.

// Member roles for parts of a route that are off its main line. Other roles are
// kept: mappers mis-tag main-line ways (the Speyside Way has a footpath with
// role `platform`), and the assembler warns about any branch that results.
const OFF_MAIN_ROLES = new Set(['alternative', 'excursion', 'approach', 'connection']);

/**
 * Way IDs on the main line of `rootId`, in member order (depth-first).
 * `relations` holds every relation in the hierarchy (Overpass `out body`
 * elements); `excludeIds` drops child relations mistagged as main members.
 */
export function mainLineWayIds(relations, rootId, excludeIds = [], role = '') {
  const byId = new Map(relations.filter(e => e.type === 'relation').map(r => [r.id, r]));
  const excluded = new Set(excludeIds);
  const visited = new Set();
  const ways = [];
  const seenWays = new Set();
  const walk = id => {
    if (visited.has(id) || excluded.has(id)) return;
    visited.add(id);
    const rel = byId.get(id);
    if (!rel) throw new Error(`relation ${id} is missing from the hierarchy; rerun with --refetch`);
    for (const m of rel.members ?? []) {
      if (m.type === 'relation') {
        if (!OFF_MAIN_ROLES.has(m.role)) walk(m.ref);
      } else if (m.type === 'way' && (role ? m.role === role : !OFF_MAIN_ROLES.has(m.role)) && !seenWays.has(m.ref)) {
        seenWays.add(m.ref);
        ways.push(m.ref);
      }
    }
  };
  walk(rootId);
  return ways;
}

/**
 * The ways connected (by shared nodes) to the one passing nearest `start`.
 * A relation's role-tagged ways are usually several unrelated stretches, such
 * as the Camino Inglés's A Coruña start plus two short local alternatives near
 * Ferrol; a route built from them wants only the stretch at its own start.
 */
export function nearestComponent(ways, start) {
  if (!ways.length) return ways;
  const parent = ways.map((_, i) => i);
  const find = i => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const owner = new Map();
  ways.forEach((w, i) => {
    for (const n of w.nodes) {
      if (owner.has(n)) parent[find(i)] = find(owner.get(n));
      else owner.set(n, i);
    }
  });
  const d2 = p => (p.lat - start.lat) ** 2 + ((p.lon - start.lon) * Math.cos((start.lat * Math.PI) / 180)) ** 2;
  let best = 0;
  let bestD = Infinity;
  ways.forEach((w, i) => {
    for (const p of w.geometry) {
      const d = d2(p);
      if (d < bestD) [best, bestD] = [i, d];
    }
  });
  const root = find(best);
  return ways.filter((_, i) => find(i) === root);
}

/**
 * The line through a relation's ways from `start` to its far end, as
 * [{ lat, lon }]. Ways are unordered and often more than one simple path: spurs
 * and parallel stretches (the Portugués Central has ~70 km of them), and gaps,
 * such as a ferry crossing that lands mid-way along the next piece. So this
 * takes the shortest walk over the ways' nodes from the line end nearest
 * `start` (or, with `midway`, the node nearest it) to the line end farthest
 * from it, hopping from a line end to the nearest node of another piece where
 * they are at most `maxHopKm` apart. `hops` lists each hop in metres.
 */
export function assembleWays(ways, start, { maxHopKm = 2, midway = false } = {}) {
  const pos = new Map();
  const adj = new Map();
  const link = (a, b, w) => {
    if (!adj.has(a)) adj.set(a, []);
    adj.get(a).push({ to: b, w });
  };
  for (const way of ways)
    way.nodes.forEach((n, i) => {
      pos.set(n, way.geometry[i]);
      if (i > 0 && way.nodes[i - 1] !== n) {
        const w = metres(way.geometry[i - 1], way.geometry[i]);
        link(way.nodes[i - 1], n, w);
        link(n, way.nodes[i - 1], w);
      }
    });
  const nodes = [...pos.keys()];
  if (!nodes.length) throw new Error('no ways to assemble');
  // connected pieces, to know which line ends may hop to which nodes
  const piece = new Map();
  for (const n of nodes) {
    if (piece.has(n)) continue;
    const todo = [n];
    piece.set(n, n);
    while (todo.length)
      for (const { to } of adj.get(todo.pop()) ?? [])
        if (!piece.has(to)) {
          piece.set(to, n);
          todo.push(to);
        }
  }
  const ends = nodes.filter(n => new Set((adj.get(n) ?? []).map(e => e.to)).size === 1);
  const hopEdges = new Set();
  for (const t of ends) {
    const nearest = new Map(); // piece -> nearest node in it
    for (const n of nodes) {
      if (piece.get(n) === piece.get(t)) continue;
      const d = metres(pos.get(t), pos.get(n));
      if (d <= maxHopKm * 1000 && d < (nearest.get(piece.get(n))?.d ?? Infinity)) nearest.set(piece.get(n), { n, d });
    }
    // a hop costs more than walking the same distance, so a real way wins when there is one
    for (const { n, d } of nearest.values()) {
      link(t, n, d * 3);
      link(n, t, d * 3);
      hopEdges.add(`${t}>${n}`).add(`${n}>${t}`);
    }
  }
  const byDist = (list, p) => [...list].sort((x, y) => metres(pos.get(x), p) - metres(pos.get(y), p));
  const from = byDist(midway ? nodes : ends.length ? ends : nodes, start)[0];
  const goal = byDist(ends.length ? ends : nodes, start).at(-1);

  // the shortest walk from node a to node b: Dijkstra with a binary heap of [cost, node]
  const shortest = (a, b) => {
    const cost = new Map([[a, 0]]);
    const prev = new Map();
    const heap = [[0, a]];
    const up = i => {
      for (let p = (i - 1) >> 1; i > 0 && heap[p][0] > heap[i][0]; i = p, p = (i - 1) >> 1) [heap[p], heap[i]] = [heap[i], heap[p]];
    };
    const down = i => {
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
        if (m === i) return;
        [heap[m], heap[i]] = [heap[i], heap[m]];
        i = m;
      }
    };
    while (heap.length) {
      const [c, n] = heap[0];
      const last = heap.pop();
      if (heap.length) {
        heap[0] = last;
        down(0);
      }
      if (n === b) break;
      if (c > cost.get(n)) continue;
      for (const { to, w } of adj.get(n) ?? [])
        if (c + w < (cost.get(to) ?? Infinity)) {
          cost.set(to, c + w);
          prev.set(to, n);
          heap.push([c + w, to]);
          up(heap.length - 1);
        }
    }
    if (!cost.has(b)) throw new Error(`no line from the start to the far end with gaps of at most ${maxHopKm} km; check the relation`);
    const path = [b];
    while (path[0] !== a) path.unshift(prev.get(path[0]));
    return path;
  };

  const path = shortest(from, goal);
  const hops = [];
  path.forEach((n, i) => i && hopEdges.has(`${path[i - 1]}>${n}`) && hops.push(Math.round(metres(pos.get(path[i - 1]), pos.get(n)))));
  return { pts: path.map(n => ({ lat: pos.get(n).lat, lon: pos.get(n).lon })), hops };
}

// ---- network: routes, variants, and shared sections as segments ----

// a variant or joining route must meet its route within this distance
const MAX_JOIN_M = 250;

const metres = (a, b) => {
  const R = 6371000, r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};

function nearestVertex(pts, p) {
  let best = { i: 0, dM: Infinity };
  pts.forEach((q, i) => {
    const d = metres(p, q);
    if (d < best.dM) best = { i, dM: d };
  });
  return best;
}

/**
 * Cut assembled polylines into a segment network (see the trail variants design).
 *
 * routes:   [{ id, name, pts, continueOn? }] — pts run from the route's start to
 *           its end; `continueOn` names a route this one joins at its end and
 *           follows to that route's end (e.g. the Primitivo at Melide)
 *           or [{ id, name, startOn, start }] — a later start on another route,
 *           walked from its point nearest `start` to its end (e.g. from Sarria)
 * variants: [{ id, name, route, pts }] — an alternative between two points of
 *           its route's main line, in either direction
 *
 * Every route is cut at the vertices where variants and joining routes meet it,
 * so adjacent segments share their junction vertex. Returns
 * { segments: { id: pts }, routes: [{ id, name, path }], variants: [{ id, name,
 * route, replaces, path }] }, where paths list segment ids in walking order.
 */
export function buildNetwork(routes, variants = []) {
  const later = routes.filter(r => r.startOn);
  const byId = new Map(routes.filter(r => !r.startOn).map(r => [r.id, { ...r, pts: [...r.pts], cuts: new Set() }]));
  const ids = [...routes.map(r => r.id), ...variants.map(v => v.id)];
  const dup = ids.find((id, i) => ids.indexOf(id) !== i);
  if (dup) throw new Error(`route and variant ids must be unique: "${dup}"`);

  const attach = (route, p, what) => {
    const hit = nearestVertex(route.pts, p);
    if (hit.dM > MAX_JOIN_M)
      throw new Error(`${what} is ${Math.round(hit.dM)} m from route "${route.id}" (max ${MAX_JOIN_M} m)`);
    return hit.i;
  };

  const starts = later.map(r => {
    const q = byId.get(r.startOn);
    if (!q) throw new Error(`route "${r.id}" starts on "${r.startOn}", which is not a route with its own line`);
    const k = attach(q, r.start, `the start of route "${r.id}"`);
    q.cuts.add(k);
    return { route: r, on: q.id, at: k };
  });

  const joins = [];
  for (const r of byId.values()) {
    if (!r.continueOn) continue;
    const q = byId.get(r.continueOn);
    if (!q) throw new Error(`route "${r.id}" continues on unknown route "${r.continueOn}"`);
    if (q.continueOn)
      throw new Error(`route "${r.id}" continues on "${q.id}", which itself continues on "${q.continueOn}"; chained joins are not supported`);
    const k = attach(q, r.pts.at(-1), `the end of route "${r.id}"`);
    if (metres(r.pts.at(-1), q.pts[k]) > 0.5) r.pts.push(q.pts[k]);
    q.cuts.add(k);
    joins.push({ route: r.id, onto: q.id, at: k });
  }

  const vinfo = variants.map(v => {
    const route = byId.get(v.route);
    if (!route) throw new Error(`variant "${v.id}" names unknown route "${v.route}"`);
    let pts = [...v.pts];
    let a = attach(route, pts[0], `the start of variant "${v.id}"`);
    let b = attach(route, pts.at(-1), `the end of variant "${v.id}"`);
    if (a > b) {
      pts.reverse();
      [a, b] = [b, a];
    }
    if (a === b) throw new Error(`variant "${v.id}" starts and ends at the same point of "${v.route}"`);
    // make the variant start and end exactly on the route's junction vertices
    if (metres(pts[0], route.pts[a]) > 0.5) pts.unshift(route.pts[a]);
    if (metres(pts.at(-1), route.pts[b]) > 0.5) pts.push(route.pts[b]);
    route.cuts.add(a).add(b);
    return { ...v, pts, from: a, to: b };
  });

  const segments = {};
  const pieces = new Map(); // route id -> [{ id, start, end }]
  for (const r of byId.values()) {
    const cuts = [...r.cuts].filter(i => i > 0 && i < r.pts.length - 1).sort((x, y) => x - y);
    const bounds = [0, ...cuts, r.pts.length - 1];
    const list = bounds.slice(1).map((end, n) => ({
      id: cuts.length ? `${r.id}-${n + 1}` : r.id,
      start: bounds[n],
      end,
    }));
    for (const p of list) {
      if (p.id in segments || variants.some(v => v.id === p.id))
        throw new Error(`segment id "${p.id}" (a piece of route "${r.id}") is already taken; rename the route or variant`);
      segments[p.id] = r.pts.slice(p.start, p.end + 1);
    }
    pieces.set(r.id, list);
  }

  const outRoutes = [...byId.values()].map(r => {
    const path = pieces.get(r.id).map(p => p.id);
    const join = joins.find(j => j.route === r.id);
    if (join) path.push(...pieces.get(join.onto).filter(p => p.start >= join.at).map(p => p.id));
    return { id: r.id, name: r.name, path };
  });
  // a later start walks the rest of its route's path from the cut at its start
  for (const { route, on, at } of starts) {
    const skip = new Set(pieces.get(on).filter(p => p.start < at).map(p => p.id));
    const path = outRoutes.find(r => r.id === on).path.filter(id => !skip.has(id));
    outRoutes.push({ id: route.id, name: route.name, path });
  }
  outRoutes.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id)); // in config order

  const outVariants = vinfo.map(v => {
    segments[v.id] = v.pts;
    const replaces = pieces.get(v.route).filter(p => p.start >= v.from && p.end <= v.to).map(p => p.id);
    return { id: v.id, name: v.name, route: v.route, replaces, path: [v.id] };
  });

  return { segments, routes: outRoutes, variants: outVariants };
}
