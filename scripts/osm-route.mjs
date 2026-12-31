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
export function mainLineWayIds(relations, rootId, excludeIds = []) {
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
      if (OFF_MAIN_ROLES.has(m.role)) continue;
      if (m.type === 'relation') walk(m.ref);
      else if (m.type === 'way' && !seenWays.has(m.ref)) {
        seenWays.add(m.ref);
        ways.push(m.ref);
      }
    }
  };
  walk(rootId);
  return ways;
}
