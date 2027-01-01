// Finds the Google place ID of each named lodging, food and distillery POI, so the
// app can show Google's Places UI Kit card for it. Google's terms let us store
// place IDs and nothing else, so this saves only the IDs: POI id -> place ID, or
// null when no Google place matched (not searched again). fetch-pois copies them
// onto the POIs as googlePlaceId.
//
//   GOOGLE_PLACES_API_KEY=... node scripts/google-place-ids.mjs [trek] [--refetch] [--limit=N]
//
// The key is the pipeline key (Places API (New), no website restriction), not the
// site's browser key. Each POI costs one Text Search Pro request (5,000 free a
// month); a daily SearchText quota cap stops a big trail partway, and the next
// run picks up where it stopped. Then run fetch-pois to write the IDs into the POIs.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { trekArg } from './treks.config.mjs';

const ROOT = join(import.meta.dirname, '..');
const TREK = trekArg(process.argv);
const KEY = process.env.GOOGLE_PLACES_API_KEY;
if (!KEY) {
  console.error('set GOOGLE_PLACES_API_KEY');
  process.exit(1);
}
const OUT = join(ROOT, TREK.googleIds);
const refetch = process.argv.includes('--refetch');
const ids = !refetch && existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')) : {};

const KINDS = new Set(['accommodation', 'food', 'distillery']);
// the Google types a POI's match must have one of: lodging only for lodging
// (not the restaurant of the same name), a place to eat or drink for food
const TYPES = {
  accommodation: ['lodging'],
  food: ['food', 'restaurant', 'cafe', 'bar', 'pub', 'bakery', 'meal_takeaway', 'coffee_shop'],
};
const BOX_M = 200; // search this far around the POI
const MATCH_M = 150; // and accept a same-named place this close

// words that say what a place is rather than which one it is
const GENERIC = new Set(
  'the and of b bed breakfast guest house inn hotel hostel bunkhouse lodge cafe coffee restaurant bar pub tea room rooms shop distillery albergue hostal pension casa de do da del la el o a os as y e'.split(' '),
);
const words = s => (s ?? '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').split(/[^a-z0-9]+/).filter(w => w && !GENERIC.has(w));
const shared = (x, y) => {
  const yw = words(y);
  return words(x).filter(w => yw.includes(w)).length;
};
const metres = (a, b) => {
  const k = Math.PI / 180;
  const x = (b.lon - a.lon) * k * Math.cos(((a.lat + b.lat) / 2) * k);
  return Math.hypot(x, (b.lat - a.lat) * k) * 6371000;
};

async function search(p, tries = 5) {
  const dLat = BOX_M / 111320, dLon = dLat / Math.cos((p.lat * Math.PI) / 180);
  const res = await fetch('https://places.googleapis.com/v1/places:searchText', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': KEY,
      'X-Goog-FieldMask': 'places.id,places.displayName,places.location,places.types',
    },
    body: JSON.stringify({
      textQuery: p.name,
      pageSize: 5,
      locationRestriction: {
        rectangle: { low: { latitude: p.lat - dLat, longitude: p.lon - dLon }, high: { latitude: p.lat + dLat, longitude: p.lon + dLon } },
      },
    }),
  });
  // the per-minute quota: wait for the next minute and try again
  if (res.status === 429 && tries > 1) {
    await new Promise(r => setTimeout(r, 60_000));
    return search(p, tries - 1);
  }
  if (!res.ok) throw new Error(`${p.id} ${p.name}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  const { places = [] } = await res.json();
  const best = places
    .map(g => ({
      id: g.id,
      types: g.types ?? [],
      n: shared(p.name, g.displayName?.text),
      m: metres(p, { lat: g.location.latitude, lon: g.location.longitude }),
    }))
    .filter(g => g.n > 0 && g.m <= MATCH_M && (!TYPES[p.kind] || TYPES[p.kind].some(t => g.types.includes(t))))
    .sort((a, b) => b.n - a.n || a.m - b.m)[0];
  return best?.id ?? null;
}

// --limit=N stops after N lookups, to spread a big trail over several days' quota
const LIMIT = +(process.argv.find(a => a.startsWith('--limit='))?.slice(8) ?? Infinity);
const pois = JSON.parse(readFileSync(join(ROOT, TREK.poisOut), 'utf8'));
const pending = pois.filter(p => p.name && KINDS.has(p.kind) && !(p.id in ids));
const todo = pending.slice(0, LIMIT);
console.log(`${TREK.id}: ${pending.length} POIs to look up; ${todo.length} in this run`);
let done = 0;
const worker = async () => {
  for (let p; (p = todo.shift()); ) {
    ids[p.id] = await search(p);
    if (++done % 50 === 0) writeFileSync(OUT, JSON.stringify(ids, null, 1) + '\n'); // keep progress if a run dies
  }
};
try {
  await Promise.all(Array.from({ length: 5 }, worker));
} finally {
  const sorted = Object.fromEntries(Object.entries(ids).sort(([a], [b]) => a.localeCompare(b)));
  writeFileSync(OUT, JSON.stringify(sorted, null, 1) + '\n');
  const matched = Object.values(sorted).filter(Boolean).length;
  console.log(`${done} looked up; ${matched} of ${Object.keys(sorted).length} POIs have a place ID. Run fetch-pois ${TREK.id} next.`);
}
