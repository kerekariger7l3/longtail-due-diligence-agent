// CoinGecko API client.
// - Works WITHOUT a key on the free public API (api.coingecko.com/api/v3):
//   /simple/price, /coins/{id}, /coins/{id}/market_chart, /coins/{id}/ohlc,
//   /coins/solana/contract/{address}, /search, /coins/markets,
//   /coins/categories/list. Verified live 2026-12-07.
// - The /onchain/* endpoints (token info, pools, top holders, megafilter)
//   return HTTP 401 without a key. When COINGECKO_API_KEY is set we send it
//   as x-cg-demo-api-key first; on a 401 we retry once as a Pro key
//   (x-cg-pro-api-key on pro-api.coingecko.com), because the Analyst key
//   emailed for the hackathon may be either kind. The working mode is cached.
// - Every response is cached (see lib/cache.js) to stay inside rate limits.
import { get, set } from './cache.js';

const DEMO_HOST = 'https://api.coingecko.com/api/v3';
const PRO_HOST = 'https://pro-api.coingecko.com/api/v3';

const API_KEY = (process.env.COINGECKO_API_KEY || '').trim();
let keyMode = API_KEY ? 'demo' : 'none'; // 'demo' | 'pro' | 'none'
let keyModeProbed = false;

function headersFor(mode) {
  const h = { accept: 'application/json' };
  if (mode === 'demo' && API_KEY) h['x-cg-demo-api-key'] = API_KEY;
  if (mode === 'pro' && API_KEY) h['x-cg-pro-api-key'] = API_KEY;
  return h;
}

function hostFor(mode) {
  return mode === 'pro' ? PRO_HOST : DEMO_HOST;
}

async function rawGet(path) {
  // Free endpoints first: try without a key header when we have no key,
  // otherwise demo mode. On 401 with a key, flip to pro mode once.
  const attempts = keyMode === 'none' ? ['none'] : [keyMode, keyMode === 'demo' ? 'pro' : 'demo'];
  let last = null;
  for (const mode of attempts) {
    const res = await fetch(hostFor(mode) + path, { headers: headersFor(mode) });
    last = res;
    if (res.status === 401 && API_KEY && !keyModeProbed) {
      keyModeProbed = true;
      keyMode = mode === 'demo' ? 'pro' : 'demo';
      continue;
    }
    break;
  }
  return last;
}

export function hasApiKey() {
  return Boolean(API_KEY);
}

export function apiKeyMode() {
  if (!API_KEY) return 'free';
  return keyModeProbed ? keyMode : 'demo (unprobed)';
}

// GET a JSON endpoint, cached for ttlMs (successes only — failures are never
// cached, so a rate-limit error does not poison later calls). Returns
// { ok, status, data }. A 404 becomes { ok: false, status: 404, data } so
// callers can distinguish "coin not found" from a transport failure.
// On HTTP 429 we wait for Retry-After (capped at 30s) and retry once.
export async function cgGet(path, ttlMs = 120_000) {
  const hit = get(`cg:${path}`);
  if (hit !== null && hit !== undefined) return hit;
  const result = await fetchOnce(path);
  if (result.ok) set(`cg:${path}`, result, ttlMs);
  return result;
}

async function fetchOnce(path) {
  let res;
  try {
    res = await rawGet(path);
  } catch (err) {
    return { ok: false, status: 0, data: null, error: `network error: ${err.message}` };
  }
  if (res.status === 429) {
    const waitMs = Math.min(30_000, Math.max(1000, Number(res.headers.get('retry-after') || 10) * 1000));
    await new Promise((r) => setTimeout(r, waitMs));
    try {
      res = await rawGet(path);
    } catch (err) {
      return { ok: false, status: 0, data: null, error: `network error: ${err.message}` };
    }
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    const msg = data?.status?.error_message || data?.error || `HTTP ${res.status}`;
    return { ok: false, status: res.status, data, error: msg };
  }
  return { ok: true, status: res.status, data };
}

export const cg = {
  ping: () => cgGet('/ping', 60_000),
  // Resolve a ticker/name to CoinGecko coins.
  search: (q) => cgGet(`/search?query=${encodeURIComponent(q)}`, 300_000),
  // Coin by Solana contract address (works keyless for listed tokens).
  coinByContract: (address) =>
    cgGet(`/coins/solana/contract/${encodeURIComponent(address)}`, 300_000),
  // Full coin record with market data.
  coin: (id) =>
    cgGet(
      `/coins/${encodeURIComponent(id)}?localization=false&tickers=false&market_data=true&community_data=false&developer_data=false`,
      120_000,
    ),
  marketChart: (id, days = 7) =>
    cgGet(`/coins/${encodeURIComponent(id)}/market_chart?vs_currency=usd&days=${days}`, 120_000),
  ohlc: (id, days = 7) =>
    cgGet(`/coins/${encodeURIComponent(id)}/ohlc?vs_currency=usd&days=${days}`, 300_000),
  marketsByCategory: (categoryId, perPage = 5) =>
    cgGet(
      `/coins/markets?vs_currency=usd&category=${encodeURIComponent(categoryId)}&order=market_cap_desc&per_page=${perPage}&page=1&sparkline=false`,
      300_000,
    ),
  // --- Onchain endpoints: need an API key (401 without one). ---
  onchainToken: (address) =>
    cgGet(`/onchain/networks/solana/tokens/${encodeURIComponent(address)}`, 120_000),
  onchainTokenInfo: (address) =>
    cgGet(`/onchain/networks/solana/tokens/${encodeURIComponent(address)}/info`, 300_000),
  onchainTokenPools: (address) =>
    cgGet(`/onchain/networks/solana/tokens/${encodeURIComponent(address)}/pools`, 120_000),
  onchainTopHolders: (address) =>
    cgGet(`/onchain/networks/solana/tokens/${encodeURIComponent(address)}/top_holders`, 120_000),
  onchainNewPools: () =>
    cgGet('/onchain/networks/solana/pools/megafilter?include=base_token%2Cquote_token&filter=pool_created_at_gt_24h', 120_000),
};
