// POI vetting for fetch-pois: the hand-kept overrides in data/overrides.<trek>.json
// and the review report a fetch writes to data/review/<trek>.md.
//
// overrides.<trek>.json (every key optional; ids are POI ids such as "n123"):
//   exclude: { id: reason }        drop a POI OSM still has (closed, wrong, duplicate)
//   keep:    { id: reason }        keep a POI the distance catchment would drop
//   edit:    { id: { field: value, reason } }  patch fields after enrichment; null removes one.
//            closedUntil: "YYYY-MM-DD" hides a temporarily closed POI in the app until that date.
//            Not lat/lon: to move a POI, exclude it and add it at the right place.
//   add:     [ { name, kind, subtype, lat, lon, website?, phone?, imageUrl?, id? } ]
//            POIs OSM lacks; ids default to "m-<name>"

const FIELDS = ['name', 'kind', 'subtype', 'website', 'phone', 'imageUrl', 'popular', 'beds', 'publicAlbergue', 'closedUntil'];
const MOVED_M = 50; // a position change smaller than this is noise
const TO_TRAIL_M = 100; // likewise for the distance to the trail
// a walked detour, summarised: its geometry would flood the report
const walk = p => (p.detour ? `${p.detour.distM} m walk` : null);

// fields fixed by where the POI sits; an edit would move the pin but not its trail position
const POSITION = ['lat', 'lon', 'seg', 'segIdx', 'distToTrailM', 'alt'];

// what an added POI needs: the app's popups read every one of these
const ADD_REQUIRED = ['name', 'kind', 'subtype', 'lat', 'lon'];

/** The overrides with every key present; throws on an edit that would move a POI or an incomplete add. */
export function normalizeOverrides(o = {}) {
  const out = { exclude: {}, keep: {}, edit: {}, add: [], ...o };
  for (const m of out.add) {
    const missing = ADD_REQUIRED.filter(k => m[k] == null || m[k] === '');
    if (missing.length) throw new Error(`overrides: add "${m.name ?? '?'}" is missing ${missing.join(', ')}`);
  }
  for (const [id, fields] of Object.entries(out.edit)) {
    const bad = Object.keys(fields).filter(k => POSITION.includes(k));
    if (bad.length)
      throw new Error(`overrides: edit ${id} changes ${bad.join(', ')}; to move a POI, exclude it and add it at the right place`);
  }
  return out;
}

export const manualId = m => m.id ?? `m-${m.name.toLowerCase().replace(/\W+/g, '-')}`;

/** Patch POIs with the overrides' edits, in place; null removes a field. */
export function applyEdits(pois, edit) {
  for (const p of pois) {
    for (const [k, v] of Object.entries(edit[p.id] ?? {})) {
      if (k === 'reason') continue; // a note for people, not a field
      if (v === null) delete p[k];
      else p[k] = v;
    }
  }
}

/**
 * Override entries whose id matches nothing, so the entry can go: `fetched` is
 * every POI id the OSM query returned, before the catchment and exclusions.
 */
export function staleOverrides(o, pois, fetched) {
  const ids = new Set(pois.map(p => p.id));
  const stale = [];
  for (const kind of ['exclude', 'keep', 'edit']) {
    for (const id of Object.keys(o[kind])) {
      // an excluded POI is missing from the output by design; it is stale only once OSM drops it
      const present = kind === 'exclude' ? fetched.has(id) : ids.has(id);
      if (!present) stale.push({ kind, id });
    }
  }
  return stale;
}

// gambling spam is what a lapsed small-business domain usually turns into
const SPAM = /casino|gamstop|gambl|\bslots?\b|rtpslot|poker|betting|sportsbook|\bwin88\b|togel|judi/gi;

/**
 * POIs whose website or photo looks like a hijacked domain: a person should check
 * them. A word that is also in the POI's name doesn't count (Café Casino's own site).
 */
export const suspiciousPois = pois =>
  pois.filter(p => {
    const name = (p.name ?? '').toLowerCase();
    return [...`${p.website ?? ''} ${p.imageUrl ?? ''}`.matchAll(SPAM)].some(m => !name.includes(m[0].toLowerCase()));
  });

const metres = (a, b) => {
  const k = 111320;
  const dx = (a.lon - b.lon) * k * Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180));
  const dy = (a.lat - b.lat) * k;
  return Math.hypot(dx, dy);
};

/** What changed between the previous and the new POI list, by id. */
export function diffPois(prev, next) {
  const before = new Map(prev.map(p => [p.id, p]));
  const after = new Map(next.map(p => [p.id, p]));
  const added = next.filter(p => !before.has(p.id));
  const removed = prev.filter(p => !after.has(p.id));
  const changed = [];
  for (const p of next) {
    const q = before.get(p.id);
    if (!q) continue;
    const fields = FIELDS.filter(k => (q[k] ?? null) !== (p[k] ?? null)).map(k => ({
      field: k,
      from: q[k] ?? null,
      to: p[k] ?? null,
    }));
    const moved = Math.round(metres(p, q));
    if (moved >= MOVED_M) fields.push({ field: 'position', from: null, to: `moved ${moved} m` });
    if (Math.abs(p.distToTrailM - q.distToTrailM) >= TO_TRAIL_M)
      fields.push({ field: 'to trail', from: `${q.distToTrailM} m`, to: `${p.distToTrailM} m` });
    if (walk(p) !== walk(q)) fields.push({ field: 'walking route', from: walk(q), to: walk(p) });
    if (fields.length) changed.push({ poi: p, fields });
  }
  return { added, removed, changed };
}

const osmUrl = id => {
  const type = { n: 'node', w: 'way', r: 'relation' }[id[0]];
  return type && /^\d+$/.test(id.slice(1)) ? `https://www.openstreetmap.org/${type}/${id.slice(1)}` : null;
};
// OSM names and URLs can hold characters that end a table cell or a link label
const md = v => String(v).replace(/[\\|[\]]/g, '\\$&');
const ref = p => {
  const url = osmUrl(p.id);
  const label = p.name ? md(p.name) : '(unnamed)';
  return url ? `[${label}](${url})` : `${label} (\`${p.id}\`)`;
};
const cell = v => (v === null ? '–' : md(v));
const row = p => `| ${ref(p)} | \`${p.id}\` | ${p.kind}${p.subtype ? ` (${p.subtype})` : ''} | ${p.distToTrailM} m |`;
const table = list => ['| POI | id | Kind | To trail |', '| --- | --- | --- | --- |', ...list.map(row)];

/** The review report: what a fetch changed, plus overrides that no longer match anything. */
export function reviewMarkdown({ trekName, trekId, osmBase, pois, prev, diff, stale }) {
  const counts = Object.entries(
    pois.reduce((m, p) => ((m[p.kind] = (m[p.kind] ?? 0) + 1), m), {}),
  )
    .map(([k, n]) => `${n} ${k}`)
    .join(', ');
  const out = [
    `# ${trekName} POI review`,
    '',
    `OSM data as of ${osmBase ?? 'unknown'}. ${pois.length} POIs: ${counts}. ` +
      `${pois.filter(p => !p.name).length} have no name.`,
    '',
  ];
  if (!prev) {
    out.push('First fetch for this trail, so there is nothing to compare with.', '');
  } else {
    const { added, removed, changed } = diff;
    out.push(
      added.length + removed.length + changed.length
        ? `Since the previous data: ${added.length} added, ${removed.length} removed, ${changed.length} changed.`
        : 'No changes since the previous data.',
      '',
    );
    if (added.length) out.push('## Added', '', ...table(added), '');
    if (removed.length) out.push('## Removed', '', ...table(removed), '');
    if (changed.length) {
      out.push('## Changed', '', '| POI | id | Field | Before | After |', '| --- | --- | --- | --- | --- |');
      for (const { poi, fields } of changed)
        for (const f of fields)
          out.push(`| ${ref(poi)} | \`${poi.id}\` | ${f.field} | ${cell(f.from)} | ${cell(f.to)} |`);
      out.push('');
    }
  }
  const suspicious = suspiciousPois(pois);
  if (suspicious.length) {
    out.push(
      '## Links to check',
      '',
      'Their website or photo looks like gambling spam, which usually means the domain lapsed.',
      '',
      '| POI | id | Website | Photo |',
      '| --- | --- | --- | --- |',
      ...suspicious.map(p => `| ${ref(p)} | \`${p.id}\` | ${cell(p.website ?? null)} | ${cell(p.imageUrl ?? null)} |`),
      '',
    );
  }
  if (stale.length) {
    out.push(
      '## Overrides that match nothing',
      '',
      'These POIs are gone from OSM or the catchment; remove their entries.',
      '',
      ...stale.map(s => `- ${s.kind} \`${s.id}\``),
      '',
    );
  }
  out.push(
    `To drop, keep, or fix a POI, add its id to \`data/overrides.${trekId}.json\` and fetch again.`,
    '',
  );
  return out.join('\n');
}
