import { describe, expect, it } from 'vitest';
import { fetchWikiJson } from './wiki-fetch.mjs';

/** A fetch that answers with the given responses in turn: a status, or a JSON body. */
const scripted = answers => {
  const calls = [];
  const fetch = async url => {
    calls.push(url);
    const a = answers[Math.min(calls.length - 1, answers.length - 1)];
    if (a instanceof Error) throw a;
    const { status = 200, body = {}, retryAfter } = a;
    return {
      ok: status < 400,
      status,
      headers: { get: k => (k === 'retry-after' && retryAfter ? String(retryAfter) : null) },
      json: async () => body,
    };
  };
  return { fetch, calls };
};

describe('fetchWikiJson', () => {
  it('retries a throttled request, honouring Retry-After, and returns the answer', async () => {
    const waits = [];
    const { fetch, calls } = scripted([{ status: 429, retryAfter: 7 }, { status: 503 }, { body: { query: { pages: {} } } }]);
    const body = await fetchWikiJson('https://en.wikipedia.org/w/api.php?x', { fetch, sleep: async ms => waits.push(ms) });
    expect(body).toEqual({ query: { pages: {} } });
    expect(calls).toHaveLength(3);
    expect(waits).toEqual([7000, 4000]); // the server's 7 s, then the second backoff step
  });

  it('waits until a Retry-After given as an HTTP date', async () => {
    const waits = [];
    const { fetch } = scripted([{ status: 429, retryAfter: 'Thu, 31 Dec 2026 17:00:30 GMT' }, { body: { ok: 1 } }]);
    const now = () => Date.parse('2026-12-31T17:00:00Z');
    await fetchWikiJson('u', { fetch, sleep: async ms => waits.push(ms), now });
    expect(waits).toEqual([30000]);
  });

  it('treats an API error body or a network failure as a failed attempt', async () => {
    const { fetch } = scripted([
      { body: { error: { code: 'ratelimited', info: 'slow down' } } },
      new Error('socket hang up'),
      { body: { entities: { Q1: {} } } },
    ]);
    await expect(fetchWikiJson('u', { fetch, sleep: async () => {} })).resolves.toEqual({ entities: { Q1: {} } });
  });

  it('throws with the URL and last problem once every attempt fails', async () => {
    const { fetch, calls } = scripted([{ status: 429 }, { body: { error: { code: 'ratelimited' } } }]);
    await expect(fetchWikiJson('https://www.wikidata.org/w/api.php?ids=Q1', { fetch, sleep: async () => {}, attempts: 3 })).rejects.toThrow(
      /wikidata\.org.*failed 3 times \(last: API error ratelimited\)/,
    );
    expect(calls).toHaveLength(3);
  });
});
