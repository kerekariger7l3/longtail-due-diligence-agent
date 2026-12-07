// Record the LongTail demo video with Playwright (real browser interaction).
// The app server must already be running on :3000 (node server.js).
// Usage: node tooling/record-demo.mjs
// Writes a .webm to /tmp/demo-raw/ (Playwright video recording).
import { chromium } from 'playwright-core';

const BASE = 'http://127.0.0.1:3000';
const AGENT_WALLET = 'Btg1oEAxDaRLBa88dtdF1xMMKMpDPWPEoxntBTwZv2Ej';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function runMemo(page, token) {
  await page.evaluate(() => { window.__memoReady = false; });
  await page.fill('#token', token);
  await page.click('#go');
  await page.waitForFunction(() => window.__memoReady === true, null, { timeout: 60000 });
  await sleep(1500);
}

const browser = await chromium.launch({
  executablePath: '/home/hatch/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome',
  args: ['--no-sandbox', '--disable-gpu'],
});
const ctx = await browser.newContext({
  viewport: { width: 1280, height: 800 },
  recordVideo: { dir: '/tmp/demo-raw', size: { width: 1280, height: 800 } },
});
const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('page error:', e.message));

// 1. Home page
await page.goto(BASE, { waitUntil: 'load' });
await sleep(3000);

// 2. BONK memo, scroll through it
await runMemo(page, 'BONK');
await page.evaluate(() => window.scrollTo({ top: 600, behavior: 'smooth' }));
await sleep(2500);
await page.evaluate(() => window.scrollTo({ top: 1500, behavior: 'smooth' }));
await sleep(2500);
await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' }));
await sleep(2500);
await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
await sleep(1200);

// 3. SOL via quick button
await page.evaluate(() => { window.__memoReady = false; });
await page.click('button[data-token="solana"]');
await page.waitForFunction(() => window.__memoReady === true, null, { timeout: 60000 });
await sleep(2000);
await page.evaluate(() => window.scrollTo({ top: 900, behavior: 'smooth' }));
await sleep(2500);
await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
await sleep(1000);

// 4. Wallet exposure check: BONK + agent wallet
await page.fill('#wallet', AGENT_WALLET);
await runMemo(page, 'BONK');
await page.evaluate(() => {
  const el = document.querySelector('#mWallet');
  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
});
await sleep(3500);
await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
await sleep(1200);

await ctx.close();
await browser.close();
console.log('recording done');
