# LongTail Due-Diligence Agent

A Solana token due-diligence memo agent, built for the **CoinGecko Long Tail
hackathon** (track: **AI Agents**, deadline 15 Dec 2026 23:59 UTC).

Paste a Solana token ticker or contract address and the agent writes a short
memo — price, liquidity, volatility, supply, red flags, same-category
comparables — with **every figure linked to its source data**. An optional
read-only wallet check shows how much of the token a wallet holds. The memo
is a risk summary, never financial advice.

## Quick start

```bash
node server.js          # listens on http://127.0.0.1:3000
```

Requires Node.js 18+ (uses the built-in `fetch` and `http`). No dependencies,
no build step. Open http://127.0.0.1:3000, type e.g. `BONK`, `solana`,
`usd-coin`, or a Solana contract address, and press **Run due diligence**.

With an API key (optional, raises limits and unlocks onchain data):

```bash
cp .env.example .env    # put your key in .env — it is gitignored, never commit it
COINGECKO_API_KEY=your-key node server.js
```

## How CoinGecko API is used

CoinGecko API data is the core of the product: every number in a memo comes
from it, and the UI links each figure to its CoinGecko source.

| Endpoint (all `api.coingecko.com/api/v3`) | Used for |
|---|---|
| `GET /coins/solana/contract/{address}` | Resolve a contract address to a coin (works on the free tier for listed tokens) |
| `GET /search?query=` | Resolve a ticker/name to a coin |
| `GET /coins/{id}` | Price, market cap, volume, supply, ATH/ATL, category list |
| `GET /coins/{id}/market_chart?days=7` | 7-day volatility (high↔low range) |
| `GET /coins/{id}/ohlc?days=7` | Price action behind the memo |
| `GET /coins/markets?category=` | 2–3 nearest-by-market-cap comparables in the same category |
| `GET /onchain/networks/solana/tokens/{address}` | Token price/FDV/reserves onchain *(needs API key)* |
| `GET /onchain/networks/solana/tokens/{address}/pools` | Largest pool liquidity *(needs API key)* |
| `GET /onchain/networks/solana/tokens/{address}/top_holders` | Holder concentration *(needs API key)* |
| `GET /onchain/networks/solana/pools/megafilter` | Daily new-pool brief at `/api/brief` *(needs API key)* |

Verified live 2026-12-07: the free public API serves price, market data,
charts, contract lookup and search **without a key**; every `/onchain/*`
endpoint returns HTTP 401 without one. The app therefore runs in two modes:

- **Free mode** (no key): full memo from market data + charts; holder,
  mint-authority and pool-liquidity checks are honestly labelled
  "not verified" instead of guessed.
- **Analyst mode** (`COINGECKO_API_KEY` set): adds onchain pools, top
  holders and mint/freeze-authority flags. The key is sent as
  `x-cg-demo-api-key`, falling back to the Pro host/header on a 401.

All API responses are cached in memory (120s prices, 300s reference data)
so a demo stays inside the free tier's rate limits; 429s are retried once
after `Retry-After` and never cached. Every screen showing data carries
"Data by CoinGecko API".

## How Solana is used

- **Onchain data**: all token data is Solana onchain data, fetched through
  CoinGecko's onchain endpoints with `network = solana` (token info, pools,
  top holders).
- **Wallet check (read-only)**: when the user pastes a wallet address, the
  server queries the public Solana JSON-RPC
  (`getTokenAccountsByOwner`, `api.mainnet-beta.solana.com`) for that
  wallet's token accounts for the memo's mint and reports the balance and
  USD value. No signing, no transactions, no funds move.
- Tokens are resolved by their Solana contract address whenever one is given.

## API

- `GET /api/health` — CoinGecko reachability + current mode.
- `GET /api/memo?token=<ticker|id|contract>&wallet=<optional address>` —
  the memo as JSON.
- `GET /api/brief` — newest Solana pools (needs the API key).

## What was verified live (2026-12-07, free tier)

- `BONK` by ticker and by contract address, `solana`, `usd-coin` by id:
  memos render with real prices, market caps, volumes, flags and
  comparables (e.g. BONK ↔ FLOKI/WIF/BOME; USDC ↔ USDT/USDS/USDE).
- Unlisted contract address → honest "not listed" message, no invented data.
- Unknown ticker → "no token matches" message.
- Wallet check via public Solana RPC: a wallet with no BONK account reports
  `found: false, balance: 0`; an invalid wallet string is rejected.
- `/api/brief` without a key returns a clear `needs-key` message.

## Still needs the Analyst key

- Onchain pools, top holders, mint/freeze authority, and the daily
  new-pool brief (`/api/brief`) — all return 401 without a key. The code
  paths are written and defensively parse the documented onchain payloads,
  but their exact response shapes could not be verified live without a key.
  Claim the complimentary Analyst key via the hackathon access form
  (deadline 12 Dec 2026 23:59 UTC) and re-test with `COINGECKO_API_KEY` set.

## Screenshots

![Home](screenshots/1-home.png)
![BONK memo](screenshots/2-bonk.png)
![SOL memo](screenshots/3-sol.png)

## License

MIT — see `LICENSE`.
