// Google's Places UI Kit card in POI popups, for POIs with a googlePlaceId
// (scripts/google-place-ids.mjs). Google's terms allow this card next to a
// non-Google map; they don't allow showing Places data in our own markup.
// The browser key is VITE_GOOGLE_MAPS_API_KEY at build time; without one,
// popups stay as they were and nothing loads from Google.

const KEY: string | undefined = import.meta.env.VITE_GOOGLE_MAPS_API_KEY;

type GoogleWindow = Window & Record<string, unknown> & { google: { maps: { importLibrary(l: string): Promise<unknown> } } };

// each is cached while it works and cleared when it fails, so the next card retries
let script: Promise<void> | null = null;
let places: Promise<void> | null = null;

/** Add the Maps JavaScript API's script tag once. */
function loadScript(key: string): Promise<void> {
  script ??= new Promise<void>((resolve, reject) => {
    const callback = '__innToInnGoogleReady';
    (window as unknown as GoogleWindow)[callback] = () => resolve();
    const s = document.createElement('script');
    s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&v=weekly&loading=async&callback=${callback}`;
    s.async = true;
    s.onerror = () => {
      script = null;
      s.remove();
      reject(new Error('Google Maps did not load'));
    };
    document.head.appendChild(s);
  });
  return script;
}

/** Load the places library, which defines the card's elements, on the first card. */
function loadPlaces(key: string): Promise<void> {
  if (!places) {
    places = loadScript(key)
      .then(() => (window as unknown as GoogleWindow).google.maps.importLibrary('places'))
      .then(() => undefined);
    places.catch(() => (places = null));
  }
  return places;
}

/** A plain link to the place on Google Maps, for popups without the card. */
function mapsLink(name: string | null, placeId: string): HTMLAnchorElement {
  const link = document.createElement('a');
  const query = new URLSearchParams({ api: '1', query: name ?? 'place', query_place_id: placeId });
  link.href = `https://www.google.com/maps/search/?${query}`;
  link.target = '_blank';
  link.rel = 'noopener';
  link.className = 'poi-link';
  link.textContent = 'Open in Google Maps';
  return link;
}

/**
 * The Google card for a POI: photos, rating, type and opening hours with Google's
 * attribution; the card has its own "Open in Maps" button. Without a key, or when
 * the card fails, a link to the place on Google Maps stands in for it. Null when
 * the POI has no place ID. Each card shown is one billed UI Kit request.
 * `onFallBack` runs when a card that was shown gives way to the link.
 */
export function googleCard(
  poi: { name: string | null; googlePlaceId?: string },
  onFallBack?: () => void,
): HTMLElement | null {
  if (!poi.googlePlaceId) return null;
  const link = mapsLink(poi.name, poi.googlePlaceId);
  if (!KEY) return link;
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
  // a stale place ID, a refused key or no library: the link replaces the card
  const fallBack = () => {
    wrap.replaceChildren(link);
    onFallBack?.();
  };
  for (const e of ['gmp-error', 'gmp-requesterror']) details.addEventListener(e, fallBack);

  wrap.append(details);
  loadPlaces(KEY).catch(fallBack);
  return wrap;
}
