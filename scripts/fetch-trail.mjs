// Builds a trek's segment network (default: speyside; see treks/<id>.json).
// Steps: for each route and config-listed variant, select its main-line ways
// from the relation hierarchy and assemble them -> cut routes into segments at
// variant and joining-route junctions (osm-route.mjs buildNetwork) -> densify
// each segment to ~100m -> attach elevation (OpenTopoData) -> smooth -> write
// network.json: { segments: { id: [{lat,lon,ele,cumDistKm}] }, routes, variants }.
// Uses cached files in data/raw/ when present; pass --refetch to update them.
//
//   node scripts/fetch-trail.mjs [trek] [--refetch]

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildNetwork, mainLineWayIds, nearestComponent } from './osm-route.mjs';
import { trekArg } from './treks.config.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const RAW = join(ROOT, 'data', 'raw');
const TREK = trekArg(process.argv);
const OUT = join(ROOT, TREK.networkOut);
const VARIANTS = TREK.variants ?? [];
// every relation the network is built from; each is fetched with its children
const ROOTS = [...new Set([...TREK.routes.map(r => r.relation), ...VARIANTS.map(v => v.relation)])];
const OVERPASS_MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];
const UA = 'InnToInnPlanner/0.1 (personal hiking planner)';
// max distance the assembler may bridge between disconnected way components
const MAX_HOP_KM = 2;

const refetch = process.argv.includes('--refetch');
mkdirSync(RAW, { recursive: true });
mkdirSync(dirname(OUT), { recursive: true });

async function overpass(query) {
  for (const host of OVERPASS_MIRRORS) {
    try {
      const res = await fetch(host, {
        method: 'POST',
        headers: { 'User-Agent': UA, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `data=${encodeURIComponent(query)}`,
      });
      const text = await res.text();
      if (text.startsWith('{')) return JSON.parse(text);
      console.warn(`${host}: non-JSON response, trying next mirror`);
    } catch (e) {
      console.warn(`${host}: ${e.message}, trying next mirror`);
    }
  }
  throw new Error('All Overpass mirrors failed');
}

async function loadRaw() {
  const relPath = join(ROOT, TREK.rawRel);
  const waysPath = join(ROOT, TREK.rawWays);
  if (!refetch && existsSync(relPath) && existsSync(waysPath)) {
    console.log('using cached data/raw files');
    return {
      rel: JSON.parse(readFileSync(relPath, 'utf8')),
      ways: JSON.parse(readFileSync(waysPath, 'utf8')),
    };
  }
  console.log('fetching relation hierarchy + way geometry from Overpass...');
  // the route and every relation nested under it (superroute -> stages -> parts),
  // then the ways of all of them; mainLineWays() picks the main line
  const tree = `relation(id:${ROOTS.join(',')});complete{(._;rel(r););}`;
  const rel = await overpass(`[out:json][timeout:90];${tree}out body;`);
  const ways = await overpass(`[out:json][timeout:180];${tree}way(r);out geom;`);
  writeFileSync(relPath, JSON.stringify(rel));
  writeFileSync(waysPath, JSON.stringify(ways));
  return { rel, ways };
}

// keep only main-line ways (see osm-route.mjs); a way missing from the cached
// ways means the two cache files are out of step or the config changed
// `role` builds the line from ways with that member role instead (see the
// route config), keeping only the stretch nearest the route's start
function mainLineWays(rel, waysData, relId, exclude, role, start) {
  const ids = mainLineWayIds(rel.elements, relId, exclude, role);
  const byId = new Map(waysData.elements.filter(e => e.type === 'way').map(w => [w.id, w]));
  const missing = ids.filter(id => !byId.has(id));
  if (missing.length)
    console.warn(`main-line ways missing from ${TREK.rawWays}: ${missing.join(', ')} — rerun with --refetch`);
  let kept = ids.filter(id => byId.has(id)).map(id => byId.get(id));
  if (role) kept = nearestComponent(kept, start);
  console.log(`relation ${relId}${role ? ` (${role})` : ''}: ${kept.length} of ${byId.size} fetched ways`);
  return { elements: kept };
}

// Walk the endpoint graph of member ways. The ways are unordered in the relation
// and ideally form one simple path, but a route can span several components
// (e.g. a short mapping gap) — on a dead end we hop to the nearest unused
// terminal and keep going toward the goal.
function assemble(waysData, start) {
  const ways = waysData.elements.filter(e => e.type === 'way');
  const wayById = new Map(ways.map(w => [w.id, w]));
  const adj = new Map(); // endpoint nodeRef -> [{wayId, otherEnd}]
  const addAdj = (k, v) => { if (!adj.has(k)) adj.set(k, []); adj.get(k).push(v); };
  for (const w of ways) {
    const s = w.nodes[0], e = w.nodes[w.nodes.length - 1];
    addAdj(s, { wayId: w.id, otherEnd: e });
    addAdj(e, { wayId: w.id, otherEnd: s });
  }
  const terminals = [...adj.entries()].filter(([, v]) => v.length === 1).map(([k]) => k);
  if (terminals.length !== 2) {
    console.warn(`expected 2 terminals, found ${terminals.length} — graph may have branches/gaps`);
  }
  // start at the terminal nearest the trek's configured trailhead; the far
  // trailhead is the terminal farthest from it
  const nodePos = new Map();
  for (const w of ways) {
    nodePos.set(w.nodes[0], w.geometry[0]);
    nodePos.set(w.nodes[w.nodes.length - 1], w.geometry[w.geometry.length - 1]);
  }
  terminals.sort(
    (a, b) => dist(nodePos.get(a), start) - dist(nodePos.get(b), start),
  );
  let at = terminals[0];
  const goal = terminals[terminals.length - 1];
  const used = new Set();
  const chain = [];
  while (at !== goal) {
    const next = (adj.get(at) ?? []).find(x => !used.has(x.wayId));
    if (!next) {
      // dead end — pick up the nearest terminal of an unused component, but only
      // if it is close: a far hop means the relation has an unrelated component,
      // and bridging it would draw a fictitious walking segment
      const cand = terminals.filter(t => adj.get(t)?.some(x => !used.has(x.wayId)));
      if (!cand.length) { console.warn(`dead end before goal at node ${at}`); break; }
      cand.sort(
        (a, b) => dist(nodePos.get(a), nodePos.get(at)) - dist(nodePos.get(b), nodePos.get(at)),
      );
      const jump = dist(nodePos.get(at), nodePos.get(cand[0]));
      if (jump > MAX_HOP_KM)
        throw new Error(`dead end at node ${at}; nearest unused terminal is ${jump.toFixed(1)}km away — refusing to bridge`);
      console.warn(`graph gap: hopping ${(jump * 1000).toFixed(0)}m to next component`);
      at = cand[0];
      continue;
    }
    const w = wayById.get(next.wayId);
    const reversed = w.nodes[0] !== at;
    chain.push({ id: w.id, reversed });
    used.add(w.id);
    at = next.otherEnd;
  }
  const unused = ways.filter(w => !used.has(w.id));
  if (unused.length) console.warn(`unused ways: ${unused.length}`);
  console.log(`assembled ${chain.length}/${ways.length} ways`);

  const pts = [];
  for (const { id, reversed } of chain) {
    const geom = wayById.get(id).geometry;
    const seq = reversed ? [...geom].reverse() : geom;
    for (const p of seq) {
      const last = pts[pts.length - 1];
      if (!last || last.lat !== p.lat || last.lon !== p.lon) pts.push({ lat: p.lat, lon: p.lon });
    }
  }
  return pts;
}

// haversine km
const dist = (a, b) => {
  const R = 6371, r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};

// densify so no segment exceeds maxStepKm
function densify(pts, maxStepKm = 0.1) {
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const d = dist(a, b);
    const n = Math.max(1, Math.ceil(d / maxStepKm));
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      out.push({ lat: a.lat + (b.lat - a.lat) * t, lon: a.lon + (b.lon - a.lon) * t });
    }
  }
  return out;
}

async function attachElevation(pts) {
  const ds = 'eudem25m,mapzen';
  const batch = 100;
  for (let i = 0; i < pts.length; i += batch) {
    const chunk = pts.slice(i, i + batch);
    const locs = chunk.map(p => `${p.lat.toFixed(6)},${p.lon.toFixed(6)}`).join('|');
    const url = `https://api.opentopodata.org/v1/${ds}?locations=${encodeURIComponent(locs)}&interpolation=bilinear`;
    const res = await fetch(url);
    const json = await res.json();
    if (json.status !== 'OK') throw new Error(`OpenTopoData error: ${json.error || res.status}`);
    json.results.forEach((r, k) => { chunk[k].ele = r.elevation; });
    if (i + batch < pts.length) await new Promise(r => setTimeout(r, 1100)); // ~1 req/s courtesy
    process.stdout.write(`\relevation ${Math.min(i + batch, pts.length)}/${pts.length}`);
  }
  console.log();
  const nulls = pts.filter(p => p.ele == null);
  if (nulls.length) {
    console.warn(`${nulls.length} points missing elevation — interpolating`);
    for (let i = 0; i < pts.length; i++) {
      if (pts[i].ele == null) {
        const prev = [...pts.slice(0, i)].reverse().find(p => p.ele != null);
        const next = pts.slice(i + 1).find(p => p.ele != null);
        pts[i].ele = prev?.ele ?? next?.ele ?? 0;
      }
    }
  }
}

function smooth(pts, window = 5) {
  const ele = pts.map(p => p.ele);
  const med = pts.map((_, i) => {
    const s = ele.slice(Math.max(0, i - window), i + window + 1).sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)];
  });
  pts.forEach((p, i) => (p.ele = med[i]));
}

const { rel, ways } = await loadRaw();

function polyline(label, relId, exclude, start, role) {
  const pts = assemble(mainLineWays(rel, ways, relId, exclude, role, start), start);
  const km = pts.slice(1).reduce((s, p, i) => s + dist(pts[i], p), 0);
  const maxJump = Math.max(...pts.slice(1).map((p, i) => dist(pts[i], p)));
  console.log(`${label}: ${pts.length} pts, ${km.toFixed(1)} km, max gap ${(maxJump * 1000).toFixed(0)} m`);
  if (maxJump > 0.5) console.warn(`WARNING: large gap in ${label} — check way ordering`);
  return pts;
}

const routes = TREK.routes.map(r => ({
  id: r.id,
  name: r.name,
  continueOn: r.continueOn,
  pts: polyline(`route ${r.id}`, r.relation, r.excludeRelations, r.start, r.role),
}));
const variants = VARIANTS.map(v => {
  const route = v.route ?? TREK.routes[0].id;
  const start = TREK.routes.find(r => r.id === route)?.start;
  return { id: v.id, name: v.name, route, pts: polyline(`variant ${v.id}`, v.relation, v.excludeRelations, start, v.role) };
});
const net = buildNetwork(routes, variants);

// densify every segment, then fetch elevation for all of them in one pass
const segs = Object.fromEntries(Object.entries(net.segments).map(([id, pts]) => [id, densify(pts, 0.1)]));
await attachElevation(Object.values(segs).flat());

const segments = {};
for (const [id, pts] of Object.entries(segs)) {
  smooth(pts);
  let cum = 0;
  segments[id] = pts.map((p, i) => {
    if (i > 0) cum += dist(pts[i - 1], p);
    return { lat: +p.lat.toFixed(6), lon: +p.lon.toFixed(6), ele: Math.round(p.ele), cumDistKm: +cum.toFixed(3) };
  });
}
for (const r of net.routes) {
  const km = r.path.reduce((s, id) => s + segments[id].at(-1).cumDistKm, 0);
  console.log(`route ${r.id}: ${km.toFixed(1)} km over ${r.path.length} segment(s)`);
}
for (const v of net.variants) {
  const km = segments[v.id].at(-1).cumDistKm;
  const was = v.replaces.reduce((s, id) => s + segments[id].at(-1).cumDistKm, 0);
  console.log(`variant ${v.id}: ${km.toFixed(1)} km instead of ${was.toFixed(1)} km on ${v.replaces.join(', ')}`);
}
writeFileSync(OUT, JSON.stringify({ segments, routes: net.routes, variants: net.variants }));
console.log(`wrote ${OUT}`);
