// Screenshot the LongTail app with the stock Chromium (playwright-core).
// The app server must already be running on :3000 (node server.js).
// Usage: node tooling/take-shots.mjs [outDir]
// Writes 1-home.png, 2-bonk.png, 3-sol.png (1280x800 PNG).
import { chromium } from 'playwright-core';
import { join, resolve } from 'node:path';

const OUT = resolve(process.argv[2] ?? '/home/hatch/workspace/long-tail-agent/screenshots');
const BASE = 'http://127.0.0.1:3000';

const browser = await chromium.launch({
  executablePath: '/home/hatch/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome',
  args: ['--no-sandbox', '--disable-gpu'],
});

const shots = [
  ['1-home.png', '/', null],
  ['2-bonk.png', '/?token=BONK', () => window.__memoReady === true],
  ['3-sol.png', '/?token=solana', () => window.__memoReady === true],
];

for (const [name, path, readyFn] of shots) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on('console', (m) => { if (m.type() === 'error') console.log(`[${name}] console error:`, m.text()); });
  page.on('pageerror', (e) => console.log(`[${name}] page error:`, e.message));
  await page.goto(BASE + path, { waitUntil: 'load' });
  if (readyFn) {
    try {
      await page.waitForFunction(readyFn, null, { timeout: 45000 });
    } catch {
      console.log(`[${name}] WARNING: memo never rendered — screenshotting anyway`);
    }
  }
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(OUT, name), type: 'png', fullPage: true });
  console.log(`wrote ${name}`);
  await page.close();
}
await browser.close();
console.log('done');
