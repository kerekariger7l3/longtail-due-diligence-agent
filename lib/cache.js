// Tiny in-memory TTL cache. Keeps the demo inside CoinGecko's free-tier
// rate limits (roughly 5-30 calls/minute without a key) by never fetching
// the same resource twice within its TTL.
const store = new Map();

export function get(key) {
  const hit = store.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    store.delete(key);
    return null;
  }
  return hit.value;
}

export function set(key, value, ttlMs) {
  store.set(key, { value, expiresAt: Date.now() + ttlMs });
  // Keep the cache bounded: drop the oldest entry past 500 keys.
  if (store.size > 500) {
    const oldest = store.keys().next().value;
    store.delete(oldest);
  }
}

export async function cached(key, ttlMs, loader) {
  const hit = get(key);
  if (hit !== null && hit !== undefined) return hit;
  const value = await loader();
  set(key, value, ttlMs);
  return value;
}
