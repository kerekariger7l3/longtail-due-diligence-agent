// Read-only Solana wallet check via the public mainnet JSON-RPC endpoint.
// No key, no signing, no transactions: we only ask which token accounts a
// wallet owns for one mint, so the memo can say how much of the token the
// wallet holds and flag concentration/exposure. Results are cached.
import { cached } from './cache.js';

const RPC_URL = process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com';

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
export const looksLikeAddress = (s) => typeof s === 'string' && BASE58.test(s.trim());

async function rpc(method, params) {
  const res = await fetch(RPC_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const json = await res.json();
  if (json.error) throw new Error(json.error.message || 'RPC error');
  return json.result;
}

// Balance of `mint` held by `wallet` (in token units + USD value at price).
// Returns { found, balance, decimals, accounts } or { found: false }.
export async function walletTokenBalance(wallet, mint, priceUsd) {
  return cached(`wallet:${wallet}:${mint}`, 120_000, async () => {
    try {
      const result = await rpc('getTokenAccountsByOwner', [
        wallet,
        { mint },
        { encoding: 'jsonParsed' },
      ]);
      const accounts = result?.value ?? [];
      let total = 0;
      let decimals = null;
      for (const acc of accounts) {
        const info = acc?.account?.data?.parsed?.info;
        const amt = info?.tokenAmount;
        if (!amt) continue;
        total += Number(amt.uiAmount || 0);
        decimals = amt.decimals;
      }
      return {
        found: accounts.length > 0,
        balance: total,
        decimals,
        accounts: accounts.length,
        usdValue: priceUsd != null ? total * priceUsd : null,
      };
    } catch (err) {
      return { found: false, error: `Solana RPC error: ${err.message}` };
    }
  });
}
