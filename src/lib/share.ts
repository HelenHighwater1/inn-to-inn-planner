import { DEFAULT_TREK, isTrekId, type TrekId } from './treks';

// Share-link and last-trek persistence that must be read before the store is
// created: main.tsx loads the requested trek's data first, then imports the app.

export const LS_TREK = 'inn-to-inn-trek'; // last-viewed trek

export function b64encode(o: object): string {
  return btoa(JSON.stringify(o)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}
export function b64decode(s: string): object {
  return JSON.parse(atob(s.replaceAll('-', '+').replaceAll('_', '/')));
}

/** The itinerary blob in a `#i=` share link, if the URL has a valid one. */
export function readHashBlob(): { t?: unknown } | null {
  try {
    const h = location.hash;
    return h.startsWith('#i=') ? (b64decode(h.slice(3)) as { t?: unknown }) : null;
  } catch {
    return null;
  }
}

/** The trek to open: the share link's, else the last viewed, else the default. */
export function requestedTrek(): TrekId {
  const blob = readHashBlob();
  // a share link without a trek id predates multi-trek support and is Speyside
  if (blob) return isTrekId(blob.t) ? blob.t : DEFAULT_TREK;
  let last: string | null = null;
  try {
    last = localStorage.getItem(LS_TREK);
  } catch {
    /* blocked storage — fall through to the default trek */
  }
  return isTrekId(last) ? last : DEFAULT_TREK;
}
