import { describe, expect, it } from 'vitest';
import { findCandidateByName, kmAt, setActiveTrek, TRAIL } from '../lib/trail';
import { routeEnds, TREK_LIST, trekData } from '../lib/treks';

// Sanity checks on the pre-generated data shipped with the app — catches a bad
// re-run of scripts/fetch-*.mjs before it reaches the UI. Checks are relative to
// each trek's own data so any trail length or location passes.

const overrides = import.meta.glob<{ keep?: Record<string, string> }>('../../data/overrides.*.json', {
  eager: true,
  import: 'default',
});

// fetch-trail.mjs densifies the polyline to steps of at most 100 m
const MAX_STEP_KM = 0.1 + 1e-6;
// detours reach lodging up to 12 km off-trail; ~0.25° is >12 km at any latitude in reach
const DETOUR_PAD_DEG = 0.25;
// the from/to towns must sit within this distance of the polyline's ends
const TRAILHEAD_KM = 3;

// equirectangular distance in km; accurate to well under 1% over a few km
const groundKm = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) =>
  Math.hypot(a.lat - b.lat, (a.lon - b.lon) * Math.cos((a.lat * Math.PI) / 180)) * 111.32;

for (const trek of TREK_LIST) {
  const net = trekData(trek.id).network;
  const poiData = trekData(trek.id).pois;
  const allPoints = Object.values(net.segments).flat();
  const lats = allPoints.map(p => p.lat);
  const lons = allPoints.map(p => p.lon);
  // a degree of longitude shrinks toward the poles, so widen its pad to match
  const lonPad = DETOUR_PAD_DEG / Math.cos((Math.max(...lats.map(Math.abs)) * Math.PI) / 180);
  const bbox = {
    latMin: Math.min(...lats) - DETOUR_PAD_DEG,
    latMax: Math.max(...lats) + DETOUR_PAD_DEG,
    lonMin: Math.min(...lons) - lonPad,
    lonMax: Math.max(...lons) + lonPad,
  };

  describe(`${trek.id}/network.json`, () => {
    it('has densified segments that each start at km 0', () => {
      for (const [id, pts] of Object.entries(net.segments)) {
        expect(pts.length, id).toBeGreaterThan(1);
        expect(pts[0].cumDistKm, id).toBe(0);
        for (let i = 1; i < pts.length; i++) {
          const step = pts[i].cumDistKm - pts[i - 1].cumDistKm;
          expect(step).toBeGreaterThanOrEqual(0);
          expect(step).toBeLessThanOrEqual(MAX_STEP_KM);
        }
      }
    });

    it('joins each route’s and variant’s segments end to end', () => {
      for (const r of [...net.routes, ...net.variants]) {
        for (const id of r.path) expect(net.segments[id], `${r.id}: ${id}`).toBeDefined();
        for (let i = 1; i < r.path.length; i++)
          expect(groundKm(net.segments[r.path[i - 1]].at(-1)!, net.segments[r.path[i]][0])).toBeLessThan(0.001);
      }
      for (const v of net.variants) {
        // a variant leaves and rejoins its route where the replaced segments do
        expect(groundKm(net.segments[v.path[0]][0], net.segments[v.replaces[0]][0])).toBeLessThan(0.001);
        expect(groundKm(net.segments[v.path.at(-1)!].at(-1)!, net.segments[v.replaces.at(-1)!].at(-1)!)).toBeLessThan(0.001);
      }
    });

    it('lists only variants named in the trek config', () => {
      const listed = new Set((trek.variants ?? []).map(v => v.id));
      for (const v of net.variants) expect(listed.has(v.id), v.id).toBe(true);
    });

    for (const route of trek.routes) {
      it(`runs route ${route.id} from its start town to its end town`, () => {
        setActiveTrek(trek.id, route.id);
        const ends = routeEnds(trek, route.id);
        const total = TRAIL[TRAIL.length - 1].cumDistKm;
        const from = findCandidateByName(ends.from);
        const to = findCandidateByName(ends.to);
        expect(from, ends.from).toBeDefined();
        expect(to, ends.to).toBeDefined();
        expect(kmAt(from!.trailIdx)).toBeLessThan(TRAILHEAD_KM);
        expect(total - kmAt(to!.trailIdx)).toBeLessThan(TRAILHEAD_KM);
        // POI positions can be stale if network.json was rebuilt without pois.json,
        // so also check the line's actual end points against the towns on the map
        expect(groundKm(TRAIL[0], from!)).toBeLessThan(TRAILHEAD_KM);
        expect(groundKm(TRAIL[TRAIL.length - 1], to!)).toBeLessThan(TRAILHEAD_KM);
      });
    }

    it('has valid coordinates and elevations', () => {
      for (const p of allPoints) {
        expect(Math.abs(p.lat)).toBeLessThanOrEqual(90);
        expect(Math.abs(p.lon)).toBeLessThanOrEqual(180);
        // catches DEM no-data values such as -32768 or 32767
        expect(p.ele).toBeGreaterThan(-500);
        expect(p.ele).toBeLessThan(9000);
      }
    });
  });

  describe(`${trek.id}/pois.json`, () => {
    const kinds = new Set(['accommodation', 'food', 'town', 'distillery']);

    it('has unique ids and valid kinds', () => {
      const ids = new Set(poiData.map(p => p.id));
      expect(ids.size).toBe(poiData.length);
      for (const p of poiData) {
        expect(kinds.has(p.kind)).toBe(true);
      }
    });

    it('has lodging under its primary lodging filter, when it has one', () => {
      const primary = trek.primaryLodging?.subtypes ?? [];
      if (primary.length) expect(poiData.some(p => p.kind === 'accommodation' && primary.includes(p.subtype))).toBe(true);
    });

    it('lists no self-catering lets as lodging', () => {
      for (const p of poiData.filter(p => p.kind === 'accommodation'))
        expect(['chalet', 'apartment'], `${p.id} ${p.name}`).not.toContain(p.subtype);
    });

    it('keeps only the place types and off-trail distances its config allows', () => {
      // POIs added or kept by hand in data/overrides.<id>.json may sit anywhere
      const keep = overrides[`../../data/overrides.${trek.id}.json`]?.keep ?? {};
      const fetched = poiData.filter(p => /^[nwr]\d+$/.test(p.id) && !(p.id in keep));
      if (trek.placeTypes)
        for (const p of fetched.filter(p => p.kind === 'town')) expect(trek.placeTypes, p.id).toContain(p.subtype);
      for (const [kind, maxM] of Object.entries(trek.poiMaxDistM ?? {}))
        for (const p of fetched.filter(p => p.kind === kind)) expect(p.distToTrailM, p.id).toBeLessThanOrEqual(maxM);
    });

    it('references in-bounds segment positions and non-negative distances', () => {
      for (const p of poiData) {
        expect(net.segments[p.seg], `${p.id} on ${p.seg}`).toBeDefined();
        expect(p.segIdx).toBeGreaterThanOrEqual(0);
        expect(p.segIdx).toBeLessThanOrEqual(net.segments[p.seg].length - 1);
        expect(p.distToTrailM).toBeGreaterThanOrEqual(0);
        expect(Number.isFinite(p.lat)).toBe(true);
        expect(Number.isFinite(p.lon)).toBe(true);
      }
    });

    it('places each POI where its segment index says, as far from the line as recorded', () => {
      // catches a network.json rebuilt without regenerating pois.json: the saved
      // indices then point at other places on the moved segments
      for (const p of poiData) {
        const pts = net.segments[p.seg];
        const i = Math.min(Math.floor(p.segIdx), pts.length - 2);
        const t = p.segIdx - i;
        const at = { lat: pts[i].lat + (pts[i + 1].lat - pts[i].lat) * t, lon: pts[i].lon + (pts[i + 1].lon - pts[i].lon) * t };
        // fetch-pois measures on a flat projection, which drifts with distance
        const slackM = Math.max(60, p.distToTrailM * 0.1);
        expect(Math.abs(groundKm(at, p) * 1000 - p.distToTrailM), `${p.id} ${p.name}`).toBeLessThan(slackM);
      }
    });

    it('has well-formed detour geometry when present', () => {
      for (const p of poiData) {
        if (!p.detour) continue;
        expect(p.detour.distM).toBeGreaterThan(0);
        for (const c of p.detour.coords) {
          expect(c).toHaveLength(2);
          // GeoJSON order is [lon, lat]: a swapped pair lands far outside the trail's area
          expect(c[0]).toBeGreaterThan(bbox.lonMin);
          expect(c[0]).toBeLessThan(bbox.lonMax);
          expect(c[1]).toBeGreaterThan(bbox.latMin);
          expect(c[1]).toBeLessThan(bbox.latMax);
        }
      }
    });
  });

  describe(`treks/${trek.id}.json`, () => {
    it('has its generated data and a usable config', () => {
      expect(net, 'src/data/<id>/network.json').toBeDefined();
      expect(poiData, 'src/data/<id>/pois.json').toBeDefined();
      expect(trek.routes.length).toBeGreaterThan(0);
      expect(['imperial', 'metric']).toContain(trek.units);
      expect(trek.lodging.length).toBeGreaterThan(0);
    });
  });

  describe(`${trek.id} default itinerary towns`, () => {
    for (const route of trek.routes) {
      it(`resolves every default stop name of route ${route.id} to a candidate`, () => {
        setActiveTrek(trek.id, route.id);
        for (const name of routeEnds(trek, route.id).defaultStops) {
          expect(findCandidateByName(name), name).toBeDefined();
        }
      });
    }
  });
}

// Scraped pages can carry third-party API keys (a Google Maps page's og:image embeds
// Google's Static Maps key); shipped or committed data must never contain one
describe('committed data', () => {
  it('contains no Google API keys', () => {
    const files = import.meta.glob<string>(['../../data/**/*', './**/*', '../../treks/**/*'], {
      eager: true,
      query: '?raw',
      import: 'default',
    });
    const leaks = Object.keys(files).filter(f => /AIza[\w-]{35}/.test(files[f]));
    expect(leaks).toEqual([]);
  });
});
