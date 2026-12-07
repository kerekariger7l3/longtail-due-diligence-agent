// LongTail Due-Diligence Agent — HTTP server (Node, zero dependencies).
// Serves the single-page frontend and the /api/memo endpoint.
// Optional .env file (see .env.example) provides COINGECKO_API_KEY.
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, resolve, sep, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildMemo } from './lib/memo.js';
import { cg, hasApiKey, apiKeyMode } from './lib/coingecko.js';

const ROOT = resolve(join(fileURLToPath(import.meta.url), '..'));
const PUBLIC = join(ROOT, 'public');
const PORT = Number(process.env.PORT || 3000);

// Minimal .env loader (no dependency): KEY=VALUE lines, ignores comments.
try {
  const envText = await readFile(join(ROOT, '.env'), 'utf8');
  for (const line of envText.split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
} catch {
  // No .env — free tier mode.
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
};

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(body);
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', `http://${req.headers.host || 'localhost'}`);

    if (url.pathname === '/api/health') {
      const ping = await cg.ping();
      return sendJson(res, 200, {
        ok: true,
        coingecko: ping.ok ? 'reachable' : `unreachable (${ping.error || ping.status})`,
        mode: hasApiKey() ? 'analyst' : 'free',
        apiKeyMode: apiKeyMode(),
        time: new Date().toISOString(),
      });
    }

    if (url.pathname === '/api/memo') {
      const token = (url.searchParams.get('token') || '').trim();
      const wallet = (url.searchParams.get('wallet') || '').trim() || null;
      if (!token) return sendJson(res, 400, { ok: false, error: 'missing-token', message: 'Pass ?token=<ticker, coin id or Solana contract address>.' });
      if (token.length > 120) return sendJson(res, 400, { ok: false, error: 'bad-token', message: 'Token query too long.' });
      const memo = await buildMemo(token, wallet);
      return sendJson(res, memo.ok ? 200 : 404, memo);
    }

    if (url.pathname === '/api/brief') {
      // Daily-brief agent: newest Solana pools (megafilter, Analyst key only).
      if (!hasApiKey()) {
        return sendJson(res, 200, {
          ok: false,
          error: 'needs-key',
          message: 'The daily new-pool brief needs the CoinGecko Analyst key (onchain megafilter). Set COINGECKO_API_KEY.',
        });
      }
      const r = await cg.onchainNewPools();
      if (!r.ok) return sendJson(res, 502, { ok: false, error: 'api', message: r.error || 'CoinGecko request failed.' });
      const pools = (r.data?.data ?? []).slice(0, 10).map((p) => {
        const a = p.attributes || {};
        return {
          name: a.name || null,
          address: a.address || null,
          createdAt: a.pool_created_at || null,
          fdvUsd: a.fdv_usd ?? null,
          reserveUsd: a.reserve_in_usd ?? null,
          volume24hUsd: a.volume_usd?.h24 ?? null,
          url: a.url || null,
        };
      });
      return sendJson(res, 200, { ok: true, mode: 'analyst', pools, generatedAt: new Date().toISOString() });
    }

    // Static files.
    let pathname = decodeURIComponent(url.pathname);
    if (pathname === '/') pathname = '/index.html';
    const file = resolve(join(PUBLIC, normalize(pathname)));
    if (file !== PUBLIC && !file.startsWith(PUBLIC + sep)) return res.writeHead(403).end('forbidden');
    try {
      const size = (await stat(file)).size;
      res.writeHead(200, { 'content-type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream', 'content-length': size, 'cache-control': 'no-store' });
      res.end(await readFile(file));
    } catch {
      res.writeHead(404).end('not found');
    }
  } catch (err) {
    sendJson(res, 500, { ok: false, error: 'server', message: String(err?.message || err) });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`LongTail Due-Diligence Agent on http://127.0.0.1:${PORT} (mode: ${hasApiKey() ? 'analyst' : 'free'})`);
});
