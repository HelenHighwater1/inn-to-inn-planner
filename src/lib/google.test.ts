import { afterEach, describe, expect, it, vi } from 'vitest';

const googleScripts = () => document.head.querySelectorAll('script[src*="maps.googleapis.com"]');

describe('googleCard', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    googleScripts().forEach(s => s.remove());
  });

  it('without a browser key, links a matched place to Google Maps, loading nothing from Google', async () => {
    vi.resetModules();
    vi.stubEnv('VITE_GOOGLE_MAPS_API_KEY', '');
    const { googleCard } = await import('./google');
    expect(googleCard({ name: 'Unmatched Café' })).toBeNull();
    const link = googleCard({ name: 'The Mash Tun', googlePlaceId: 'ChIJabc' }) as HTMLAnchorElement;
    expect(new URL(link.href).searchParams.get('query_place_id')).toBe('ChIJabc');
    expect(googleScripts()).toHaveLength(0);
  });

  it('with a key, shows the card without our own Maps link and loads Google once', async () => {
    vi.resetModules();
    vi.stubEnv('VITE_GOOGLE_MAPS_API_KEY', 'test-key');
    const { googleCard } = await import('./google');
    expect(googleCard({ name: 'Unmatched Café' })).toBeNull();

    const card = googleCard({ name: 'The Mash Tun', googlePlaceId: 'ChIJabc' })!;
    googleCard({ name: 'Craigellachie Hotel', googlePlaceId: 'ChIJdef' });
    expect(card.querySelector('gmp-place-details-place-request')?.getAttribute('place')).toBe('ChIJabc');
    expect(card.querySelector('a')).toBeNull(); // the card's own "Open in Maps" button covers it
    expect(googleScripts()).toHaveLength(1);
  });

  it('puts the Maps link in place of a card that fails', async () => {
    vi.resetModules();
    vi.stubEnv('VITE_GOOGLE_MAPS_API_KEY', 'test-key');
    const { googleCard } = await import('./google');
    const onFallBack = vi.fn();
    const card = document.body.appendChild(googleCard({ name: 'The Mash Tun', googlePlaceId: 'ChIJstale' }, onFallBack)!);
    card.querySelector('gmp-place-details')!.dispatchEvent(new Event('gmp-requesterror'));
    expect(onFallBack).toHaveBeenCalledOnce(); // so the popup can narrow to the link's width
    expect(card.querySelector('gmp-place-details')).toBeNull();
    expect(new URL(card.querySelector('a')!.href).searchParams.get('query_place_id')).toBe('ChIJstale');
    card.remove();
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
    await vi.waitFor(() => expect(first.querySelector('gmp-place-details')).toBeNull());
    expect(first.querySelector('a')).not.toBeNull(); // the link stands in for the card

    const second = document.body.appendChild(googleCard({ name: 'Craigellachie Hotel', googlePlaceId: 'ChIJdef' })!);
    await vi.waitFor(() => expect(importLibrary).toHaveBeenCalledTimes(2));
    await Promise.resolve();
    expect(second.querySelector('gmp-place-details')).not.toBeNull();
    first.remove();
    expect(googleScripts()).toHaveLength(1); // the script itself loaded, so it isn't added again
    second.remove();
    delete w.google;
  });
});
