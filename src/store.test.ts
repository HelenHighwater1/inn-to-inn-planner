import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePlanner } from './store';
import { registerTrek, type Trek } from './lib/treks';
import { lunchPois, POIS, TRAIL, type Stop } from './lib/trail';

const S = () => usePlanner.getState();

const b64encode = (o: object) =>
  btoa(JSON.stringify(o)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');

/** Fresh store module evaluated against the current location.hash/localStorage. */
const reloadStore = async (extra?: Trek) => {
  vi.resetModules();
  // fresh modules start with no trek data, as on a page load: load it first, as main.tsx does
  const { TREK_LIST, loadTrekData, registerTrek: register } = await import('./lib/treks');
  if (extra) register(extra);
  await Promise.all(TREK_LIST.map(t => loadTrekData(t.id)));
  return (await import('./store')).usePlanner;
};

const stopTuple = (s: Stop) => [s.id, s.trailIdx, s.name, s.kind, s.lodgingId];

beforeEach(() => {
  // fake timers first: reset() schedules a debounced persistence write 250ms out,
  // and a real timer firing mid-await (e.g. during a fresh store import) could
  // clobber a test's fixture hash/localStorage
  vi.useFakeTimers();
  S().setTrek('speyside'); // a previous test may have left the store on another trek
  S().reset();
  localStorage.clear();
  history.replaceState(null, '', '/');
});

afterEach(() => {
  vi.useRealTimers();
});

describe('default state', () => {
  it('starts with the seven Speyside towns in trail order', () => {
    const stops = S().stops;
    expect(stops.map(s => s.name)).toEqual([
      'Buckie',
      'Fochabers',
      'Craigellachie',
      'Ballindalloch',
      'Grantown-on-Spey',
      'Aviemore',
      'Newtonmore',
    ]);
    expect(stops.map(s => s.trailIdx)).toEqual([...stops.map(s => s.trailIdx)].sort((a, b) => a - b));
  });
});

describe('addStop / moveStop / removeStop', () => {
  it('inserts a new stop sorted by trail position', () => {
    const idsBefore = new Set(S().stops.map(s => s.id));
    const a = S().stops[1];
    const b = S().stops[2];
    S().addStop((a.trailIdx + b.trailIdx) / 2);
    expect(S().stops).toHaveLength(8);
    expect(S().stops.filter(s => !idsBefore.has(s.id))).toHaveLength(1);
    const idxs = S().stops.map(s => s.trailIdx);
    expect(idxs).toEqual([...idxs].sort((x, y) => x - y));
  });

  it('dedupes stops by id', () => {
    const [a, b] = S().stops;
    const mid = Math.round((a.trailIdx + b.trailIdx) / 2);
    S().addStop(mid);
    const n = S().stops.length;
    S().addStop(mid);
    expect(S().stops).toHaveLength(n);
  });

  it('creates an accommodation stop with lodging pre-selected from a POI', () => {
    const poi = POIS.find(
      p =>
        p.kind === 'accommodation' &&
        !S().stops.some(s => s.id === `s${Math.round(p.trailIdx)}`),
    )!;
    S().addStop(poi.trailIdx, poi);
    const stop = S().stops.find(s => s.id === `s${Math.round(poi.trailIdx)}`)!;
    expect(stop.kind).toBe('accommodation');
    expect(stop.lodgingId).toBe(poi.id);
  });

  it('removes a stop but never drops below two', () => {
    const first = S().stops[0];
    S().removeStop(first.id);
    expect(S().stops).toHaveLength(6);
    expect(S().stops.some(s => s.id === first.id)).toBe(false);

    while (S().stops.length > 2) S().removeStop(S().stops[0].id);
    const [x, y] = S().stops.map(s => s.id);
    S().removeStop(x);
    expect(S().stops.map(s => s.id)).toEqual([x, y]);
  });

  it('cleans up keyed state (rest/skipped/extras/selected) for removed stops', () => {
    const [a, b, c] = S().stops;
    const keyAB = `${a.id}>${b.id}`;
    const keepKey = `${c.id}>${S().stops[3].id}`; // keyed to surviving stops
    S().setRestDays(b.id, 2);
    S().toggleSkip(keyAB);
    S().addExtra(keyAB, { text: 'lunch' });
    S().addExtra(`rest:${b.id}:1`, { text: 'nap' });
    S().addExtra(keepKey, { text: 'keep me' });
    usePlanner.setState({ selected: keyAB });

    S().removeStop(b.id);

    expect(S().restAt[b.id]).toBeUndefined();
    expect(S().skipped.has(keyAB)).toBe(false);
    expect(S().extras[keyAB]).toBeUndefined();
    expect(S().extras[`rest:${b.id}:1`]).toBeUndefined();
    expect(S().selected).toBeNull();
    expect(S().extras[keepKey]).toEqual([{ text: 'keep me' }]);
  });
});

describe('rest days, extras, skip', () => {
  it('sets and clears rest days', () => {
    const id = S().stops[1].id;
    S().setRestDays(id, 3);
    expect(S().restAt[id]).toBe(3);
    S().setRestDays(id, 0);
    expect(S().restAt[id]).toBeUndefined();
  });

  it('adds extras and removes them by index, deleting empty keys', () => {
    const key = 'a>b';
    S().addExtra(key, { text: 'one' });
    S().addExtra(key, { text: 'two' });
    S().removeExtra(key, 0);
    expect(S().extras[key]).toEqual([{ text: 'two' }]);
    S().removeExtra(key, 0);
    expect(S().extras[key]).toBeUndefined();
    expect('a>b' in S().extras).toBe(false);
  });

  it('toggles a segment skip on and off', () => {
    const key = 'a>b';
    S().toggleSkip(key);
    expect(S().skipped.has(key)).toBe(true);
    S().toggleSkip(key);
    expect(S().skipped.has(key)).toBe(false);
  });
});

describe('selection and focus', () => {
  it('selectDay sets selection and requests a map focus without opening a stop', () => {
    const stopBefore = S().focusStop;
    S().selectDay('a>b');
    expect(S().selected).toBe('a>b');
    expect(S().focusSeg).toEqual({ key: 'a>b', seq: 1 });
    expect(S().focusStop).toBe(stopBefore);
    S().selectDay('b>c');
    expect(S().focusSeg?.seq).toBe(2);
  });

  it('openStop requests a zoom to the stop and turns on the lodging layer', () => {
    const prev = S().focusStop?.seq ?? 0;
    usePlanner.setState({ showPois: { ...S().showPois, accommodation: false } });
    S().openStop('x');
    expect(S().focusStop).toEqual({ id: 'x', seq: prev + 1 });
    expect(S().showPois.accommodation).toBe(true);
  });

  it('openStop also shows a chosen hotel that sits under "Other lodging" on the Camino', () => {
    S().setTrek('camino-ingles');
    expect(S().showPois.otherLodging).toBe(true); // both lodging filters start on
    const stop = S().stops[1];
    const hotel = POIS.find(p => p.kind === 'accommodation' && p.subtype === 'hotel')!;
    S().setLodging(stop.id, hotel.id);
    usePlanner.setState({ showPois: { ...S().showPois, otherLodging: false } }); // the user turned it off
    S().openStop(stop.id);
    expect(S().showPois).toMatchObject({ accommodation: true, otherLodging: true });
  });
});

describe('lodging and units', () => {
  it('sets and clears a lodging pick', () => {
    const id = S().stops[1].id;
    S().setLodging(id, 'n123');
    expect(S().stops[1].lodgingId).toBe('n123');
    S().setLodging(id, null);
    expect(S().stops[1].lodgingId).toBeUndefined();
  });

  it('toggles and sets units', () => {
    const before = S().imperial;
    S().toggleUnits();
    expect(S().imperial).toBe(!before);
    S().setImperial(!before);
    expect(S().imperial).toBe(!before); // same value -> no-op
    S().setImperial(before);
    expect(S().imperial).toBe(before);
  });
});

describe('lunch picks', () => {
  it('sets and clears a lunch pick per segment', () => {
    S().setLunch('a>b', 'n1');
    expect(S().lunch).toEqual({ 'a>b': 'n1' });
    S().setLunch('a>b', null);
    expect(S().lunch).toEqual({});
  });

  it('flips lunch keys on reverse and drops them when a bounding stop is removed', () => {
    const [a, b, c] = S().stops;
    S().setLunch(`${a.id}>${b.id}`, 'n1');
    S().setLunch(`${b.id}>${c.id}`, 'n2');
    S().toggleDirection();
    expect(S().lunch).toEqual({ [`${b.id}>${a.id}`]: 'n1', [`${c.id}>${b.id}`]: 'n2' });
    S().toggleDirection();
    S().removeStop(b.id);
    expect(S().lunch).toEqual({});
  });

  it('re-keys a lunch pick when a new stop splits its segment', () => {
    const stops0 = S().stops;
    const leg = stops0.findIndex(
      (s, i) => i < stops0.length - 1 && lunchPois(s.trailIdx, stops0[i + 1].trailIdx).length > 0,
    );
    const [a, b] = [stops0[leg], stops0[leg + 1]];
    const poi = lunchPois(a.trailIdx, b.trailIdx)[0];
    S().setLunch(`${a.id}>${b.id}`, poi.id);
    S().addStop((a.trailIdx + b.trailIdx) / 2);
    const stops = S().stops;
    const seg = stops.findIndex(
      (s, i) =>
        i < stops.length - 1 &&
        lunchPois(s.trailIdx, stops[i + 1].trailIdx).some(p => p.id === poi.id),
    );
    // re-keyed onto the segment that still offers it, or dropped — never left under the dead a>b key
    if (seg >= 0) expect(S().lunch).toEqual({ [`${stops[seg].id}>${stops[seg + 1].id}`]: poi.id });
    else expect(S().lunch).toEqual({});
  });

  it('persists lunch picks through the URL hash', async () => {
    const [a, b] = S().stops;
    S().setLunch(`${a.id}>${b.id}`, 'n1');
    vi.advanceTimersByTime(300);
    const fresh = await reloadStore();
    expect(fresh.getState().lunch).toEqual({ [`${a.id}>${b.id}`]: 'n1' });
  });
});

describe('toggleDirection', () => {
  it('reverses stops and flips segment-keyed state', () => {
    const stops = S().stops;
    const key = `${stops[0].id}>${stops[1].id}`;
    const restKey = `rest:${stops[1].id}:1`;
    S().toggleSkip(key);
    S().addExtra(key, { text: 'pub' });
    S().addExtra(restKey, { text: 'nap' });
    usePlanner.setState({ selected: key });

    S().toggleDirection();

    const flipped = `${stops[1].id}>${stops[0].id}`;
    expect(S().reversed).toBe(true);
    expect(S().stops.map(s => s.id)).toEqual(stops.map(s => s.id).reverse());
    expect(S().skipped.has(flipped)).toBe(true);
    expect(S().skipped.has(key)).toBe(false);
    expect(S().extras[flipped]).toEqual([{ text: 'pub' }]);
    expect(S().extras[restKey]).toEqual([{ text: 'nap' }]);
    expect(S().selected).toBe(flipped);
  });
});

describe('persistence', () => {
  it('round-trips state through the URL hash', async () => {
    const key = `${S().stops[0].id}>${S().stops[1].id}`;
    S().setRestDays(S().stops[1].id, 1);
    S().toggleSkip(key);
    S().addExtra(key, { text: 'pub lunch' });
    S().setImperial(true);
    S().setLodging(S().stops[2].id, 'n999');
    vi.advanceTimersByTime(300);
    expect(location.hash.startsWith('#i=')).toBe(true);

    const fresh = await reloadStore();
    const fs = fresh.getState();
    expect(fs.stops.map(stopTuple)).toEqual(S().stops.map(stopTuple));
    expect(fs.restAt).toEqual(S().restAt);
    expect([...fs.skipped]).toEqual([...S().skipped]);
    expect(fs.extras).toEqual(S().extras);
    expect(fs.imperial).toBe(true);
    expect(fs.reversed).toBe(false);
  });

  it('tolerates the v1 restAt array format', async () => {
    const blob = {
      s: [
        [10, 'A', 'town'],
        [500, 'B', 'town'],
        [900, 'C', 'town'],
      ],
      r: ['s500'],
      k: ['s10>s500'],
      e: {},
      d: 1,
      u: 0,
    };
    history.replaceState(null, '', `#i=${b64encode(blob)}`);
    const fresh = await reloadStore();
    const fs = fresh.getState();
    // d:1 (reversed) sorts stops in descending trail order
    expect(fs.stops.map(s => s.id)).toEqual(['s900', 's500', 's10']);
    expect(fs.restAt).toEqual({ s500: 1 });
    expect(fs.skipped.has('s10>s500')).toBe(true);
    expect(fs.reversed).toBe(true);
    expect(fs.imperial).toBe(false);
  });

  it('drops non-numeric rest-day values from the URL hash', async () => {
    const blob = {
      s: [
        [10, 'A', 'town'],
        [500, 'B', 'town'],
        [900, 'C', 'town'],
      ],
      r: { s500: '<img src=x onerror=alert(1)>', s900: 2 },
      k: [],
      e: {},
      d: 0,
      u: 0,
    };
    history.replaceState(null, '', `#i=${b64encode(blob)}`);
    const fresh = await reloadStore();
    expect(fresh.getState().restAt).toEqual({ s900: 2 });
  });

  it('loads from localStorage when there is no hash', async () => {
    const blob = {
      s: [
        [20, 'X', 'town'],
        [400, 'Y', 'town'],
      ],
      r: {},
      k: [],
      e: {},
      d: 0,
      u: 1,
    };
    localStorage.setItem('speyside-itinerary-v1', JSON.stringify(blob));
    const fresh = await reloadStore();
    expect(fresh.getState().stops.map(s => s.name)).toEqual(['X', 'Y']);
    expect(fresh.getState().imperial).toBe(true);
  });

  it('clamps a saved plan onto a trail regenerated shorter than when it was saved', async () => {
    // e.g. a Great Glen Way plan saved before its trail lost 3 points ended at 4441 of 4438
    const { TRAIL: trail } = await import('./lib/trail');
    const end = trail.length - 1;
    const blob = {
      s: [
        [20, 'X', 'town'],
        [end + 3, 'Old end', 'town'],
        [end + 9, 'Past it', 'town'], // lands on the same point once clamped: dropped
      ],
      r: { s20: 1 },
      // the day into the clamped stop was a taxi leg with a note and a lunch pick
      k: [`s20>s${end + 3}`],
      e: { [`s20>s${end + 3}`]: [{ text: 'Ferry' }] },
      l: { [`s20>s${end + 3}`]: 'n1' },
      d: 0,
      u: 0,
    };
    localStorage.setItem('speyside-itinerary-v1', JSON.stringify(blob));
    const fresh = await reloadStore();
    const { deriveSegments } = await import('./lib/itinerary');
    const { stops } = fresh.getState();
    expect(stops.map(s => [s.name, s.trailIdx])).toEqual([
      ['X', 20],
      ['Old end', end],
    ]);
    // its saved choices follow the stop to its new id
    const day = `s20>s${end}`;
    expect(fresh.getState().skipped).toEqual(new Set([day]));
    expect(fresh.getState().extras).toEqual({ [day]: [{ text: 'Ferry' }] });
    expect(fresh.getState().lunch).toEqual({ [day]: 'n1' });
    expect(fresh.getState().restAt).toEqual({ s20: 1 });
    // the day's climb reads every trail point it spans: this threw on the stale index
    expect(deriveSegments(stops, new Set())[0].gainM).toBeGreaterThan(0);
  });

  it('falls back to defaults on a corrupt hash', async () => {
    history.replaceState(null, '', '#i=%%%not-base64%%%');
    const fresh = await reloadStore();
    expect(fresh.getState().stops).toHaveLength(7);
  });

  it('ignores a hash with fewer than two stops', async () => {
    const blob = { s: [[10, 'A', 'town']], r: {}, k: [], e: {}, d: 0, u: 0 };
    history.replaceState(null, '', `#i=${b64encode(blob)}`);
    const fresh = await reloadStore();
    expect(fresh.getState().stops).toHaveLength(7);
  });
});

describe('setTrek', () => {
  const GGW_DEFAULTS = [
    'Fort William',
    'Gairlochy',
    'South Laggan',
    'Fort Augustus',
    'Invermoriston',
    'Drumnadrochit',
    'Inverness',
  ];

  it('switches to Great Glen Way defaults and back without losing the saved plan', () => {
    const speysideStops = S().stops.map(s => s.name);
    S().setRestDays(S().stops[1].id, 2);

    S().setTrek('great-glen-way');
    expect(S().trek).toBe('great-glen-way');
    expect(S().stops.map(s => s.name)).toEqual(GGW_DEFAULTS);
    expect(S().restAt).toEqual({});
    expect(S().selected).toBeNull();

    S().setTrek('speyside');
    expect(S().stops.map(s => s.name)).toEqual(speysideStops);
    expect(S().restAt[S().stops[1].id]).toBe(2);
  });

  it('opens a trek in its default units, and a saved plan in the units it was saved with', () => {
    expect(S().imperial).toBe(true); // every trek defaults to miles
    S().setImperial(false);
    S().setTrek('camino-ingles');
    expect(S().imperial).toBe(true); // a trek not planned yet opens in its default, not the last trek's km
    S().setTrek('speyside');
    expect(S().imperial).toBe(false); // its saved plan keeps km
    S().setTrek('camino-ingles');
    expect(S().imperial).toBe(true);
  });

  it('restores the last-viewed trek on a fresh load', async () => {
    S().setTrek('great-glen-way');
    S().setRestDays(S().stops[1].id, 1);
    vi.advanceTimersByTime(300);
    const fresh = await reloadStore();
    expect(fresh.getState().trek).toBe('great-glen-way');
    expect(fresh.getState().restAt[fresh.getState().stops[1].id]).toBe(1);
  });

  it('honours the trek id in a shared link', async () => {
    const blob = {
      t: 'great-glen-way',
      s: [
        [0, 'FW', 'town'],
        [4400, 'INV', 'town'],
      ],
      r: {},
      k: [],
      e: {},
      d: 0,
      u: 1,
    };
    history.replaceState(null, '', `#i=${b64encode(blob)}`);
    const fresh = await reloadStore();
    expect(fresh.getState().trek).toBe('great-glen-way');
    expect(fresh.getState().stops.map(s => s.name)).toEqual(['FW', 'INV']);
  });

  describe('first-time downloads', () => {
    /**
     * Fresh store with only Speyside loaded (as on a page load) whose trek
     * downloads wait until the test resolves or rejects them.
     */
    const gatedStore = async () => {
      vi.resetModules();
      const downloads: { id: string; resolve: () => void; reject: () => void }[] = [];
      vi.doMock('./lib/treks', async () => {
        const real = await vi.importActual<typeof import('./lib/treks')>('./lib/treks');
        return {
          ...real,
          loadTrekData: (id: string) =>
            new Promise<void>((resolve, reject) =>
              downloads.push({ id, resolve, reject: () => reject(new Error('offline')) }),
            ).then(() => real.loadTrekData(id)),
        };
      });
      const real = await vi.importActual<typeof import('./lib/treks')>('./lib/treks');
      await real.loadTrekData('speyside');
      const store = (await import('./store')).usePlanner;
      return { G: () => store.getState(), downloads };
    };

    afterEach(() => {
      vi.doUnmock('./lib/treks');
    });

    it('stays on the open trek until the new one downloads, then switches', async () => {
      const { G, downloads } = await gatedStore();
      const done = G().setTrek('great-glen-way');
      expect(downloads.map(d => d.id)).toEqual(['great-glen-way']);
      expect(G().trek).toBe('speyside');
      expect(G().pendingTrek).toBe('great-glen-way');
      downloads[0].resolve();
      await done;
      expect(G().trek).toBe('great-glen-way');
      expect(G().pendingTrek).toBeNull();
      expect(G().stops.map(s => s.name)).toEqual(GGW_DEFAULTS);
      expect(G().trekError).toBeNull();
    });

    it('lets the last pick win: going back to the open trek cancels a pending download', async () => {
      const { G, downloads } = await gatedStore();
      const first = G().setTrek('great-glen-way');
      await G().setTrek('speyside');
      expect(G().pendingTrek).toBeNull();
      downloads[0].resolve();
      await first;
      expect(G().trek).toBe('speyside');
    });

    it('reports nothing when a cancelled pick fails later', async () => {
      const { G, downloads } = await gatedStore();
      const cancelled = G().setTrek('great-glen-way');
      await G().setTrek('speyside');
      downloads[0].reject();
      await cancelled;
      expect(G().trek).toBe('speyside');
      expect(G().trekError).toBeNull();
    });

    it('reports a failed download, keeps the plan open, and switches on retry', async () => {
      const { G, downloads } = await gatedStore();
      G().setRestDays(G().stops[1].id, 2);
      const failed = G().setTrek('great-glen-way');
      downloads[0].reject();
      await failed;
      expect(G().trek).toBe('speyside');
      expect(G().trekError).toBe('great-glen-way');
      expect(G().pendingTrek).toBeNull();
      expect(G().restAt[G().stops[1].id]).toBe(2);

      const retry = G().setTrek('great-glen-way');
      expect(G().trekError).toBeNull();
      expect(downloads).toHaveLength(2);
      downloads[1].resolve();
      await retry;
      expect(G().trek).toBe('great-glen-way');
      expect(G().stops.map(s => s.name)).toEqual(GGW_DEFAULTS);
    });
  });

  it('opens the trek decided at startup even if another tab changes it mid-download', async () => {
    localStorage.setItem('inn-to-inn-trek', 'speyside');
    vi.resetModules();
    const { startupRequest } = await import('./lib/share');
    const { loadTrekData } = await import('./lib/treks');
    await loadTrekData(startupRequest().trek); // as main.tsx does
    localStorage.setItem('inn-to-inn-trek', 'great-glen-way'); // the other tab
    const fresh = (await import('./store')).usePlanner;
    expect(fresh.getState().trek).toBe('speyside');
    expect(fresh.getState().stops).toHaveLength(7);
  });

  it('ignores an unknown trek id', () => {
    const names = S().stops.map(s => s.name);
    S().setTrek('nope' as never);
    expect(S().trek).toBe('speyside');
    expect(S().stops.map(s => s.name)).toEqual(names);
  });
});

describe('reset', () => {
  it('restores the default itinerary', () => {
    S().toggleDirection();
    S().setRestDays(S().stops[1].id, 5);
    S().reset();
    expect(S().stops).toHaveLength(7);
    expect(S().restAt).toEqual({});
    expect(S().skipped.size).toBe(0);
    expect(S().reversed).toBe(false);
    expect(S().selected).toBeNull();
  });
});

describe('trail data sanity used by store', () => {
  it('has enough points for stop ids used in tests', () => {
    expect(TRAIL.length).toBeGreaterThan(1000);
  });
});

describe('route variants', () => {
  // a fixture trek: main line a -> b -> c (10 km each, points 1 km apart going
  // north), and a "high" variant that swaps out b for a 12 km detour to the east
  const km = 0.009; // degrees of latitude per km
  const pts = (n: number, lat0: number, lon = 0) =>
    Array.from({ length: n + 1 }, (_, i) => ({ lat: lat0 + i * km, lon, ele: 0, cumDistKm: i }));
  const high = [
    { lat: 10 * km, lon: 0, ele: 0, cumDistKm: 0 },
    ...pts(10, 10.5 * km, 0.05).slice(0, 10).map((p, i) => ({ ...p, cumDistKm: i + 1 })),
    { lat: 20 * km, lon: 0, ele: 0, cumDistKm: 12 },
  ];
  const town = (id: string, name: string, seg: string, segIdx: number, lat: number, lon = 0) => ({
    id,
    name,
    kind: 'town' as const,
    subtype: 'village',
    lat,
    lon,
    seg,
    segIdx,
    distToTrailM: 0,
  });

  const fixture: Trek = {
      id: 'fixture',
      name: 'Fixture Way',
      region: 'Fixtures',
      tagline: 'A test trail',
      emblem: 'thistle',
      accent: '#2E4B3C',
      country: ['GB'],
      language: 'en',
      units: 'metric',
      from: 'Start',
      to: 'End',
      direction: { forward: 'North', reverse: 'South' },
      defaultStops: ['Start', 'Junction', 'Middle', 'End'],
      routes: [{ id: 'main', name: 'Fixture Way', relation: 1, start: { lat: 0, lon: 0 } }],
      variants: [
        { id: 'high', name: 'High Route', relation: 2 },
        { id: 'low', name: 'Low Route', relation: 3 },
      ],
      lodging: ['hotel'],
      poiKinds: ['town', 'accommodation', 'food'],
      network: {
        segments: { a: pts(10, 0), b: pts(10, 10 * km), c: pts(10, 20 * km), high, low: pts(10, 10 * km, -0.01) },
        routes: [{ id: 'main', name: 'Fixture Way', path: ['a', 'b', 'c'] }],
        variants: [
          { id: 'high', name: 'High Route', route: 'main', replaces: ['b'], path: ['high'] },
          // a second way round the same stretch
          { id: 'low', name: 'Low Route', route: 'main', replaces: ['b'], path: ['low'] },
        ],
      },
      pois: [
        town('start', 'Start', 'a', 0, 0),
        town('junction', 'Junction', 'a', 10, 10 * km),
        town('middle', 'Middle', 'b', 5, 15 * km),
        town('hill', 'Hill Village', 'high', 6, 15.5 * km, 0.05),
        town('end', 'End', 'c', 10, 30 * km),
        // an inn between the main line and the high route, near both Middle and Hill Village
        {
          id: 'inn',
          name: 'Ridge Inn',
          kind: 'accommodation' as const,
          subtype: 'hotel',
          lat: 15 * km,
          lon: 0.02,
          seg: 'b',
          segIdx: 5,
          distToTrailM: 1200,
          alt: [{ seg: 'high', segIdx: 6, distToTrailM: 1500 }],
        },
      ],
  };

  beforeAll(() => registerTrek(fixture));

  afterAll(() => {
    S().setTrek('speyside');
  });

  it('keeps stops on shared segments and moves a swapped-out stop onto the variant', () => {
    S().setTrek('fixture');
    S().reset();
    expect(S().stops.map(s => [s.name, s.trailIdx])).toEqual([
      ['Start', 0],
      ['Junction', 10],
      ['Middle', 15],
      ['End', 30],
    ]);
    const endId = S().stops[3].id;
    S().setRestDays(S().stops[1].id, 1); // a rest day at the junction

    S().toggleVariant('high');
    expect(S().variants).toEqual(['high']);
    // the variant's 12 points replace b's 11, so End moves from index 30 to 31;
    // Middle sat halfway along b, and the town nearest halfway along the variant is Hill Village
    expect(S().stops.map(s => [s.name, s.trailIdx])).toEqual([
      ['Start', 0],
      ['Junction', 10],
      ['Hill Village', 16],
      ['End', 31],
    ]);
    expect(S().stops[3].id).not.toBe(endId);
    expect(S().restAt[S().stops[1].id]).toBe(1);

    S().toggleVariant('high');
    expect(S().variants).toEqual([]);
    expect(S().stops.map(s => s.name)).toEqual(['Start', 'Junction', 'Middle', 'End']);
    expect(S().stops.at(-1)!.trailIdx).toBe(30);
  });

  it('keeps the hotel of a moved stop when it is still close to the new stop', () => {
    S().setTrek('fixture');
    S().reset();
    S().setLodging(S().stops[2].id, 'inn'); // Middle
    S().toggleVariant('high');
    expect(S().stops[2]).toMatchObject({ name: 'Hill Village', lodgingId: 'inn' });
    // the low route passes nowhere near the inn, so the choice goes
    S().toggleVariant('low');
    expect(S().stops[2].lodgingId).toBeUndefined();
  });

  it('swaps out an active variant when another over the same stretch is chosen', () => {
    S().setTrek('fixture');
    S().reset();
    S().toggleVariant('high');
    S().toggleVariant('low');
    expect(S().variants).toEqual(['low']);
    S().toggleVariant('high');
    expect(S().variants).toEqual(['high']);
  });

  it('round-trips the chosen variants through the share link', async () => {
    S().setTrek('fixture');
    S().reset();
    S().toggleVariant('high');
    vi.advanceTimersByTime(300);
    const fresh = (await reloadStore(fixture)).getState();
    expect(fresh.trek).toBe('fixture');
    expect(fresh.variants).toEqual(['high']);
    expect(fresh.stops.map(s => s.name)).toEqual(['Start', 'Junction', 'Hill Village', 'End']);
  });
});
