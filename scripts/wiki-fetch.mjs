// JSON from the Wikimedia APIs (Wikidata, Wikipedia) for fetch-pois. They throttle
// bursts with 429s, 5xx pages, or an error body; a silently dropped answer means
// silently dropped photos, so retry with backoff and then fail the whole run.

const ATTEMPTS = 5;
const BASE_DELAY_MS = 2000;

const pause = ms => new Promise(r => setTimeout(r, ms));

/**
 * The parsed JSON at `url`. Retries a throttled or failed request, waiting for
 * the server's Retry-After when it sends one, else 2 s, 4 s, 8 s...; throws once
 * `attempts` requests have failed.
 */
export async function fetchWikiJson(url, { fetch = globalThis.fetch, sleep = pause, attempts = ATTEMPTS, headers } = {}) {
  let problem;
  for (let n = 1; n <= attempts; n++) {
    let retryAfterS = NaN;
    try {
      const res = await fetch(url, { headers });
      retryAfterS = Number(res.headers?.get?.('retry-after'));
      if (res.ok) {
        const body = await res.json();
        // the APIs report rate limits and outages as a 200 with an error object
        if (!body.error) return body;
        problem = `API error ${body.error.code ?? ''} ${body.error.info ?? ''}`.trim();
      } else problem = `HTTP ${res.status}`;
    } catch (e) {
      problem = e.message;
    }
    if (n < attempts) await sleep(Number.isFinite(retryAfterS) && retryAfterS > 0 ? retryAfterS * 1000 : BASE_DELAY_MS * 2 ** (n - 1));
  }
  throw new Error(`${url} failed ${attempts} times (last: ${problem}); rerun later rather than ship data with missing photos`);
}
