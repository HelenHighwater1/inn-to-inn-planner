// Google's Places UI Kit card in POI popups, for POIs with a googlePlaceId
// (scripts/google-place-ids.mjs). Google's terms allow this card next to a
// non-Google map; they don't allow showing Places data in our own markup.
// The browser key is VITE_GOOGLE_MAPS_API_KEY at build time; without one,
// popups stay as they were and nothing loads from Google.

const KEY: string | undefined = import.meta.env.VITE_GOOGLE_MAPS_API_KEY;

let loading: Promise<void> | null = null;

/** Load the Maps JavaScript API's places library once, on the first card. */
function loadPlaces(key: string): Promise<void> {
  loading ??= new Promise<void>((resolve, reject) => {
    const callback = '__innToInnGoogleReady';
    const w = window as unknown as Record<string, unknown> & { google: { maps: { importLibrary(l: string): Promise<unknown> } } };
    w[callback] = () => w.google.maps.importLibrary('places').then(() => resolve(), reject);
    const s = document.createElement('script');
    s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&v=weekly&loading=async&callback=${callback}`;
    s.async = true;
    s.onerror = () => {
      loading = null; // retry on the next card
      s.remove();
      reject(new Error('Google Maps did not load'));
    };
    document.head.appendChild(s);
  });
  return loading;
}

/**
 * The Google card for a POI: photos, rating, type and opening hours with Google's
 * attribution, plus a link to the place on Google Maps. Null when the POI has no
 * place ID or the site has no key. Each card shown is one billed UI Kit request.
 */
export function googleCard(poi: { name: string | null; googlePlaceId?: string }): HTMLElement | null {
  if (!poi.googlePlaceId || !KEY) return null;
  const wrap = document.createElement('div');
  wrap.className = 'google-card';

  const details = document.createElement('gmp-place-details');
  const request = document.createElement('gmp-place-details-place-request');
  request.setAttribute('place', poi.googlePlaceId);
  const media = document.createElement('gmp-place-media');
  media.setAttribute('lightbox-preferred', '');
  details.append(
    request,
    media,
    document.createElement('gmp-place-rating'),
    document.createElement('gmp-place-type'),
    document.createElement('gmp-place-opening-hours'),
    document.createElement('gmp-place-attribution'),
  );
  // a stale place ID or a refused key: drop the card, keep the rest of the popup
  for (const e of ['gmp-error', 'gmp-requesterror']) details.addEventListener(e, () => wrap.remove());

  const link = document.createElement('a');
  const query = new URLSearchParams({ api: '1', query: poi.name ?? 'place', query_place_id: poi.googlePlaceId });
  link.href = `https://www.google.com/maps/search/?${query}`;
  link.target = '_blank';
  link.rel = 'noopener';
  link.className = 'poi-link';
  link.textContent = 'Open in Google Maps';

  wrap.append(details, link);
  loadPlaces(KEY).catch(() => wrap.remove());
  return wrap;
}
