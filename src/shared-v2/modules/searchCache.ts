// Playback search result cache -- SRS FR-7.8.8 (v2.96, src/shared-v2/ only).
//
// Re-opening a month or a day the user already looked at re-sent the same
// recording.cgi requests (calendarsearch, overlapped, timeline) every time.
// This keeps successful replies for a short while, keyed by everything the
// request depends on, so going back to them costs no round trip -- and no
// extra digest-auth challenge either (see MEMORY.md's FR-7.8.4/FR-7.8.5 race).
//
// Freshness: a camera keeps recording, so a range that reaches into the
// present can change at any moment. Such entries live LIVE_TTL_MS; ranges
// wholly in the past live PAST_TTL_MS. Ranges relative to "now" (the 1H..1Y
// presets) are never looked up here: their key would never repeat.
//
// Invalidation: device.ts's initSunapiManager() clears everything (any host/
// port/protocol/credential change or reconnect goes through it); the key
// also carries the device address and channel.

const LIVE_TTL_MS = 30_000;
const PAST_TTL_MS = 10 * 60_000;
const MAX_ENTRIES = 64;

interface CacheEntry {
  value: unknown;
  expiresAt: number;
}

// Map keeps insertion order; a hit is re-inserted, so the first key is the
// least recently used one.
const cache = new Map<string, CacheEntry>();

/** `fetcher()`'s reply for `key`, from the cache while still fresh.
 *  `rangeEndMs` is the end of the requested time range: in the future (or
 *  now) means the reply can still change, so it gets the short TTL. Only
 *  replies that resolve to a value are stored; a rejection is passed through
 *  and nothing is cached. */
export function cachedSearch<T>(key: string, rangeEndMs: number, fetcher: () => Promise<T>): Promise<T> {
  const now = Date.now();
  const hit = cache.get(key);
  if (hit !== undefined) {
    cache.delete(key);
    if (hit.expiresAt > now) {
      cache.set(key, hit);
      return Promise.resolve(hit.value as T);
    }
  }
  return fetcher().then((value) => {
    if (value !== undefined && value !== null) {
      const ttl = rangeEndMs < Date.now() ? PAST_TTL_MS : LIVE_TTL_MS;
      cache.set(key, { value, expiresAt: Date.now() + ttl });
      while (cache.size > MAX_ENTRIES) {
        cache.delete(cache.keys().next().value as string);
      }
    }
    return value;
  });
}

export function clearSearchCache(): void {
  cache.clear();
}

/** Device address + channel prefix shared by every key. */
export function searchCacheKey(player: any, channel: number, ...parts: unknown[]): string {
  return [player?.hostname, player?.port, player?.device, channel, ...parts].map((part) => String(part)).join('|');
}
