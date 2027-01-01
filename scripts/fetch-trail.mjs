// Builds a trek's segment network (default: speyside; see treks/<id>.json).
// Steps: for each route and config-listed variant, select its main-line ways
// from the relation hierarchy and assemble them -> cut routes into segments at
// variant and joining-route junctions (osm-route.mjs buildNetwork) -> densify
// each segment to ~100m -> attach elevation (OpenTopoData, sampled every 100m and
// cached in data/raw/elevation-cache.json) -> smooth -> write
// network.json: { segments: { id: [{lat,lon,ele,cumDistKm}] }, routes, variants }.
// Uses cached files in data/raw/ when present; pass --refetch to update them.
//
//   node scripts/fetch-trail.mjs [trek] [--refetch]

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assembleWays, buildNetwork, mainLineWayIds, nearestComponent } from './osm-route.mjs';
import { attachElevation, haversineKm } from './elevation.mjs';
import { trekArg } from './treks.config.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const RAW = join(ROOT, 'data', 'raw');
const TREK = trekArg(process.argv);
const OUT = join(ROOT, TREK.networkOut);
const VARIANTS = TREK.variants ?? [];
// every relation the network is built from; each is fetched with its children
const ROOTS = [...new Set([...TREK.routes.filter(r => r.relation).map(r => r.relation), ...VARIANTS.map(v => v.relation)])];
// ways a variant needs that OSM maps only in some other relation
const EXTRA_WAYS = VARIANTS.flatMap(v => v.ways ?? []);
const OVERPASS_MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];
const UA = 'InnToInnPlanner/0.1 (personal hiking planner)';
// max distance the assembler may bridge between disconnected way components,
// such as a ferry crossing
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
  const extra = EXTRA_WAYS.length ? `way(id:${EXTRA_WAYS.join(',')});` : '';
  const ways = await overpass(`[out:json][timeout:180];(${tree}way(r);${extra});out geom;`);
  writeFileSync(relPath, JSON.stringify(rel));
  writeFileSync(waysPath, JSON.stringify(ways));
  return { rel, ways };
}

// keep only main-line ways (see osm-route.mjs); a way missing from the cached
// ways means the two cache files are out of step or the config changed
// `role` builds the line from ways with that member role instead (see the
// route config), keeping only the stretch nearest the route's start; `near`
// keeps only the stretch nearest that point (a variant among many alternatives);
// `ways` adds ways the relation lacks and `excludeWays` drops ways it has, such as
// a roadside alternative the shortest walk would otherwise take
function mainLineWays(rel, waysData, relId, exclude, role, start, near, extraWays = [], excludeWays = []) {
  const ids = [...mainLineWayIds(rel.elements, relId, exclude, role), ...extraWays];
  const byId = new Map(waysData.elements.filter(e => e.type === 'way').map(w => [w.id, w]));
  const missing = ids.filter(id => !byId.has(id));
  if (missing.length)
    console.warn(`main-line ways missing from ${TREK.rawWays}: ${missing.join(', ')} — rerun with --refetch`);
  let kept = ids.filter(id => byId.has(id)).map(id => byId.get(id));
  if (role || near) kept = nearestComponent(kept, near ?? start);
  // after the stretch is chosen, so a dropped way's junction still links it
  kept = kept.filter(w => !excludeWays.includes(w.id));
  console.log(`relation ${relId}${role ? ` (${role})` : ''}: ${kept.length} of ${byId.size} fetched ways`);
  return { elements: kept };
}

const dist = haversineKm;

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

function smooth(pts, window = 5) {
  const ele = pts.map(p => p.ele);
  const med = pts.map((_, i) => {
    const s = ele.slice(Math.max(0, i - window), i + window + 1).sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)];
  });
  pts.forEach((p, i) => (p.ele = med[i]));
}

const { rel, ways } = await loadRaw();

// `trimStart`: the relation runs on before the route's start (the Portugués
// Central relation begins south of Porto), so the line begins at its point nearest it
function polyline(label, relId, exclude, start, role, trimStart, near, extraWays, excludeWays) {
  const lineWays = mainLineWays(rel, ways, relId, exclude, role, start, near, extraWays, excludeWays);
  const { pts, hops } = assembleWays(lineWays.elements, start, {
    maxHopKm: MAX_HOP_KM,
    midway: trimStart,
  });
  for (const m of hops) console.warn(`${label}: bridged a ${m} m gap between pieces of the relation`);
  const km = pts.slice(1).reduce((s, p, i) => s + dist(pts[i], p), 0);
  const maxJump = Math.max(...pts.slice(1).map((p, i) => dist(pts[i], p)));
  console.log(`${label}: ${pts.length} pts, ${km.toFixed(1)} km, max gap ${(maxJump * 1000).toFixed(0)} m`);
  if (maxJump > 0.5) console.warn(`WARNING: large gap in ${label} — check way ordering`);
  return pts;
}

// a route with `startOn` is a later start on another route's line (osm-route.mjs buildNetwork)
const routes = TREK.routes.map(r =>
  r.startOn
    ? { id: r.id, name: r.name, startOn: r.startOn, start: r.start }
    : {
        id: r.id,
        name: r.name,
        continueOn: r.continueOn,
        pts: polyline(`route ${r.id}`, r.relation, r.excludeRelations, r.start, r.role, r.trimStart),
      },
);
const variants = VARIANTS.map(v => {
  const route = v.route ?? TREK.routes[0].id;
  const start = TREK.routes.find(r => r.id === route)?.start;
  return {
    id: v.id,
    name: v.name,
    route,
    pts: polyline(`variant ${v.id}`, v.relation, v.excludeRelations, start, v.role, false, v.near, v.ways, v.excludeWays),
  };
});
const net = buildNetwork(routes, variants);

// densify every segment, then attach elevation to all of them in one pass
const segs = Object.fromEntries(Object.entries(net.segments).map(([id, pts]) => [id, densify(pts, 0.1)]));
await attachElevation(Object.values(segs), { cachePath: join(RAW, 'elevation-cache.json') });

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
