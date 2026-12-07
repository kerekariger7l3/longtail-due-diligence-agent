// Builds a due-diligence memo for one Solana token.
// Inputs: a ticker/name, a CoinGecko coin id, or a Solana contract address,
// plus an optional wallet address for a read-only exposure check.
// Every number in the memo carries a source link; anything we could not
// verify is labelled "not verified" instead of guessed. The verdict is a
// risk summary, never a buy/sell recommendation.
import { cg, hasApiKey, apiKeyMode } from './coingecko.js';
import { looksLikeAddress, walletTokenBalance } from './solana.js';

const COINGECKO_COIN_URL = (id) => `https://www.coingecko.com/en/coins/${id}`;
const fmtUsd = (n) =>
  n == null || !Number.isFinite(n)
    ? '—'
    : n >= 1
      ? '$' + n.toLocaleString('en-US', { maximumFractionDigits: 2 })
      : '$' + n.toPrecision(3);
const fmtPct = (n) =>
  n == null || !Number.isFinite(n) ? '—' : `${n >= 0 ? '+' : ''}${n.toFixed(1)}%`;
const fmtNum = (n) =>
  n == null || !Number.isFinite(n) ? '—' : n.toLocaleString('en-US', { maximumFractionDigits: 0 });

function slugifyCategory(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function volatilityFromPrices(prices) {
  // prices: [[ts, price], ...] from market_chart (hourly, 7 days).
  if (!prices || prices.length < 10) return null;
  const vals = prices.map((p) => p[1]).filter((v) => v > 0);
  if (vals.length < 10) return null;
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const rets = [];
  for (let i = 1; i < vals.length; i++) rets.push(vals[i] / vals[i - 1] - 1);
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const sd = Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / rets.length);
  return { rangePct: ((max - min) / min) * 100, dailyStdPct: sd * 100 * Math.sqrt(24), min, max };
}

async function resolveToken(input) {
  const q = input.trim();
  // 1) A Solana contract address: direct lookup (keyless, listed tokens).
  if (looksLikeAddress(q)) {
    const r = await cg.coinByContract(q);
    if (r.ok && r.data?.id) {
      return { coin: r.data, address: q, how: 'contract address' };
    }
    if (r.status === 429) {
      return { error: 'rate-limited', message: 'CoinGecko free-tier rate limit reached — wait about a minute and retry. (An API key raises the limit.)' };
    }
    if (r.status === 404) {
      return { error: 'not-listed', message: `No CoinGecko listing found for contract ${q}. Unlisted long-tail tokens need the CoinGecko Analyst key (onchain endpoints) to be checked.` };
    }
    return { error: 'api', message: `Contract lookup failed: ${r.error || 'HTTP ' + r.status}` };
  }
  // 2) Try the input directly as a CoinGecko id (lowercased). This catches
  // "usd-coin", "solana", "bonk" — the search endpoint does NOT match on id,
  // e.g. /search?query=usd-coin returns an empty list.
  const asId = q.toLowerCase();
  const direct = await cg.coin(asId);
  if (direct.ok && direct.data?.id) {
    return { coin: direct.data, address: direct.data?.platforms?.solana || null, how: 'CoinGecko id' };
  }
  // 3) Ticker/name via search.
  const search = await cg.search(q);
  if (!search.ok) {
    if (search.status === 429) return { error: 'rate-limited', message: 'CoinGecko free-tier rate limit reached — wait about a minute and retry. (An API key raises the limit.)' };
    return { error: 'api', message: `Search failed: ${search.error || 'HTTP ' + search.status}` };
  }
  const coins = search.data?.coins ?? [];
  const lower = q.toLowerCase();
  const exact = coins.find((c) => c.symbol?.toLowerCase() === lower || c.id?.toLowerCase() === lower);
  const pick = exact || coins[0];
  if (!pick) return { error: 'not-found', message: `No token matches "${q}". Try a ticker (e.g. BONK) or a Solana contract address.` };
  // Prefer the Solana version when the same ticker exists on several chains:
  // fetch the coin record and check its platforms.
  const full = await cg.coin(pick.id);
  if (!full.ok) return { error: 'api', message: `Could not load ${pick.id}: ${full.error || 'HTTP ' + full.status}` };
  return { coin: full.data, address: full.data?.platforms?.solana || null, how: exact ? 'ticker (exact match)' : 'search (best match)' };
}

async function fetchComparables(coin) {
  const cats = (coin.categories || []).filter(Boolean);
  // Prefer descriptive categories (meme, dog-themed…) over chain ecosystems:
  // peers from the same niche are far more informative than the biggest coins
  // that happen to share a chain.
  const ranked = [...cats].sort((a, b) => {
    const score = (c) => (/meme|dog|cat|frog/i.test(c) ? 0 : /ecosystem|chain|index|portfolio/i.test(c) ? 2 : 1);
    return score(a) - score(b);
  });
  const tried = new Set();
  for (const cat of ranked.slice(0, 4)) {
    const slug = slugifyCategory(cat);
    if (!slug || tried.has(slug)) continue;
    tried.add(slug);
    const r = await cg.marketsByCategory(slug, 100);
    if (!r.ok || !Array.isArray(r.data)) continue;
    const mcap = coin.market_data?.market_cap?.usd || 1;
    const peers = r.data
      .filter((p) => p.id !== coin.id && p.market_cap)
      .sort((a, b) => Math.abs(Math.log(a.market_cap / mcap)) - Math.abs(Math.log(b.market_cap / mcap)))
      .slice(0, 3);
    if (peers.length) {
      return {
        category: cat,
        peers: peers.map((p) => ({
          id: p.id,
          symbol: (p.symbol || '').toUpperCase(),
          name: p.name,
          priceUsd: p.current_price,
          marketCapUsd: p.market_cap,
          volume24hUsd: p.total_volume,
          change24hPct: p.price_change_percentage_24h,
          url: COINGECKO_COIN_URL(p.id),
        })),
      };
    }
  }
  return { category: null, peers: [] };
}

function onchainFields(data) {
  // Defensive parsing: the onchain payload shape varies by plan/endpoint.
  const d = data?.data ?? data ?? {};
  const a = d.attributes ?? d;
  const pick = (...names) => {
    for (const n of names) {
      const v = a[n];
      if (v !== undefined && v !== null && v !== '') return v;
    }
    return null;
  };
  return {
    priceUsd: pick('price_usd'),
    fdvUsd: pick('fdv_usd'),
    marketCapUsd: pick('market_cap_usd'),
    totalReserveUsd: pick('total_reserve_in_usd', 'reserve_in_usd'),
    volume24hUsd: pick('volume_usd_24h', 'volume_24h'),
    totalSupply: pick('total_supply'),
    mintAuthority: pick('mint_authority', 'mint_authority_address'),
    freezeAuthority: pick('freeze_authority', 'freeze_authority_address'),
  };
}

export async function buildMemo(input, wallet) {
  const startedAt = new Date().toISOString();
  const resolved = await resolveToken(input);
  if (resolved.error) {
    return { ok: false, error: resolved.error, message: resolved.message, mode: hasApiKey() ? 'analyst' : 'free', apiKeyMode: apiKeyMode(), generatedAt: startedAt };
  }
  let coin = resolved.coin;
  const id = coin.id;
  // The contract-lookup record sometimes omits market_data; fetch it then.
  if (!coin.market_data) {
    const full = await cg.coin(id);
    if (full.ok) coin = full.data;
  }
  const md = coin.market_data || {};
  const address = resolved.address || coin.platforms?.solana || null;

  const [chart, ohlc] = await Promise.all([
    cg.marketChart(id, 7),
    cg.ohlc(id, 7),
  ]);
  const vol = chart.ok ? volatilityFromPrices(chart.data?.prices) : null;

  // --- Onchain data (Analyst key only; 401 without one) ---
  let onchain = null;
  let onchainNote = null;
  if (address && hasApiKey()) {
    const [tok, pools, holders] = await Promise.all([
      cg.onchainToken(address),
      cg.onchainTokenPools(address),
      cg.onchainTopHolders(address),
    ]);
    const fields = tok.ok ? onchainFields(tok.data) : null;
    const poolList = pools.ok ? (pools.data?.data ?? pools.data ?? []) : [];
    const bestPool = Array.isArray(poolList)
      ? poolList
          .map((p) => p.attributes || p)
          .sort((a, b) => (b.reserve_in_usd || 0) - (a.reserve_in_usd || 0))[0] || null
      : null;
    const holderList = holders.ok ? (holders.data?.data ?? holders.data ?? []) : [];
    const topHolders = Array.isArray(holderList)
      ? holderList.map((h) => h.attributes || h).slice(0, 5)
      : [];
    onchain = {
      available: Boolean(fields),
      fields,
      bestPool: bestPool
        ? {
            name: bestPool.name || null,
            dex: bestPool.dex_id || bestPool.dex || null,
            reserveUsd: bestPool.reserve_in_usd ?? null,
            volume24hUsd: bestPool.volume_usd?.h24 ?? bestPool.volume_usd_24h ?? null,
            url: bestPool.pool_url || null,
          }
        : null,
      topHolders: topHolders.map((h) => ({
        address: h.address || h.wallet_address || null,
        pct: h.percentage ?? h.percent ?? null,
        balance: h.balance ?? null,
      })),
      errors: [tok, pools, holders].filter((r) => !r.ok).map((r) => r.error),
    };
    if (!tok.ok && tok.status === 401) onchainNote = 'Onchain endpoints rejected the API key (401).';
  } else if (address && !hasApiKey()) {
    onchainNote = 'Onchain data (pools, top holders, mint authority) needs a CoinGecko API key — set COINGECKO_API_KEY. Free tier covers price, market data, charts and contract lookup.';
  }

  // --- Wallet exposure (read-only, public Solana RPC) ---
  let walletCheck = null;
  if (wallet && looksLikeAddress(wallet) && address) {
    const bal = await walletTokenBalance(wallet, address, md.current_price?.usd ?? null);
    walletCheck = { wallet, mint: address, ...bal };
  } else if (wallet) {
    walletCheck = { wallet, error: 'Wallet address does not look like a Solana address.' };
  }

  const comparables = await fetchComparables(coin);

  // --- Flags: each is { level: 'red'|'amber'|'green'|'unknown', title, detail, source } ---
  const price = md.current_price?.usd ?? null;
  const mcap = md.market_cap?.usd ?? null;
  const vol24 = md.total_volume?.usd ?? null;
  const fdv = md.fully_diluted_valuation?.usd ?? null;
  const circ = md.circulating_supply ?? null;
  const total = md.total_supply ?? null;
  const maxSupply = md.max_supply ?? null;
  const chg24 = md.price_change_percentage_24h ?? null;
  const chg7 = md.price_change_percentage_7d ?? null;
  const athChg = md.ath_change_percentage?.usd ?? null;
  const ratioVolMcap = mcap && vol24 ? (vol24 / mcap) * 100 : null;

  const flags = [];
  const coinUrl = COINGECKO_COIN_URL(id);
  if (mcap != null) {
    flags.push(
      mcap < 1_000_000
        ? { level: 'red', title: 'Micro-cap', detail: `Market cap ${fmtUsd(mcap)} is under $1M — a small sell can move the price a lot.`, source: coinUrl }
        : mcap < 50_000_000
          ? { level: 'amber', title: 'Small cap', detail: `Market cap ${fmtUsd(mcap)} — thin order books are likely.`, source: coinUrl }
          : { level: 'green', title: 'Established size', detail: `Market cap ${fmtUsd(mcap)} puts it outside micro-cap territory.`, source: coinUrl },
    );
  }
  if (ratioVolMcap != null) {
    flags.push(
      ratioVolMcap < 2
        ? { level: 'red', title: 'Thin trading', detail: `24h volume is only ${ratioVolMcap.toFixed(2)}% of market cap (${fmtUsd(vol24)} vs ${fmtUsd(mcap)}) — exiting a position may be hard.`, source: coinUrl }
        : ratioVolMcap < 10
          ? { level: 'amber', title: 'Modest trading', detail: `24h volume is ${ratioVolMcap.toFixed(1)}% of market cap.`, source: coinUrl }
          : { level: 'green', title: 'Liquid trading', detail: `24h volume is ${ratioVolMcap.toFixed(1)}% of market cap (${fmtUsd(vol24)}).`, source: coinUrl },
    );
  }
  if (vol) {
    flags.push(
      vol.rangePct > 50
        ? { level: 'red', title: 'Very volatile', detail: `Price swung ${vol.rangePct.toFixed(0)}% between its 7-day high and low.`, source: coinUrl }
        : vol.rangePct > 25
          ? { level: 'amber', title: 'Volatile', detail: `Price swung ${vol.rangePct.toFixed(0)}% between its 7-day high and low.`, source: coinUrl }
          : { level: 'green', title: 'Calm week', detail: `Price stayed within a ${vol.rangePct.toFixed(0)}% band over 7 days.`, source: coinUrl },
    );
  }
  if (athChg != null) {
    flags.push(
      athChg <= -90
        ? { level: 'amber', title: 'Far below all-time high', detail: `Price is ${athChg.toFixed(1)}% below its all-time high of ${fmtUsd(md.ath?.usd)}.`, source: coinUrl }
        : { level: 'green', title: 'Near highs', detail: `Price is ${athChg.toFixed(1)}% below its all-time high.`, source: coinUrl },
    );
  }
  if (circ != null && total) {
    const pct = (circ / total) * 100;
    flags.push(
      pct < 50
        ? { level: 'red', title: 'Most supply not circulating', detail: `Only ${pct.toFixed(1)}% of total supply (${fmtNum(circ)} of ${fmtNum(total)}) circulates — future unlocks can dilute holders.`, source: coinUrl }
        : pct < 90
          ? { level: 'amber', title: 'Partial circulation', detail: `${pct.toFixed(1)}% of total supply circulates.`, source: coinUrl }
          : { level: 'green', title: 'Fully circulating', detail: `${pct.toFixed(1)}% of total supply circulates.`, source: coinUrl },
    );
  }
  if (fdv && mcap && fdv > mcap * 1.5) {
    flags.push({ level: 'amber', title: 'FDV well above market cap', detail: `Fully diluted valuation ${fmtUsd(fdv)} is ${(fdv / mcap).toFixed(1)}× the market cap — the gap is future supply.`, source: coinUrl });
  }
  // Onchain-only flags (key present).
  if (onchain?.available) {
    const f = onchain.fields;
    if (f.mintAuthority) {
      flags.push({ level: 'red', title: 'Mint authority still live', detail: `The mint authority (${f.mintAuthority}) can create new tokens.`, source: coinUrl });
    } else if (f.mintAuthority === null) {
      flags.push({ level: 'unknown', title: 'Mint authority not reported', detail: 'The onchain response did not state whether a mint authority exists.', source: coinUrl });
    }
    if (f.freezeAuthority) {
      flags.push({ level: 'red', title: 'Freeze authority still live', detail: `The freeze authority (${f.freezeAuthority}) can freeze token accounts.`, source: coinUrl });
    }
    if (onchain.topHolders.length) {
      const top1 = onchain.topHolders[0]?.pct;
      const top5 = onchain.topHolders.reduce((a, h) => a + (Number(h.pct) || 0), 0);
      flags.push(
        top1 != null && top1 > 20
          ? { level: 'red', title: 'Top holder dominates', detail: `The largest holder owns ${top1}% of supply; the top 5 hold ${top5.toFixed(1)}%.`, source: coinUrl }
          : { level: 'amber', title: 'Holder concentration', detail: `The top 5 holders own ${top5.toFixed(1)}% of supply.`, source: coinUrl },
      );
    }
    if (onchain.bestPool?.reserveUsd != null) {
      flags.push(
        onchain.bestPool.reserveUsd < 50_000
          ? { level: 'red', title: 'Thin pool liquidity', detail: `Largest pool holds ${fmtUsd(onchain.bestPool.reserveUsd)} in reserves.`, source: coinUrl }
          : { level: 'green', title: 'Pool liquidity present', detail: `Largest pool holds ${fmtUsd(onchain.bestPool.reserveUsd)} in reserves.`, source: coinUrl },
      );
    }
  } else {
    flags.push({ level: 'unknown', title: 'Holder & mint data not verified', detail: onchainNote || 'Onchain data unavailable — set COINGECKO_API_KEY to check top holders, mint authority and pool liquidity.', source: coinUrl });
  }

  // --- Verdict: rule-based score, 0-100. ---
  let score = 60;
  const reds = flags.filter((f) => f.level === 'red').length;
  const ambers = flags.filter((f) => f.level === 'amber').length;
  const greens = flags.filter((f) => f.level === 'green').length;
  score -= reds * 18 + ambers * 6;
  score += greens * 4;
  score = Math.max(0, Math.min(100, score));
  const verdict =
    score >= 70 ? { label: 'LOOKS HEALTHY', tone: 'green' }
    : score >= 45 ? { label: 'MIXED — PROCEED WITH CARE', tone: 'amber' }
    : { label: 'HIGH RISK — CAUTION', tone: 'red' };

  return {
    ok: true,
    mode: hasApiKey() ? 'analyst' : 'free',
    apiKeyMode: apiKeyMode(),
    generatedAt: startedAt,
    token: {
      id,
      name: coin.name,
      symbol: (coin.symbol || '').toUpperCase(),
      address,
      resolvedVia: resolved.how,
      homepage: coin.links?.homepage?.[0] || null,
      categories: coin.categories || [],
      url: coinUrl,
      image: coin.image?.large || coin.image?.small || null,
    },
    market: {
      priceUsd: price,
      marketCapUsd: mcap,
      marketCapRank: md.market_cap_rank ?? null,
      volume24hUsd: vol24,
      fdvUsd: fdv,
      circulatingSupply: circ,
      totalSupply: total,
      maxSupply,
      maxSupplyInfinite: md.max_supply_infinite ?? null,
      change1hPct: md.price_change_percentage_1h_in_currency ?? null,
      change24hPct: chg24,
      change7dPct: chg7,
      change30dPct: md.price_change_percentage_30d ?? null,
      athUsd: md.ath?.usd ?? null,
      athChangePct: athChg,
      athDate: md.ath_date?.usd ?? null,
      volumeToMcapPct: ratioVolMcap,
      volatility7d: vol,
      lastUpdated: md.last_updated ?? null,
    },
    onchain,
    onchainNote,
    flags,
    verdict: { ...verdict, score },
    comparables,
    walletCheck,
    sources: [
      { label: `CoinGecko coin page — ${coin.name}`, url: coinUrl },
      { label: 'CoinGecko API — coin market data', url: `https://api.coingecko.com/api/v3/coins/${id}` },
      { label: 'CoinGecko API — 7-day market chart', url: `https://api.coingecko.com/api/v3/coins/${id}/market_chart?vs_currency=usd&days=7` },
      ...(address ? [{ label: 'CoinGecko API — onchain token (Solana)', url: `https://api.coingecko.com/api/v3/onchain/networks/solana/tokens/${address}` }] : []),
    ],
    disclaimer: 'Due-diligence memo, not financial advice. Figures come from the CoinGecko API at the time shown; always verify before acting.',
  };
}
