// Builds a trek's pois.json: accommodation, food, and towns near the trail.
// Fetches an Overpass query of a corridor around the trail (cached in data/raw/), then keeps
// only POIs within their kind's distance (poi-rules.mjs) of any segment of the trek's network, recording
// each POI's nearest point as a segment id plus a fractional index on it.
//
//   node scripts/fetch-pois.mjs [trek] [--refetch]

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { applyEdits, diffPois, manualId, normalizeOverrides, reviewMarkdown, staleOverrides } from './poi-review.mjs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { trekArg } from './treks.config.mjs';
import { FOOD, poiRules } from './poi-rules.mjs';
import { fetchWikiJson } from './wiki-fetch.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TREK = trekArg(process.argv);
const RAW = join(ROOT, TREK.rawPois);
const NETWORK = JSON.parse(readFileSync(join(ROOT, TREK.networkOut), 'utf8'));
const SEGMENTS = NETWORK.segments;
// segment order for sorting: routes' paths first, then variants
const SEG_ORDER = [...new Set([...NETWORK.routes, ...NETWORK.variants].flatMap(r => r.path))];
const OUT = join(ROOT, TREK.poisOut);
const { lodging: LODGING, kinds: KINDS, places: PLACES, nameOf, classify, maxDistM } = poiRules(TREK);
const UA = 'InnToInnPlanner/0.1 (personal hiking planner)';
const OVERPASS_MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];

const refetch = process.argv.includes('--refetch');
mkdirSync(join(ROOT, 'data', 'raw'), { recursive: true });

// the query covers a corridor either side of the trail: a bounding box of a long
// trail such as the Camino Francés would take in most of northern Spain. Each
// segment is a line of points about 1 km apart (Overpass `around` a line), which
// strays at most 500 m from the trail, so the corridor adds 1 km to the farthest
// any kind of POI may be, such as 5 km for Speyside's distilleries
const CORRIDOR_M = Math.max(...[...KINDS].map(maxDistM)) + 1000;
const corridors = Object.values(SEGMENTS).map(pts => {
  const line = pts.filter((p, i) => i === 0 || i === pts.length - 1 || Math.floor(p.cumDistKm) > Math.floor(pts[i - 1].cumDistKm));
  return `(around:${CORRIDOR_M},${line.map(p => `${p.lat},${p.lon}`).join(',')})`;
});
// The query uses the same tag lists as poiRules' classifier, and its regexes
// are anchored: unanchored, `pub` matched `public_bookcase`.
const anyOf = values => `^(${values.join('|')})$`;
const FILTERS = [
  `["tourism"~"${anyOf(LODGING)}"]`,
  `["amenity"~"${anyOf(FOOD)}"]`,
  ...(KINDS.has('distillery') ? ['["craft"="distillery"]', '["man_made"="distillery"]', '["distillery"]'] : []),
  `["place"~"${anyOf(PLACES)}"]`,
];
const QUERY = `[out:json][timeout:300];(
${FILTERS.flatMap(f => corridors.map(c => `  nwr${f}${c};`)).join('\n')}
);out center tags;`;

async function loadRaw() {
  if (!refetch && existsSync(RAW)) {
    console.log(`using cached ${TREK.rawPois}`);
    return JSON.parse(readFileSync(RAW, 'utf8'));
  }
  for (const host of OVERPASS_MIRRORS) {
    try {
      const res = await fetch(host, {
        method: 'POST',
        headers: { 'User-Agent': UA, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `data=${encodeURIComponent(QUERY)}`,
      });
      const text = await res.text();
      if (text.startsWith('{')) {
        writeFileSync(RAW, text);
        return JSON.parse(text);
      }
      console.warn(`${host}: non-JSON response, trying next`);
    } catch (e) {
      console.warn(`${host}: ${e.message}, trying next`);
    }
  }
  throw new Error('All Overpass mirrors failed');
}

const K = 111320; // metres per degree lat
const toXY = (lat, lon, lat0) => [lon * K * Math.cos(lat0 * Math.PI / 180), lat * K];

// project point onto every segment -> nearest {seg, fracIdx, distM}, plus `all`,
// the nearest position on each segment (nearest first)
function nearestOnTrail(lat, lon) {
  const all = [];
  const [px, py] = toXY(lat, lon, lat);
  for (const seg of SEG_ORDER) {
    let best = { distM: Infinity, fracIdx: 0, seg };
    const pts = SEGMENTS[seg];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      const [ax, ay] = toXY(a.lat, a.lon, a.lat);
      const [bx, by] = toXY(b.lat, b.lon, a.lat);
      const dx = bx - ax, dy = by - ay;
      const len2 = dx * dx + dy * dy;
      let t = len2 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      const cx = ax + t * dx - px, cy = ay + t * dy - py;
      const d = Math.hypot(cx, cy);
      if (d < best.distM) best = { distM: d, fracIdx: i + t, seg };
    }
    all.push(best);
  }
  all.sort((a, b) => a.distM - b.distM);
  return { ...all[0], all };
}

// a POI's position on the other segments it is also near, so it still shows on
// a path that skips its nearest segment (a junction, or a variant not walked)
const altPositions = (hit, maxM) =>
  hit.all
    .slice(1)
    .filter(h => h.distM <= maxM)
    .map(h => ({ seg: h.seg, segIdx: +h.fracIdx.toFixed(1), distToTrailM: Math.round(h.distM) }));

// interpolate lat/lon at a fractional index on a segment
function positionAt(seg, fracIdx) {
  const pts = SEGMENTS[seg];
  const i = Math.max(0, Math.min(pts.length - 2, Math.floor(fracIdx)));
  const t = fracIdx - i;
  const a = pts[i], b = pts[i + 1];
  return { lat: a.lat + (b.lat - a.lat) * t, lon: a.lon + (b.lon - a.lon) * t };
}

// OSM `website` is free text: bare domains get https://, other schemes (javascript:,
// mailto:, ...) are dropped so the app only ever links to web pages
function webUrl(v) {
  if (!v) return undefined;
  const s = v.trim();
  if (/^https?:\/\//i.test(s)) return s;
  if (/^[\w-]+(\.[\w-]+)+(\/|$)/.test(s)) return `https://${s}`;
  return undefined;
}

const raw = await loadRaw();
console.log(`${raw.elements.length} raw OSM elements`);

// hand-kept vetting decisions, applied on every fetch (see poi-review.mjs)
const OVERRIDES = join(ROOT, TREK.overrides);
const overrides = normalizeOverrides(existsSync(OVERRIDES) ? JSON.parse(readFileSync(OVERRIDES, 'utf8')) : {});
const fetched = new Set(); // every POI id the query returned, for spotting stale overrides
// a hand-added POI may reuse its OSM id (one the rules leave out); it wins over that OSM record
const addedIds = new Set(overrides.add.map(manualId));

// collapse a distillery's base name so its site polygon, entrance node, and
// visitor-centre POIs ("Cardhu Distillery Bar", "Speyburn") merge into one
const baseName = n =>
  n
    .toLowerCase()
    .replace(/\b(distiller(y|ies)|visitor|cent(er|re)|shop|bar|the|and)\b/g, ' ')
    .replace(/[^a-z0-9 ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

const seen = new Set();
const distByBase = new Map();
const pois = [];
for (const e of raw.elements) {
  const c = classify(e.tags);
  if (!c) continue;
  const lat = e.lat ?? e.center?.lat, lon = e.lon ?? e.center?.lon;
  if (lat == null || lon == null) continue;
  const id = `${e.type[0]}${e.id}`;
  fetched.add(id);
  if (overrides.exclude[id] || addedIds.has(id)) continue;
  const key = `${c.kind}:${nameOf(e.tags ?? {}) ?? `${e.type}${e.id}`}`;
  if (c.kind === 'town' && seen.has(key)) continue; // dedupe town labels
  seen.add(key);
  const hit = nearestOnTrail(lat, lon);
  const { seg, fracIdx, distM } = hit;
  const maxM = maxDistM(c.kind);
  if (distM > maxM && !overrides.keep[id]) continue;
  const alt = altPositions(hit, maxM);
  const t = e.tags ?? {};
  const fb = t['contact:facebook'] ?? t.facebook;
  const facebook = fb
    ? fb.startsWith('http')
      ? fb
      : `https://www.facebook.com/${fb.replace(/^@/, '')}`
    : undefined;
  const website = webUrl(t.website ?? t['contact:website'] ?? t.url ?? t['contact:url'] ?? facebook);
  const phone = t.phone ?? t['contact:phone'];
  // "popular" proxy for distilleries: visitor tagging or a web/wikipedia/wikidata presence
  const popular =
    c.kind === 'distillery' && !!(t.tourism || website || t.wikipedia || t.wikidata);
  const poi = {
    id,
    name: nameOf(t),
    kind: c.kind,
    subtype: c.subtype,
    lat: +lat.toFixed(6),
    lon: +lon.toFixed(6),
    seg,
    segIdx: +fracIdx.toFixed(1),
    distToTrailM: Math.round(distM),
    ...(alt.length ? { alt } : {}),
    ...(phone ? { phone } : {}),
    ...(popular ? { popular: true } : {}),
    ...(website ? { website } : {}),
    ...(t.image ? { image: t.image } : {}),
    ...(t.wikimedia_commons ? { commons: t.wikimedia_commons } : {}),
    ...(t.wikipedia ? { wikipedia: t.wikipedia } : {}),
    ...(t.wikidata ? { wikidata: t.wikidata } : {}),
  };
  if (poi.kind === 'distillery' && poi.name) {
    const prev = distByBase.get(baseName(poi.name));
    if (prev) {
      // fold into the existing record; prefer the shorter (primary) name
      for (const k of ['website', 'phone', 'image', 'commons', 'wikipedia', 'wikidata'])
        prev[k] ??= poi[k];
      prev.popular = prev.popular || poi.popular;
      if (poi.name.length < prev.name.length) prev.name = poi.name;
      continue;
    }
    distByBase.set(baseName(poi.name), poi);
  }
  pois.push(poi);
}
// Official lodging registers: each entry marks the OSM lodging it matches with
// the register's facts (an albergue with its beds), and entries OSM lacks are added
const metres = (a, b) => Math.hypot(...toXY(a.lat, a.lon, a.lat).map((v, i) => v - toXY(b.lat, b.lon, a.lat)[i]));
const GENERIC = new Set(['albergue', 'peregrinos', 'turistico', 'hostel', 'san', 'santa', 'santo', 'de', 'do', 'da', 'del', 'la', 'el', 'o', 'a', 'y', 'e']);
const words = s => (s ?? '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').split(/[^a-z0-9]+/).filter(w => w && !GENERIC.has(w));
// how alike two names are: distinctive words in common, also when one spells "Km 0" as "Km0"
const likeness = (x, y) => {
  const xw = words(x), yw = words(y);
  const shared = xw.filter(w => yw.includes(w)).length;
  return shared || (xw.length && yw.length && (xw.join('').includes(yw.join('')) || yw.join('').includes(xw.join(''))) ? 1 : 0);
};
// phone numbers as their last 9 digits; OSM may list several, separated by ";"
const phones = s => new Set((s ?? '').split(/[;,]/).map(n => n.replace(/\D/g, '').slice(-9)).filter(n => n.length === 9));
const taken = new Set(); // each OSM place takes one register entry

/**
 * Merge one register's entries ({ id, name, lat, lon, phone? }) into the POIs.
 * `official(entry, osm)` gives the fields the register sets; `nameM(entry)` how
 * far apart a same-named OSM place may be; `add(entry)` whether an entry OSM
 * lacks is added.
 */
function mergeRegister(label, entries, { idPrefix, official, nameM = () => 150, phoneM = () => 1000, add = () => true, accepts = () => true }) {
  // OSM lodging an entry can describe: not a hotel (Monte do Gozo has both)
  const lodging = pois.filter(p => p.kind === 'accommodation' && !/\bhotel\b/i.test(p.name ?? ''));
  // the same place: one sharing its phone within 1 km (the two sources' pins can sit
  // hundreds of metres apart), else the nearby candidate whose name is most alike,
  // else a nameless one right next to it
  const sameAs = a => {
    const tel = phones(a.phone);
    const byPhone = lodging.find(p => !taken.has(p.id) && metres(p, a) <= phoneM(a) && [...phones(p.phone)].some(n => tel.has(n)));
    if (byPhone) return byPhone;
    const near = lodging.filter(p => !taken.has(p.id) && metres(p, a) <= nameM(a) && accepts(p, a));
    const byName = near.map(p => [p, likeness(p.name, a.name)]).filter(([, n]) => n > 0);
    if (byName.length) return byName.sort(([p, n], [q, m]) => m - n || metres(p, a) - metres(q, a))[0][0];
    return near.find(p => metres(p, a) <= 40 && !words(p.name).length);
  };
  let matched = 0, added = 0;
  for (const a of entries) {
    const id = `${idPrefix}-${a.id}`;
    fetched.add(id);
    if (overrides.exclude[id]) continue;
    const hit = nearestOnTrail(a.lat, a.lon);
    if (hit.distM > maxDistM('accommodation') && !overrides.keep[id]) continue;
    const osm = sameAs(a);
    if (osm) {
      Object.assign(osm, official(a, osm));
      osm.phone ??= a.phone;
      taken.add(osm.id);
      matched++;
      continue;
    }
    if (!add(a)) continue;
    const alt = altPositions(hit, maxDistM('accommodation'));
    pois.push({
      id,
      name: a.name,
      kind: 'accommodation',
      ...official(a),
      lat: a.lat,
      lon: a.lon,
      seg: hit.seg,
      segIdx: +hit.fracIdx.toFixed(1),
      distToTrailM: Math.round(hit.distM),
      ...(alt.length ? { alt } : {}),
      ...(a.phone ? { phone: a.phone } : {}),
    });
    added++;
  }
  console.log(`${label}: ${matched} matched OSM lodging, ${added} added`);
}

// Galicia's official albergue register (fetch-xunta-albergues.mjs)
if (TREK.xuntaAlbergues) {
  const { albergues } = JSON.parse(readFileSync(join(ROOT, 'data', 'raw', 'xunta-albergues.json'), 'utf8'));
  mergeRegister('xunta albergues', albergues, {
    idPrefix: 'xunta',
    official: a => ({ subtype: 'albergue', ...(a.beds ? { beds: a.beds } : {}), ...(a.public ? { publicAlbergue: true } : {}) }),
  });
}
// Castilla y León's register of tourist albergues (fetch-cyl-albergues.mjs). Two
// thirds of its entries have no coordinates: those sit at their locality's town,
// match by phone within 3 km or by a strict name match within 1.5 km, and are not
// added on their own
if (TREK.cylAlbergues) {
  const { albergues } = JSON.parse(readFileSync(join(ROOT, 'data', 'raw', 'cyl-albergues.json'), 'utf8'));
  const key = s => words(s).join(' ');
  const towns = new Map(pois.filter(p => p.kind === 'town').map(p => [key(p.name), p]));
  const placed = albergues.flatMap(a => {
    if (a.lat) return [{ ...a, reliable: true }];
    const town = towns.get(key(a.locality)) ?? towns.get(key(a.municipality));
    return town ? [{ ...a, lat: town.lat, lon: town.lon, reliable: false }] : [];
  });
  const PLACE_WORDS = new Set('municipal parroquial privado turistico turistica casa camino peregrino hostal'.split(' '));
  mergeRegister('cyl albergues', placed, {
    idPrefix: 'cyl',
    // every entry is an albergue turístico in law, but only some are pilgrim-only: the
    // rest show as hostels unless their name says albergue; a matched campsite stays one
    official: (a, osm) => ({
      ...(osm?.subtype === 'camp_site'
        ? {}
        : { subtype: a.pilgrim || /albergue/i.test(osm?.name ?? a.name) ? 'albergue' : 'hostel' }),
      ...(a.beds ? { beds: a.beds } : {}),
    }),
    nameM: a => (a.reliable ? 150 : 1500),
    phoneM: a => (a.reliable ? 1000 : 3000),
    add: a => a.reliable,
    // a town-placed entry needs every distinctive word of the shorter name, not just "Municipal"
    accepts: (osm, a) => {
      if (a.reliable) return true;
      const town = new Set([...words(a.locality), ...words(a.municipality)]);
      const distinct = n => words(n).filter(w => !PLACE_WORDS.has(w) && !town.has(w) && w.length > 1);
      const mine = distinct(a.name), theirs = distinct(osm.name);
      const shared = mine.filter(w => theirs.includes(w)).length;
      return shared > 0 && shared === Math.min(mine.length, theirs.length);
    },
  });
}

// Portugal's register of local lodging, its hostels (fetch-rnal-hostels.mjs). Many
// of its positions are only a street or postcode's, flagged unreliable: those
// match a same-named OSM place up to 400 m away and are not added on their own
if (TREK.rnalHostels) {
  // words that say what a place is or where, not which one it is
  const PLACE_WORDS = new Set('house guest guesthouse guesthouses porto oporto suites suite lodge rooms room casa residencial inn al b bb bed breakfast city centre center downtown apartments hospedes hospedaria'.split(' '));
  const distinct = name => words(name).filter(w => !PLACE_WORDS.has(w) && w.length > 1);
  const { hostels } = JSON.parse(readFileSync(join(ROOT, 'data', 'raw', 'rnal-hostels.json'), 'utf8'));
  const pilgrim = name => /\b(albergue|peregrin)/i.test(name ?? '');
  mergeRegister('rnal hostels', hostels, {
    idPrefix: 'rnal',
    official: (a, osm) => ({
      subtype: osm?.subtype === 'albergue' || pilgrim(a.name) || pilgrim(osm?.name) ? 'albergue' : 'hostel',
      ...(a.beds ? { beds: a.beds } : {}),
    }),
    nameM: a => (a.reliable ? 150 : 400),
    add: a => a.reliable,
    // the register names businesses loosely ("Porto Sé House"), so a match needs a word
    // that names this place, all of them for a loosely placed entry, and never relabels a hotel
    accepts: (osm, a) => {
      if (osm.subtype === 'hotel') return false;
      const town = new Set(words(a.municipality));
      const mine = distinct(a.name).filter(w => !town.has(w)), theirs = distinct(osm.name).filter(w => !town.has(w));
      const shared = mine.filter(w => theirs.includes(w)).length;
      return shared > 0 && (a.reliable || shared === Math.min(mine.length, theirs.length));
    },
  });
}

// added by hand: POIs missing from OSM or beyond the distance catchment
for (const m of overrides.add) {
  const hit = nearestOnTrail(m.lat, m.lon);
  const { seg, fracIdx, distM } = hit;
  const alt = altPositions(hit, maxDistM(m.kind));
  pois.push({
    id: manualId(m),
    name: m.name,
    kind: m.kind,
    subtype: m.subtype,
    lat: m.lat,
    lon: m.lon,
    seg,
    segIdx: +fracIdx.toFixed(1),
    distToTrailM: Math.round(distM),
    ...(alt.length ? { alt } : {}),
    ...(m.phone ? { phone: m.phone } : {}),
    ...(m.website ? { website: m.website } : {}),
    ...(m.imageUrl ? { imageUrl: m.imageUrl } : {}),
  });
}

pois.sort((a, b) => SEG_ORDER.indexOf(a.seg) - SEG_ORDER.indexOf(b.seg) || a.segIdx - b.segIdx);

// ---- photo enrichment (no API keys needed) ----
// sources: OSM `image`/`wikimedia_commons` tags -> Commons FilePath;
// `wikipedia` tag -> pageimages API; `website` tag -> og:image scrape.

const commonsFile = v => {
  // accepts "File:X.jpg", "X.jpg", or a commons URL containing /File:
  const m = v.match(/File:([^|]+)/);
  const name = decodeURIComponent(m ? m[1] : v).trim().replaceAll(' ', '_');
  if (/^Category:/i.test(name)) return null;
  return `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(name)}?width=400`;
};

// OSM `image` may be a Commons filename OR a direct URL (mapillary, site photo, etc.)
const imageTagUrl = v => {
  if (/File:/i.test(v) || !/^https?:/i.test(v)) return commonsFile(v);
  return v;
};

// ---- wikidata enrichment ----
// batch wbgetentities for POIs carrying a `wikidata` Q-id; fills missing
// website (P856 official website) and image (P18 -> Commons FilePath).
// for multi-valued P856 prefer the claim qualified as English (P407=Q1860).

async function wikidataLookup(ids) {
  const out = {};
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50).join('|');
    const url = `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${chunk}&props=claims&format=json`;
    const j = await fetchWikiJson(url, { headers: { 'User-Agent': UA } }); // throws after retries
    for (const [id, ent] of Object.entries(j.entities ?? {})) {
      const claims = ent.claims ?? {};
      const sites = claims.P856 ?? [];
      const en =
        sites.find(c =>
          (c.qualifiers?.P407 ?? []).some(q => q.datavalue?.value?.id === 'Q1860'),
        ) ?? sites[0];
      out[id] = {
        site: en?.mainsnak?.datavalue?.value ?? null,
        image: claims.P18?.[0]?.mainsnak?.datavalue?.value ?? null,
      };
    }
  }
  return out;
}

async function enrichFromWikidata(list) {
  const ids = [...new Set(list.filter(p => p.wikidata && (!p.website || !p.imageUrl)).map(p => p.wikidata))];
  if (!ids.length) return;
  const wd = await wikidataLookup(ids);
  let sites = 0,
    imgs = 0;
  for (const p of list) {
    const c = p.wikidata ? wd[p.wikidata] : null;
    if (!c) continue;
    if (!p.website && c.site) {
      p.website = webUrl(c.site);
      sites++;
    }
    if (c.image) {
      p.wdImage = commonsFile(c.image);
      imgs++;
    }
  }
  console.log(`wikidata: ${sites} websites, ${imgs} images from ${ids.length} Q-ids`);
}

async function wikipediaThumb(tag) {
  // tag format "lang:Article_Title"
  const [lang, ...rest] = tag.split(':');
  const title = rest.join(':');
  if (!title) return null;
  const url = `https://${lang}.wikipedia.org/w/api.php?action=query&titles=${encodeURIComponent(title)}&prop=pageimages&piprop=thumbnail&pithumbsize=400&format=json&origin=*`;
  // a page without a lead image is a normal null; a failed lookup throws after retries
  const j = await fetchWikiJson(url, { headers: { 'User-Agent': UA } });
  const page = Object.values(j.query?.pages ?? {})[0];
  return page?.thumbnail?.source ?? null;
}

async function ogImage(site) {
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 8000);
    const res = await fetch(site, {
      signal: ctl.signal,
      headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X) InnToInnPlanner/0.1' },
      redirect: 'follow',
    });
    clearTimeout(t);
    const html = await res.text();
    // find the og:/twitter: image meta tag (attrs may be unquoted), then its content attr
    const tag = html.match(
      /<meta[^>]+(?:property|name)=["']?(?:og:image|twitter:image)(?=["'\s>])[^>]*>/i,
    )?.[0];
    const m =
      tag?.match(/content\s*=\s*["']([^"']+)["']/i) ?? tag?.match(/content\s*=\s*([^\s>]+)/i);
    if (!m) return null;
    return new URL(m[1], res.url).href; // resolve relative URLs
  } catch {
    return null;
  }
}

// cache og:image lookups so reruns don't refetch every website
const OG_CACHE = join(ROOT, 'data', 'raw', 'og-cache.json');
const ogCache = existsSync(OG_CACHE) ? JSON.parse(readFileSync(OG_CACHE, 'utf8')) : {};

// Google Maps pages (some OSM `website` tags point at one) have a Static Maps og:image that
// embeds Google's API key; never scrape them, and never keep an image URL carrying a key
const GOOGLE_MAPS = /^https?:\/\/([^/]*\.)?(goo\.gl|maps\.google\.[a-z.]+|google\.[a-z.]+\/maps)(\/|$|\?)/i;
const safeImage = url => (url && !/AIza|[?&](amp;)?key=|staticmap/i.test(url) ? url : null);

async function enrichImages(list) {
  for (const [site, url] of Object.entries(ogCache)) if (url && !safeImage(url)) ogCache[site] = null;
  let done = 0;
  const CONCURRENCY = 6;
  for (let i = 0; i < list.length; i += CONCURRENCY) {
    await Promise.all(
      list.slice(i, i + CONCURRENCY).map(async p => {
        if (p.image) p.imageUrl = imageTagUrl(p.image);
        if (!p.imageUrl && p.commons) p.imageUrl = commonsFile(p.commons);
        if (!p.imageUrl && p.wikipedia) p.imageUrl = await wikipediaThumb(p.wikipedia);
        if (!p.imageUrl && p.wdImage) p.imageUrl = p.wdImage;
        const scrape =
          p.website &&
          !/(facebook|instagram)\.com/.test(p.website) &&
          !GOOGLE_MAPS.test(p.website);
        if (!p.imageUrl && scrape) {
          if (p.website in ogCache) p.imageUrl = ogCache[p.website];
          else {
            p.imageUrl = safeImage(await ogImage(p.website));
            ogCache[p.website] = p.imageUrl;
          }
        }
        p.imageUrl = safeImage(p.imageUrl);
        if (!p.imageUrl) delete p.imageUrl;
        done++;
      }),
    );
    process.stdout.write(`\renriching images ${Math.min(done, list.length)}/${list.length}`);
  }
  console.log();
  writeFileSync(OG_CACHE, JSON.stringify(ogCache));
  for (const p of list) {
    delete p.image;
    delete p.commons;
    delete p.wikipedia;
    delete p.wikidata;
    delete p.wdImage;
  }
}

await enrichFromWikidata(pois);
await enrichImages(pois);
// Google place IDs from google-place-ids.mjs, for the app's Google details card;
// before the edits, so an edit can clear or replace a wrong match
const GOOGLE_IDS = join(ROOT, TREK.googleIds);
if (existsSync(GOOGLE_IDS)) {
  const googleIds = JSON.parse(readFileSync(GOOGLE_IDS, 'utf8'));
  for (const p of pois) if (googleIds[p.id]) p.googlePlaceId = googleIds[p.id];
}
applyEdits(pois, overrides.edit); // after enrichment, so an edit can clear a bad photo
console.log('with Google place IDs:', pois.filter(p => p.googlePlaceId).length);
console.log('with photos:', pois.filter(p => p.imageUrl).length);
const counts = pois.reduce((m, p) => ((m[p.kind] = (m[p.kind] || 0) + 1), m), {});
console.log(`kept ${pois.length} POIs:`, counts);
console.log('unnamed:', pois.filter(p => !p.name).length);

// ---- off-trail detour routes (public Valhalla pedestrian routing) ----
// lodging too far off-trail gets a walked route from the best trail junction
// so the map can draw the side trip. Cached in detour-cache.json; failures
// are NOT cached so a flaky run doesn't poison future ones.
const DETOUR_CACHE = join(ROOT, 'data', 'raw', 'detour-cache.json');
const detourCache = existsSync(DETOUR_CACHE) ? JSON.parse(readFileSync(DETOUR_CACHE, 'utf8')) : {};
const VALHALLA = 'https://valhalla1.openstreetmap.de';

// decode a Valhalla shape (encoded polyline, precision 6) -> [lon,lat][]
function decodePolyline(str) {
  const coords = [];
  let i = 0, lat = 0, lon = 0;
  const dec = () => {
    let r = 0, s = 0, b;
    do {
      b = str.charCodeAt(i++) - 63;
      r |= (b & 0x1f) << s;
      s += 5;
    } while (b >= 0x20);
    return r & 1 ? ~(r >> 1) : r >> 1;
  };
  while (i < str.length) {
    lat += dec();
    lon += dec();
    coords.push([lon / 1e6, lat / 1e6]);
  }
  return coords;
}

const valhallaGet = (service, json) =>
  fetch(`${VALHALLA}/${service}?json=${encodeURIComponent(JSON.stringify(json))}`, {
    headers: { 'User-Agent': UA },
  }).then(r => r.json());

async function detourFor(p) {
  const key = `${p.id}@${p.lat},${p.lon}`;
  if (key in detourCache) return detourCache[key];
  let out = null;
  try {
    // candidate junctions: the snapped point plus samples ~±7km along the trail —
    // the geometrically nearest trail point often isn't the best routable one
    const candIdxs = [-240, -180, -120, -80, -40, 0, 40, 80, 120, 180, 240].map(d =>
      Math.max(0, Math.min(SEGMENTS[p.seg].length - 1, Math.round(p.segIdx + d))),
    );
    const cands = [...new Set(candIdxs)].map(i => positionAt(p.seg, i));
    // phase 1: distance matrix from every junction to the POI -> pick the best
    const mj = await valhallaGet('sources_to_targets', {
      sources: cands.map(c => ({ lat: c.lat, lon: c.lon })),
      targets: [{ lat: p.lat, lon: p.lon }],
      costing: 'pedestrian',
      units: 'kilometres',
    });
    if (!mj.sources_to_targets) throw new Error('bad matrix response');
    const dists = mj.sources_to_targets.map(row => row?.[0]?.distance ?? Infinity);
    const best = dists.reduce((bi, d, i) => (d < dists[bi] ? i : bi), 0);
    if (Number.isFinite(dists[best])) {
      // phase 2: full geometry for the winning junction only
      const rj = await valhallaGet('route', {
        locations: [{ lat: cands[best].lat, lon: cands[best].lon }, { lat: p.lat, lon: p.lon }],
        costing: 'pedestrian',
        units: 'kilometres',
      });
      if (!rj.trip) throw new Error('bad route response');
      // each leg has its own delta-encoded shape — decode separately then concat
      const coords = (rj.trip.legs ?? []).flatMap(l => decodePolyline(l.shape ?? ''));
      if (coords?.length) {
        out = { distM: Math.round((rj.trip.summary?.length ?? 0) * 1000), coords };
      }
    }
    detourCache[key] = out; // definitive answer (route found or none exists)
  } catch {
    // network/API failure — leave uncached so the next run retries
  }
  return out;
}

const farLodging = pois.filter(
  p => p.kind === 'accommodation' && p.distToTrailM > 2000 && p.distToTrailM < 12000,
);
let detoursDone = 0;
for (let i = 0; i < farLodging.length; i += 4) {
  await Promise.all(
    farLodging.slice(i, i + 4).map(async p => {
      const d = await detourFor(p);
      if (d) p.detour = d;
      detoursDone++;
    }),
  );
  process.stdout.write(`\rdetour routes ${Math.min(detoursDone, farLodging.length)}/${farLodging.length}`);
}
console.log();
writeFileSync(DETOUR_CACHE, JSON.stringify(detourCache));
console.log('with detour routes:', pois.filter(p => p.detour).length);

// review report: what this fetch changed against the data it replaces
const prev = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')) : null;
const REVIEW = join(ROOT, TREK.review);
mkdirSync(dirname(REVIEW), { recursive: true });
writeFileSync(
  REVIEW,
  reviewMarkdown({
    trekName: TREK.name,
    trekId: TREK.id,
    osmBase: raw.osm3s?.timestamp_osm_base,
    pois,
    prev,
    diff: diffPois(prev ?? [], pois),
    stale: staleOverrides(overrides, pois, fetched),
  }),
);

writeFileSync(OUT, JSON.stringify(pois));
console.log(`wrote ${OUT}; review the changes in ${TREK.review}`);
