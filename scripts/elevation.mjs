// Elevation for fetch-trail. OpenTopoData allows ~1,000 calls a day, so
// elevation is looked up at stations every `stepKm` along each segment (not at
// every OSM vertex) and interpolated onto the vertices by distance. Lookups are
// cached in a JSON file keyed by the rounded coordinate that was queried, so a
// rerun on unchanged geometry makes no API calls.

import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';

const DATASETS = 'eudem25m,mapzen';
const BATCH = 100;

/** Great-circle distance in km. */
export const haversineKm = (a, b) => {
  const R = 6371, r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};

const eleKey = p => `${p.lat.toFixed(5)},${p.lon.toFixed(5)}`;
const pause = ms => new Promise(r => setTimeout(r, ms));

// evenly spaced stations along a polyline, at most stepKm apart, including both ends
function stations(pts, stepKm) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + haversineKm(pts[i - 1], pts[i]));
  const total = cum.at(-1);
  const n = Math.max(1, Math.round(total / stepKm));
  const out = [];
  for (let k = 0, j = 0; k <= n; k++) {
    const d = (total * k) / n;
    while (j < pts.length - 2 && cum[j + 1] < d) j++;
    const t = cum[j + 1] > cum[j] ? (d - cum[j]) / (cum[j + 1] - cum[j]) : 0;
    const a = pts[j], b = pts[j + 1] ?? a;
    out.push({ d, lat: a.lat + (b.lat - a.lat) * t, lon: a.lon + (b.lon - a.lon) * t });
  }
  return { cum, out };
}

// replace the cache in one rename, so an interrupted write never leaves broken JSON
function saveCache(path, cache) {
  writeFileSync(`${path}.tmp`, JSON.stringify(cache));
  renameSync(`${path}.tmp`, path);
}

async function lookup(keys, cache, { cachePath, fetch, sleep, log }) {
  const missing = [...new Set(keys)].filter(k => !(k in cache));
  log(`elevation: ${keys.length} stations, ${missing.length} not cached`);
  for (let i = 0; i < missing.length; i += BATCH) {
    const chunk = missing.slice(i, i + BATCH);
    const url = `https://api.opentopodata.org/v1/${DATASETS}?locations=${encodeURIComponent(chunk.join('|'))}&interpolation=bilinear`;
    const res = await fetch(url);
    const json = await res.json();
    if (json.status !== 'OK') throw new Error(`OpenTopoData error: ${json.error || res.status}`);
    json.results.forEach((r, k) => { cache[chunk[k]] = r.elevation; });
    saveCache(cachePath, cache); // keep progress if a later batch fails
    if (i + BATCH < missing.length) await sleep(1100); // ~1 req/s courtesy
  }
}

/**
 * Sets `ele` (metres) on every point of every segment in place. Stations the
 * dataset has no value for take their nearest neighbour's value.
 */
export async function attachElevation(segs, { cachePath, stepKm = 0.1, fetch = globalThis.fetch, sleep = pause, log = console.log }) {
  const cache = existsSync(cachePath) ? JSON.parse(readFileSync(cachePath, 'utf8')) : {};
  const plans = segs.map(pts => stations(pts, stepKm));
  await lookup(plans.flatMap(p => p.out.map(eleKey)), cache, { cachePath, fetch, sleep, log });
  segs.forEach((pts, s) => {
    const { cum, out } = plans[s];
    const ele = out.map(st => cache[eleKey(st)]);
    const nulls = ele.filter(e => e == null).length;
    if (nulls) log(`${nulls} stations missing elevation — interpolating`);
    for (let i = 0; i < ele.length; i++) {
      if (ele[i] == null) {
        const prev = ele.slice(0, i).findLast(e => e != null);
        const next = ele.slice(i + 1).find(e => e != null);
        ele[i] = prev ?? next ?? 0;
      }
    }
    for (let i = 0, j = 0; i < pts.length; i++) {
      while (j < out.length - 2 && out[j + 1].d < cum[i]) j++;
      const a = out[j], b = out[j + 1] ?? a;
      const t = b.d > a.d ? Math.min(1, Math.max(0, (cum[i] - a.d) / (b.d - a.d))) : 0;
      pts[i].ele = ele[j] + ((ele[j + 1] ?? ele[j]) - ele[j]) * t;
    }
  });
}
