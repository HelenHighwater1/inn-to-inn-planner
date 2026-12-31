import { afterEach, describe, expect, it, vi } from 'vitest';

const googleScripts = () => document.head.querySelectorAll('script[src*="maps.googleapis.com"]');

describe('googleCard', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    googleScripts().forEach(s => s.remove());
  });

  it('leaves popups as they were without a browser key, loading nothing from Google', async () => {
    vi.resetModules();
    vi.stubEnv('VITE_GOOGLE_MAPS_API_KEY', '');
    const { googleCard } = await import('./google');
    expect(googleCard({ name: 'The Mash Tun', googlePlaceId: 'ChIJabc' })).toBeNull();
    expect(googleScripts()).toHaveLength(0);
  });

  it('with a key, shows the card only for a matched place and loads Google once', async () => {
    vi.resetModules();
    vi.stubEnv('VITE_GOOGLE_MAPS_API_KEY', 'test-key');
    const { googleCard } = await import('./google');
    expect(googleCard({ name: 'Unmatched Café' })).toBeNull();

    const card = googleCard({ name: 'The Mash Tun', googlePlaceId: 'ChIJabc' })!;
    googleCard({ name: 'Craigellachie Hotel', googlePlaceId: 'ChIJdef' });
    expect(card.querySelector('gmp-place-details-place-request')?.getAttribute('place')).toBe('ChIJabc');
    const link = new URL(card.querySelector('a')!.href);
    expect(link.searchParams.get('query_place_id')).toBe('ChIJabc');
    expect(googleScripts()).toHaveLength(1);
  });

  it('tries the places library again on the next card after it failed to load', async () => {
    vi.resetModules();
    vi.stubEnv('VITE_GOOGLE_MAPS_API_KEY', 'test-key');
    const { googleCard } = await import('./google');
    const importLibrary = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({});
    const w = window as unknown as Record<string, unknown>;
    w.google = { maps: { importLibrary } };

    const first = document.body.appendChild(googleCard({ name: 'The Mash Tun', googlePlaceId: 'ChIJabc' })!);
    (w.__innToInnGoogleReady as () => void)(); // the script has loaded
    await vi.waitFor(() => expect(first.isConnected).toBe(false));

    const second = document.body.appendChild(googleCard({ name: 'Craigellachie Hotel', googlePlaceId: 'ChIJdef' })!);
    await vi.waitFor(() => expect(importLibrary).toHaveBeenCalledTimes(2));
    await Promise.resolve();
    expect(second.isConnected).toBe(true);
    expect(googleScripts()).toHaveLength(1); // the script itself loaded, so it isn't added again
    second.remove();
    delete w.google;
  });
});
