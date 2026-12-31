import { describe, expect, it } from 'vitest';
import { findCandidateByName, kmAt, setActiveTrek, type Poi, type TrailPoint } from '../lib/trail';
import { TREK_LIST } from '../lib/treks';

// Sanity checks on the pre-generated data shipped with the app — catches a bad
// re-run of scripts/fetch-*.mjs before it reaches the UI. Checks are relative to
// each trek's own data so any trail length or location passes.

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
  const trailData = trek.trail as TrailPoint[];
  const poiData = trek.pois as Poi[];
  const lats = trailData.map(p => p.lat);
  const lons = trailData.map(p => p.lon);
  // a degree of longitude shrinks toward the poles, so widen its pad to match
  const lonPad = DETOUR_PAD_DEG / Math.cos((Math.max(...lats.map(Math.abs)) * Math.PI) / 180);
  const bbox = {
    latMin: Math.min(...lats) - DETOUR_PAD_DEG,
    latMax: Math.max(...lats) + DETOUR_PAD_DEG,
    lonMin: Math.min(...lons) - lonPad,
    lonMax: Math.max(...lons) + lonPad,
  };

  describe(`${trek.id}/trail.json`, () => {
    it('is a densified polyline starting at km 0', () => {
      expect(trailData.length).toBeGreaterThan(1);
      expect(trailData[0].cumDistKm).toBe(0);
      for (let i = 1; i < trailData.length; i++) {
        const step = trailData[i].cumDistKm - trailData[i - 1].cumDistKm;
        expect(step).toBeGreaterThanOrEqual(0);
        expect(step).toBeLessThanOrEqual(MAX_STEP_KM);
      }
    });

    it('runs from the trek’s start town to its end town', () => {
      setActiveTrek(trek.id);
      const total = trailData[trailData.length - 1].cumDistKm;
      const from = findCandidateByName(trek.from);
      const to = findCandidateByName(trek.to);
      expect(from, trek.from).toBeDefined();
      expect(to, trek.to).toBeDefined();
      expect(kmAt(from!.trailIdx)).toBeLessThan(TRAILHEAD_KM);
      expect(total - kmAt(to!.trailIdx)).toBeLessThan(TRAILHEAD_KM);
      // trailIdx can be stale if trail.json was rebuilt without pois.json, so
      // also check the line's actual end points against the towns on the map
      expect(groundKm(trailData[0], from!)).toBeLessThan(TRAILHEAD_KM);
      expect(groundKm(trailData[trailData.length - 1], to!)).toBeLessThan(TRAILHEAD_KM);
    });

    it('has valid coordinates and elevations', () => {
      for (const p of trailData) {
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

    it('references in-bounds trail positions and non-negative distances', () => {
      for (const p of poiData) {
        expect(p.trailIdx).toBeGreaterThanOrEqual(0);
        expect(p.trailIdx).toBeLessThanOrEqual(trailData.length - 1);
        expect(p.distToTrailM).toBeGreaterThanOrEqual(0);
        expect(Number.isFinite(p.lat)).toBe(true);
        expect(Number.isFinite(p.lon)).toBe(true);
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
      expect(trailData, 'src/data/<id>/trail.json').toBeDefined();
      expect(poiData, 'src/data/<id>/pois.json').toBeDefined();
      expect(trek.routes.length).toBeGreaterThan(0);
      expect(['imperial', 'metric']).toContain(trek.units);
      expect(trek.lodging.length).toBeGreaterThan(0);
    });
  });

  describe(`${trek.id} default itinerary towns`, () => {
    it('resolves every default stop name to a candidate', () => {
      setActiveTrek(trek.id);
      for (const name of trek.defaultStops) {
        expect(findCandidateByName(name), name).toBeDefined();
      }
    });
  });
}
