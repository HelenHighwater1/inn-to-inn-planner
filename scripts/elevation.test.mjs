import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { attachElevation } from './elevation.mjs';

// A fake OpenTopoData whose terrain rises 1 m per 0.00001° of latitude (~1.1 m
// per metre walked north), so the right elevation at any point is known exactly.
const terrain = ({ failOnCall } = {}) => {
  const calls = [];
  const fetch = async url => {
    calls.push(url);
    if (calls.length === failOnCall) return { status: 503, json: async () => ({ status: 'ERROR', error: 'overloaded' }) };
    const locs = decodeURIComponent(new URL(url).searchParams.get('locations')).split('|');
    return { status: 200, json: async () => ({ status: 'OK', results: locs.map(l => ({ elevation: Number(l.split(',')[0]) * 1e5 })) }) };
  };
  return { fetch, calls };
};
const opts = (cachePath, fetch) => ({ cachePath, fetch, sleep: async () => {}, log: () => {} });
// a straight line north from the equator, `km` long, with a vertex every `stepKm`
const lineNorth = (km, stepKm) => Array.from({ length: Math.round(km / stepKm) + 1 }, (_, i) => ({ lat: (i * stepKm) / 111.195, lon: 0 }));

let dir, cachePath;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ele-'));
  cachePath = join(dir, 'elevation-cache.json');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('attachElevation', () => {
  it('interpolates station elevations onto unevenly spaced vertices by distance', async () => {
    // vertices at 0 m, 30 m and 200 m: stations fall at 0, 100 and 200 m, so the
    // 30 m vertex lies between the first two stations, not on the second one
    const seg = [{ lat: 0, lon: 0 }, { lat: 0.00027, lon: 0 }, { lat: 0.0018, lon: 0 }];
    const { fetch, calls } = terrain();
    await attachElevation([seg], opts(cachePath, fetch));
    expect(calls).toHaveLength(1);
    expect(new URL(calls[0]).searchParams.get('locations').split('|')).toHaveLength(3);
    for (const p of seg) expect(p.ele).toBeCloseTo(p.lat * 1e5, 0);
  });

  it('looks up a station once and makes no calls on a cached rerun', async () => {
    const first = terrain();
    await attachElevation([lineNorth(1, 0.01)], opts(cachePath, first.fetch));
    expect(first.calls).toHaveLength(1); // 101 vertices but only 11 stations

    const again = terrain();
    const seg = lineNorth(1, 0.01);
    await attachElevation([seg], opts(cachePath, again.fetch));
    expect(again.calls).toHaveLength(0);
    expect(seg.at(-1).ele).toBeCloseTo(seg.at(-1).lat * 1e5, 0);
  });

  it('keeps the batches it got when a later batch fails, and resumes from them', async () => {
    // 15 km -> 151 stations -> a batch of 100 and a batch of 51
    const failing = terrain({ failOnCall: 2 });
    await expect(attachElevation([lineNorth(15, 0.1)], opts(cachePath, failing.fetch))).rejects.toThrow(/overloaded/);
    expect(Object.keys(JSON.parse(readFileSync(cachePath, 'utf8')))).toHaveLength(100);
    expect(existsSync(`${cachePath}.tmp`)).toBe(false);

    const resumed = terrain();
    await attachElevation([lineNorth(15, 0.1)], opts(cachePath, resumed.fetch));
    expect(resumed.calls).toHaveLength(1);
    expect(new URL(resumed.calls[0]).searchParams.get('locations').split('|')).toHaveLength(51);
  });
});
