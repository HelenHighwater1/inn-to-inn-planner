import { afterEach, describe, expect, it, vi } from 'vitest';

describe('loadTrekData', () => {
  afterEach(() => {
    vi.doUnmock('../data/great-glen-way/pois.json');
  });

  it('retries a trek whose data import failed, and then succeeds', async () => {
    // fresh modules have no trek data loaded, as on a page load
    vi.resetModules();
    vi.doMock('../data/great-glen-way/pois.json', () => {
      throw new Error('offline');
    });
    const { isTrekLoaded, loadTrekData } = await import('./treks');

    await expect(loadTrekData('great-glen-way')).rejects.toThrow();
    expect(isTrekLoaded('great-glen-way')).toBe(false);

    vi.doUnmock('../data/great-glen-way/pois.json');
    const trek = await loadTrekData('great-glen-way');
    expect(isTrekLoaded('great-glen-way')).toBe(true);
    expect(trek.network.segments.main.length).toBeGreaterThan(1000);
    expect(trek.pois.length).toBeGreaterThan(0);
  });
});

describe('openPois', () => {
  it('hides a temporarily closed POI until its closedUntil date, then shows it again', async () => {
    const { openPois } = await import('./treks');
    const pois = [{ id: 'open' }, { id: 'closed', closedUntil: '2027-02-05' }];
    expect(openPois(pois, new Date(2027, 1, 4, 23, 59)).map(p => p.id)).toEqual(['open']);
    expect(openPois(pois, new Date(2027, 1, 5, 0, 1)).map(p => p.id)).toEqual(['open', 'closed']);
    expect(openPois(pois, new Date(2027, 11, 1)).map(p => p.id)).toEqual(['open', 'closed']);
  });
});

describe('a trek config without generated data', () => {
  it('rejects with a message naming the fetch scripts instead of crashing', async () => {
    vi.resetModules();
    const { loadTrekData, TREKS } = await import('./treks');
    // a config id with no src/data/<id>/ folder, as when a config lands before its data
    TREKS['new-trail'] = { ...TREKS.speyside, id: 'new-trail' };
    await expect(loadTrekData('new-trail')).rejects.toThrow(/no generated data.*fetch-trail/);
  });
});

describe('trek configs', () => {
  it('give every trek a picker region, tagline, accent color, and an emblem file that exists', async () => {
    const { emblemUrl, TREK_LIST } = await import('./treks');
    for (const t of TREK_LIST) {
      expect(t.region, t.id).toBeTruthy();
      expect(t.tagline, t.id).toBeTruthy();
      expect(t.accent, t.id).toMatch(/^#[0-9a-f]{6}$/i);
      expect(emblemUrl(t), `${t.id}: treks/emblems/${t.emblem}.svg`).toBeTruthy();
    }
  });
});
