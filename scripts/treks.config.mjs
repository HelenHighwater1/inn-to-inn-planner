// Loads the per-trail config files in treks/<id>.json for the fetch scripts and
// derives each trail's data paths from its id. The app reads the same files
// (src/lib/treks.ts), so a trail is defined in exactly one place.
//
// Each route's `start` is a coordinate near the desired km-0 trailhead: the
// assembled polyline begins at whichever graph terminal is closest to it, or at
// the line's point nearest it with `trimStart`. A route with `startOn` instead
// of a relation starts there on that route's line (the Francés from Sarria).
// `relation` may be a route or a superroute; nested stage relations are
// followed, except those listed in `excludeRelations`.

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const TREKS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'treks');

export function loadTreks(dir = TREKS_DIR) {
  return Object.fromEntries(
    readdirSync(dir)
      .filter(f => f.endsWith('.json'))
      .map(f => {
        const cfg = JSON.parse(readFileSync(join(dir, f), 'utf8'));
        return [cfg.id, withPaths(cfg)];
      }),
  );
}

function withPaths(cfg) {
  const id = cfg.id;
  return {
    ...cfg,
    networkOut: `src/data/${id}/network.json`,
    poisOut: `src/data/${id}/pois.json`,
    rawRel: `data/raw/${id}-rel.json`,
    rawWays: `data/raw/${id}-ways.json`,
    rawPois: `data/raw/${id}-pois-osm.json`,
    overrides: `data/overrides.${id}.json`,
    review: `data/review/${id}.md`,
    googleIds: `data/raw/${id}-google-ids.json`,
  };
}

export const TREKS = loadTreks();

export function trekArg(argv, treks = TREKS) {
  const id = argv.slice(2).find(a => !a.startsWith('-')) ?? 'speyside';
  const cfg = treks[id];
  if (!cfg) {
    console.error(`unknown trek "${id}" — expected one of: ${Object.keys(treks).join(', ')}`);
    process.exit(1);
  }
  return cfg;
}
