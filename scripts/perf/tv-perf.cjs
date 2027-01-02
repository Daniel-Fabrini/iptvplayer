#!/usr/bin/env node
/**
 * Reproducible start-up / series performance run (docs/tv-navigation.md, "Performance (round 3)").
 *
 *   npm run build && node scripts/perf/tv-perf.cjs [label]
 *
 * Needs Playwright with Chromium installed where Node can resolve it (not a project dependency:
 * `npm i -g playwright && npx playwright install chromium`, or set PLAYWRIGHT_PATH) and python3 (static server).
 * DIST=<path to another build's apps/mobile/dist> measures another build (e.g. a baseline checkout).
 *
 * What it does, on a TV-sized Chromium (960×540 CSS px, `pointer: none`):
 *  1. starts scripts/mock-provider.mjs with 20 000 channels, 10 000 movies, 3 000 series and a 300 ms
 *     get_series_info / get_vod_info delay (a slow provider), and serves the build with python http.server;
 *  2. adds it as an Xtream source through the real form (import time);
 *  3. cold start ×3: reload at the splash, time until Home shows its first rail card (or the load-error
 *     screen) and its hero title (`heroAtMs`, the Home render), plus the app's own User Timing reads and the
 *     longest main-thread task;
 *  4. opens a series from the Series screen's first rail with OK ×3 (two different series, then the first again):
 *     time to its details page, time to its episode list, and provider requests counted by the mock (/__stats).
 * Prints JSON. Numbers depend on the machine: compare runs made on the same one.
 */
const { spawn } = require('child_process');
const path = require('path');
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');

const ROOT = path.resolve(__dirname, '../..');
const DIST = process.env.DIST || path.join(ROOT, 'apps/mobile/dist');
const APP_PORT = 8765, MOCK_PORT = 8787;
const MOCK = `http://localhost:${MOCK_PORT}`;
const BASE = `http://localhost:${APP_PORT}/`;
const label = process.argv[2] || 'run';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];

(async () => {
  const mock = spawn('node', [path.join(ROOT, 'scripts/mock-provider.mjs'), '--port', String(MOCK_PORT), '--channels', '20000', '--movies', '10000', '--series', '3000', '--info-delay', '300', '--guide-hours', '2'], { env: { ...process.env, QUIET: '1' }, stdio: 'ignore' });
  const server = spawn('python3', ['-m', 'http.server', String(APP_PORT), '-d', DIST], { stdio: 'ignore' });
  await sleep(1500);
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  await page.addInitScript(() => {
    const mm = window.matchMedia.bind(window);
    window.matchMedia = (q) => (q.includes('pointer: none') ? { matches: true, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} } : mm(q));
    new MutationObserver((_, obs) => {
      if (!window.__heroAt && document.querySelector('.screen--home h1')) window.__heroAt = performance.now();
      if (!window.__homeCardAt && document.querySelector('.screen--home .nx-rail .nx-card')) window.__homeCardAt = performance.now();
      if (window.__heroAt && window.__homeCardAt) obs.disconnect();
    }).observe(document, { childList: true, subtree: true });
    window.__lt = [];
    try { new PerformanceObserver((l) => window.__lt.push(...l.getEntries().map((e) => e.duration))).observe({ type: 'longtask', buffered: true }); } catch { /* no long tasks API */ }
  });
  const out = { label };
  try {
    await page.goto(BASE); await sleep(2500);
    await page.goto(`${BASE}#/sources/new`); await sleep(800);
    await page.getByText(/Xtream/).first().click();
    const typeInto = async (loc, v) => { await loc.click(); await page.keyboard.type(v); };
    await typeInto(page.getByRole('textbox', { name: /^server/i }), MOCK);
    await typeInto(page.getByRole('textbox', { name: /^username/i }), 'mock');
    await typeInto(page.locator('input[type=password]'), 'mock');
    await page.locator('input[type=checkbox]').last().check();
    const t0 = Date.now();
    await page.getByRole('button', { name: /add source/i }).click();
    await page.waitForURL(/#\/home/, { timeout: 180000 });
    out.importMs = Date.now() - t0;

    out.coldStart = [];
    for (let i = 0; i < 3; i++) {
      await page.goto(`${BASE}#/`);
      await page.reload();
      const outcome = await Promise.race([
        page.waitForSelector('.screen--home .nx-rail .nx-card', { timeout: 60000 }).then(() => 'home'),
        page.waitForSelector('#load-error-title', { timeout: 60000 }).then(() => 'error-screen'),
      ]);
      out.coldStart.push(await page.evaluate((o) => ({
        outcome: o,
        atMs: Math.round(o === 'home' ? window.__homeCardAt : performance.now()),
        heroAtMs: window.__heroAt ? Math.round(window.__heroAt) : null,
        reads: performance.getEntriesByType('measure').filter((m) => m.name.startsWith('nexus:')).map((m) => `${m.name.slice(6)}=${Math.round(m.duration)}`).join(' '),
        marks: performance.getEntriesByType('mark').filter((m) => m.name.startsWith('nexus:')).map((m) => `${m.name.slice(6)}@${Math.round(m.startTime)}`).join(' '),
        longestTaskMs: Math.round(Math.max(0, ...window.__lt)),
      }), outcome));
    }
    const homes = out.coldStart.filter((c) => c.outcome === 'home').map((c) => c.atMs);
    out.coldStartHomeMedianMs = homes.length ? median(homes) : null;
    const heroes = out.coldStart.map((c) => c.heroAtMs).filter((x) => x != null);
    out.homeHeroMedianMs = heroes.length ? median(heroes) : null;

    out.seriesOpen = [];
    for (const n of [0, 1, 0]) {
      // Module 4: the Series screen is rails (the poster grid is behind "See all") and a title opens its details page.
      await page.goto(`${BASE}#/series`); await page.waitForSelector('#main .nx-rail .nx-card');
      await fetch(`${MOCK}/__stats?reset`).then((r) => r.json());
      await page.locator('#main .nx-rail').first().locator('.nx-card').nth(n).focus();
      const s = Date.now();
      await page.keyboard.press('Enter');
      await page.waitForSelector('.series-page', { timeout: 30000 });
      const panelMs = Date.now() - s;
      await page.waitForSelector('.series-page .series-ep-item[data-restore-key]', { timeout: 30000 }); // not the loading skeleton
      const episodesMs = Date.now() - s;
      await sleep(1500);
      const stats = await fetch(`${MOCK}/__stats`).then((r) => r.json());
      out.seriesOpen.push({ card: n, panelMs, episodesMs, seriesInfoRequests: stats.get_series_info ?? 0 });
      await page.keyboard.press('Escape'); await sleep(600);
    }
  } catch (e) { out.error = String(e); }
  console.log(JSON.stringify(out, null, 1));
  await browser.close(); server.kill(); mock.kill();
})();
