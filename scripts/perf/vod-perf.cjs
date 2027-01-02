#!/usr/bin/env node
/**
 * Movies ("Filmes") performance run on a TV-sized Chromium (Module 3; docs/tv-navigation.md).
 *
 *   npm run build && node scripts/perf/vod-perf.cjs [label]
 *
 * Same requirements as tv-perf.cjs (Playwright with Chromium resolvable by Node, or PLAYWRIGHT_PATH; python3).
 * DIST=<another build's apps/mobile/dist> measures another build (a baseline checkout); CPU=6 sets the CPU
 * slowdown of the key-step scenarios (Chrome DevTools throttling, 4–6 ≈ a TV box).
 *
 * Mock provider: 20 000 channels, 10 000 movies, 3 000 series, generated posters for every title (600×900, like
 * many providers), a 300 ms get_vod_info delay (a slow provider) and a 2-hour guide. After adding it as an Xtream
 * source (real form) it measures, at full speed unless noted:
 *   moviesOpen   Home → Movies tab ×3: time to the first poster card on screen (and to the hero title when the
 *                screen has one);
 *   genreSwitch  a genre picked in the category column of the poster grid ×3: time until the grid shows it;
 *   gridDown     the all-titles poster grid, a card focused, ArrowDown held (one key every 120 ms) at CPU× slowdown:
 *                key → focus moved and two frames painted (median / p95), long tasks, dropped frames, image requests;
 *   railRight    (screens with rails) the first poster rail, ArrowRight held, same figures;
 *   detailsOpen  OK on a grid card ×3 (two titles, then the first again): time to the details view and to the
 *                provider synopsis (get_vod_info), and get_vod_info requests counted by the mock.
 * Works on builds with the Module 3 catalogue (hero + rails, "See all" → grid, details page) and on older builds
 * (grid first, details sheet). Prints JSON; compare runs made on the same machine.
 */
const { spawn } = require('child_process');
const path = require('path');
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');

const ROOT = path.resolve(__dirname, '../..');
const DIST = process.env.DIST || path.join(ROOT, 'apps/mobile/dist');
const CPU = Number(process.env.CPU || 6);
const APP_PORT = 8768, MOCK_PORT = 8790;
const MOCK = `http://localhost:${MOCK_PORT}`;
const BASE = `http://localhost:${APP_PORT}/`;
const label = process.argv[2] || 'run';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const median = (a) => (a.length ? [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] : null);

/** Grid card / details selectors of both generations of the screen. */
const GRID_CARD = '.screen .poster-grid .nx-card';
const DETAILS = '.movie-page, dialog[open] .vod-detail';
const SYNOPSIS = '.movie-page__synopsis, dialog[open] .vod-detail__synopsis';

async function toGrid(page) {
  if (await page.$(GRID_CARD)) return;
  // Module 3: the catalogue opens on rails; "See all" of the all-titles rail opens the poster grid.
  await page.waitForSelector('[data-see-all="all"]', { timeout: 60000 });
  await page.click('[data-see-all="all"]');
  await page.waitForSelector(GRID_CARD, { timeout: 60000 });
}

/** Holds `key` from `first` (one press every 120 ms) and reports step times, long tasks, frames and images. */
function holdKey(page, first, key, steps) {
  return page.evaluate(async ({ first, key, steps }) => {
    const raf = () => new Promise((r) => requestAnimationFrame(() => r(performance.now())));
    document.querySelector(first).focus();
    await raf(); await new Promise((r) => setTimeout(r, 500));
    performance.setResourceTimingBufferSize(100000); performance.clearResourceTimings();
    window.__lt = [];
    const frames = [];
    let running = true;
    (async () => { let last = await raf(); while (running) { const now = await raf(); frames.push(now - last); last = now; } })();
    const stepMs = [];
    for (let i = 0; i < steps; i++) {
      const before = document.activeElement;
      const t0 = performance.now();
      document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      await raf(); await raf();
      if (document.activeElement !== before) stepMs.push(performance.now() - t0);
      const wait = 120 - (performance.now() - t0);
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    }
    await new Promise((r) => setTimeout(r, 1000));
    running = false;
    const sorted = [...stepMs].sort((a, b) => a - b);
    const q = (p) => (sorted.length ? Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]) : null);
    return {
      moves: stepMs.length, stepMsMedian: q(0.5), stepMsP95: q(0.95), stepMsMax: q(1),
      longTasks: window.__lt.length, longTaskMs: Math.round(window.__lt.reduce((a, b) => a + b, 0)),
      droppedFrames: Math.round(frames.reduce((a, d) => a + Math.max(0, Math.round(d / 16.7) - 1), 0)),
      images: performance.getEntriesByType('resource').filter((e) => e.initiatorType === 'img').length,
    };
  }, { first, key, steps });
}

(async () => {
  const mock = spawn('node', [path.join(ROOT, 'scripts/mock-provider.mjs'), '--port', String(MOCK_PORT), '--channels', '20000', '--movies', '10000', '--series', '3000', '--images', '1', '--info-delay', '300', '--guide-hours', '2'], { env: { ...process.env, QUIET: '1' }, stdio: 'ignore' });
  const server = spawn('python3', ['-m', 'http.server', String(APP_PORT), '-d', DIST], { stdio: 'ignore' });
  await sleep(1500);
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 960, height: 540 }, locale: 'en-US' });
  await page.addInitScript(() => {
    const mm = window.matchMedia.bind(window);
    window.matchMedia = (q) => (q.includes('pointer: none') ? { matches: true, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} } : mm(q));
    window.__lt = [];
    try { new PerformanceObserver((l) => window.__lt.push(...l.getEntries().map((e) => e.duration))).observe({ type: 'longtask', buffered: false }); } catch { /* no long tasks API */ }
  });
  const out = { label, cpuThrottle: CPU };
  try {
    await page.goto(BASE); await sleep(2500);
    await page.goto(`${BASE}#/sources/new`); await sleep(800);
    await page.getByText(/Xtream/).first().click();
    const typeInto = async (loc, v) => { await loc.click(); await page.keyboard.type(v); };
    await typeInto(page.getByRole('textbox', { name: /^server/i }), MOCK);
    await typeInto(page.getByRole('textbox', { name: /^username/i }), 'mock');
    await typeInto(page.locator('input[type=password]'), 'mock');
    await page.locator('input[type=checkbox]').last().check();
    await page.getByRole('button', { name: /add source/i }).click();
    await page.waitForURL(/#\/home/, { timeout: 300000 });
    await sleep(3000);

    // Home → Movies: first poster card on screen (and the hero title, when there is one).
    out.moviesOpen = [];
    for (let i = 0; i < 3; i++) {
      await page.goto(`${BASE}#/home`); await page.waitForSelector('.screen--home .nx-card', { timeout: 60000 }); await sleep(1200);
      const r = await page.evaluate(() => new Promise((resolve) => {
        const t0 = performance.now();
        let hero = null;
        const done = () => {
          const card = [...document.querySelectorAll('#main .nx-card')].find((c) => { const b = c.getBoundingClientRect(); return b.width > 0 && b.top < innerHeight && b.bottom > 0; });
          if (!hero && document.querySelector('.screen--movies .home-hero__title')) hero = performance.now() - t0;
          if (card) { obs.disconnect(); requestAnimationFrame(() => resolve({ firstCardMs: Math.round(performance.now() - t0), heroMs: hero === null ? null : Math.round(hero) })); }
        };
        const obs = new MutationObserver(done);
        obs.observe(document.getElementById('main'), { childList: true, subtree: true });
        setTimeout(() => { obs.disconnect(); resolve({ firstCardMs: null, heroMs: hero === null ? null : Math.round(hero) }); }, 30000);
        location.hash = '#/cinema';
      }));
      out.moviesOpen.push(r);
    }
    out.moviesFirstCardMedianMs = median(out.moviesOpen.map((r) => r.firstCardMs).filter((x) => x !== null));
    const heroes = out.moviesOpen.map((r) => r.heroMs).filter((x) => x !== null);
    out.moviesHeroMedianMs = median(heroes);

    // Genre switch in the poster grid's category column.
    await page.goto(`${BASE}#/cinema`); await sleep(1500);
    await toGrid(page); await sleep(1500);
    out.genreSwitch = [];
    for (const g of ['Drama', 'Comedy', 'Thriller']) {
      const ms = await page.evaluate((genre) => new Promise((resolve) => {
        const item = [...document.querySelectorAll('[data-nav-zone="sidebar"] button')].find((b) => (b.textContent || '').trim().startsWith(genre));
        if (!item) { resolve(null); return; }
        // The grid's first six titles identify what it shows (a genre's first title may also open "All").
        const signature = () => [...document.querySelectorAll('.screen .poster-grid [data-id]')].slice(0, 6).map((e) => e.getAttribute('data-id')).join('|');
        const before = signature();
        const t0 = performance.now();
        item.click();
        const check = () => {
          if (signature() !== before) requestAnimationFrame(() => resolve(Math.round(performance.now() - t0)));
          else if (performance.now() - t0 > 5000) resolve(null);
          else requestAnimationFrame(check);
        };
        requestAnimationFrame(check);
      }), g);
      out.genreSwitch.push({ genre: g, ms });
      await sleep(800);
    }
    out.genreSwitchMedianMs = median(out.genreSwitch.map((x) => x.ms).filter((x) => x !== null));

    // Back to all titles for the key-step and details runs.
    await page.goto(`${BASE}#/home`); await sleep(500);
    await page.evaluate(() => { try { sessionStorage.clear(); } catch { /* none */ } });
    await page.reload(); await page.waitForSelector('.screen--home .nx-card', { timeout: 60000 }); await sleep(1000);
    await page.goto(`${BASE}#/cinema`); await sleep(1500);
    const allBtn = await page.$('[data-nav-zone="sidebar"] button');
    if (allBtn && !(await page.$('[data-see-all="all"]'))) await allBtn.click(); // older build: "All" in the column
    await toGrid(page); await sleep(2500);

    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU });
    out.gridDown = await holdKey(page, GRID_CARD, 'ArrowDown', 30);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });

    // Rails (Module 3 catalogue only): "All" in the category column brings the rails back (the view is remembered).
    await page.goto(`${BASE}#/home`); await sleep(400);
    await page.goto(`${BASE}#/cinema`); await sleep(1500);
    if (await page.$('.screen--movies .movies-category-rail button')) { await page.click('.screen--movies .movies-category-rail button'); await sleep(2500); }
    if (await page.$('.screen--movies .movies-rails .nx-rail .nx-card')) {
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU });
      out.railRight = await holdKey(page, '.screen--movies .movies-rails .nx-rail .nx-card', 'ArrowRight', 15);
      out.railsDown = await holdKey(page, '.screen--movies .movies-rails .nx-rail .nx-card', 'ArrowDown', 8);
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    }

    // Details: OK on a grid card.
    out.detailsOpen = [];
    for (const n of [0, 1, 0]) {
      await page.goto(`${BASE}#/home`); await sleep(400);
      await page.goto(`${BASE}#/cinema`); await sleep(1200);
      await toGrid(page); await sleep(600);
      await fetch(`${MOCK}/__stats?reset`).then((r) => r.json());
      await page.locator(GRID_CARD).nth(n).focus();
      const s = Date.now();
      await page.keyboard.press('Enter');
      await page.waitForSelector(DETAILS, { timeout: 30000 });
      const viewMs = Date.now() - s;
      await page.waitForSelector(SYNOPSIS, { timeout: 30000 });
      const synopsisMs = Date.now() - s;
      await sleep(1000);
      const stats = await fetch(`${MOCK}/__stats`).then((r) => r.json());
      out.detailsOpen.push({ card: n, viewMs, synopsisMs, vodInfoRequests: stats.get_vod_info ?? 0 });
      await page.keyboard.press('Escape'); await sleep(300);
    }
  } catch (e) { out.error = String(e); }
  console.log(JSON.stringify(out, null, 1));
  await browser.close(); server.kill(); mock.kill();
})();
