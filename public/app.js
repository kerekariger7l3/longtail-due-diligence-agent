// LongTail Due-Diligence Agent — frontend.
// Calls /api/memo and renders the memo. Every figure links to its source.
const $ = (id) => document.getElementById(id);
const form = $('form');
const statusEl = $('status');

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

function flagIcon(level) {
  return { red: '🔴', amber: '🟡', green: '🟢', unknown: '⚪' }[level] || '⚪';
}

async function loadMode() {
  try {
    const r = await fetch('/api/health');
    const j = await r.json();
    $('mode').textContent = `mode: ${j.mode} (${j.apiKeyMode}) · CoinGecko ${j.coingecko}`;
  } catch {
    $('mode').textContent = 'mode: unknown';
  }
}

async function run(token, wallet) {
  const go = $('go');
  go.disabled = true;
  statusEl.textContent = `Checking ${token} against CoinGecko…`;
  $('memo').hidden = true;
  try {
    const url = `/api/memo?token=${encodeURIComponent(token)}${wallet ? `&wallet=${encodeURIComponent(wallet)}` : ''}`;
    const r = await fetch(url);
    const m = await r.json();
    if (!m.ok) {
      statusEl.textContent = m.message || 'Lookup failed.';
      return;
    }
    statusEl.textContent = `Memo generated ${new Date(m.generatedAt).toLocaleString()} · ${m.mode} mode`;
    render(m);
    $('memo').hidden = false;
    window.__memoReady = true;
  } catch (e) {
    statusEl.textContent = `Request failed: ${e.message}`;
  } finally {
    go.disabled = false;
  }
}

function render(m) {
  const t = m.token;
  const mk = m.market;
  if (t.image) { const ic = $('mIcon'); ic.onerror = () => { ic.hidden = true; }; ic.src = t.image; ic.hidden = false; } else $('mIcon').hidden = true;
  $('mName').textContent = t.name;
  $('mSymbol').textContent = t.symbol;
  $('mVia').textContent = `resolved via ${t.resolvedVia}${t.address ? ' · ' + t.address.slice(0, 10) + '…' : ''}`;
  $('mLink').href = t.url;
  $('mPrice').textContent = fmtUsd(mk.priceUsd);
  const chg = $('mChg');
  chg.textContent = `${fmtPct(mk.change24hPct)} (24h) · ${fmtPct(mk.change7dPct)} (7d)`;
  chg.className = 'chg ' + ((mk.change24hPct ?? 0) >= 0 ? 'up' : 'down');

  const v = $('mVerdict');
  v.className = 'verdict ' + m.verdict.tone;
  v.innerHTML = `<b>${m.verdict.label}</b><span class="score">risk score ${m.verdict.score}/100</span><br><span style="font-size:14px;opacity:.85">Rule-based summary from the flags below — not financial advice.</span>`;

  const stats = [
    ['Market cap', fmtUsd(mk.marketCapUsd) + (mk.marketCapRank ? ` · rank #${mk.marketCapRank}` : '')],
    ['24h volume', fmtUsd(mk.volume24hUsd)],
    ['Volume / mcap', mk.volumeToMcapPct != null ? mk.volumeToMcapPct.toFixed(2) + '%' : '—'],
    ['Fully diluted value', fmtUsd(mk.fdvUsd)],
    ['Circulating supply', `${fmtNum(mk.circulatingSupply)}${mk.totalSupply ? ` of ${fmtNum(mk.totalSupply)}` : ''}`],
    ['Max supply', mk.maxSupplyInfinite ? 'infinite' : fmtNum(mk.maxSupply)],
    ['All-time high', `${fmtUsd(mk.athUsd)} (${fmtPct(mk.athChangePct)} from ATH)`],
    ['7d range', mk.volatility7d ? `${mk.volatility7d.rangePct.toFixed(1)}% high↔low` : '—'],
    ['30d change', fmtPct(mk.change30dPct)],
  ];
  $('mStats').innerHTML = stats.map(([k, val]) => `<div><dt>${k}</dt><dd>${val}</dd></div>`).join('');

  $('mFlags').innerHTML = m.flags.map((f) =>
    `<li class="${f.level}"><b><span class="dot">${flagIcon(f.level)}</span>${f.title}</b>${f.detail} <a href="${f.source}" target="_blank" rel="noopener">source ↗</a></li>`).join('');

  $('mCat').textContent = m.comparables.category ? `— category: ${m.comparables.category}` : '';
  $('mPeers').innerHTML = m.comparables.peers.length
    ? m.comparables.peers.map((p) =>
      `<div class="peer"><span><span class="p-sym">${p.symbol}</span> · ${p.name}</span><span class="p-mcap">${fmtUsd(p.marketCapUsd)} mcap · ${fmtPct(p.change24hPct)} 24h · <a href="${p.url}" target="_blank" rel="noopener">CoinGecko ↗</a></span></div>`).join('')
    : '<p class="hint">No comparables found in this token’s categories.</p>';

  const w = $('mWallet');
  if (m.walletCheck) {
    w.hidden = false;
    if (m.walletCheck.error) {
      w.innerHTML = `<b>Wallet check</b><p>${m.walletCheck.error}</p>`;
    } else if (m.walletCheck.found) {
      w.innerHTML = `<b>Wallet exposure</b><p>Wallet <code>${m.walletCheck.wallet.slice(0, 8)}…</code> holds <b>${fmtNum(m.walletCheck.balance)} ${t.symbol}</b>${m.walletCheck.usdValue != null ? ` (≈ ${fmtUsd(m.walletCheck.usdValue)})` : ''} across ${m.walletCheck.accounts} token account(s). Verified on-chain via the public Solana RPC — read-only, nothing was signed.</p>`;
    } else {
      w.innerHTML = `<b>Wallet exposure</b><p>Wallet <code>${m.walletCheck.wallet.slice(0, 8)}…</code> holds no ${t.symbol} (no token account for this mint found on-chain).</p>`;
    }
  } else {
    w.hidden = true;
  }

  $('mSources').innerHTML = m.sources.map((s) => `<li><a href="${s.url}" target="_blank" rel="noopener">${s.label} ↗</a></li>`).join('');
  $('mDisclaimer').textContent = m.disclaimer;
  if (m.onchainNote) {
    $('mDisclaimer').textContent += ' ' + m.onchainNote;
  }
}

form.addEventListener('submit', (e) => {
  e.preventDefault();
  const token = $('token').value.trim();
  if (token) run(token, $('wallet').value.trim());
});
document.querySelectorAll('.quick button').forEach((b) => {
  b.addEventListener('click', () => {
    $('token').value = b.dataset.token;
    run(b.dataset.token, $('wallet').value.trim());
  });
});

loadMode();
const params = new URLSearchParams(location.search);
const preset = params.get('token') || params.get('demo');
if (preset) {
  $('token').value = preset;
  run(preset, params.get('wallet') || '');
}
