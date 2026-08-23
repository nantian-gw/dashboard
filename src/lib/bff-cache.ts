/**
 * BFF-layer in-memory TTL cache for controlplane/dataplane API aggregation.
 *
 * Caches GET responses for 5 seconds with simple FIFO eviction at 100 entries.
 * Reduces redundant upstream fetches during dashboard page loads where the
 * same aggregated views are requested by multiple components. Cache keys must
 * include an auth scope because controlplane responses can vary by caller.
 */

import { createHash } from "node:crypto";

interface CacheEntry {
  data: CachedResponse;
  expires: number;
}

export interface CachedResponse {
  body: string | null;
  status: number;
  headers: Record<string, string>;
}

const cache = new Map<string, CacheEntry>();
const DEFAULT_TTL = 5000; // 5 seconds
const MAX_ENTRIES = 100;

export function buildAuthCacheScope(
  ...tokens: Array<string | null | undefined>
): string {
  const hash = createHash("sha256");
  for (const token of tokens) {
    const normalized = token?.trim() ?? "";
    hash.update(String(normalized.length));
    hash.update(":");
    hash.update(normalized);
    hash.update("\0");
  }
  return hash.digest("hex");
}

export function getCached(key: string): CachedResponse | undefined {
  const entry = cache.get(key);
  if (!entry) return undefined;
  if (Date.now() > entry.expires) {
    cache.delete(key);
    return undefined;
  }
  return entry.data;
}

export function setCache(key: string, data: CachedResponse, ttl = DEFAULT_TTL): void {
  cache.set(key, { data, expires: Date.now() + ttl });
  // Simple FIFO: evict oldest-inserted entry when cache exceeds max size.
  if (cache.size > MAX_ENTRIES) {
    const firstKey = cache.keys().next().value;
    if (firstKey) cache.delete(firstKey);
  }
}

/**
 * Build a cache key from auth scope + pathname + search params.
 * Mutations (POST/PUT/PATCH/DELETE) should never call this.
 */
export function buildCacheKey(
  pathname: string,
  search: string,
  authScope: string
): string {
  const normalizedSearch =
    search && search.startsWith("?") ? search : search ? `?${search}` : "";
  const pathKey = `${pathname}${normalizedSearch}`;
  return `auth:${authScope}:${pathKey}`;
}
