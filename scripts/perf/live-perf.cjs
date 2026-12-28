#!/usr/bin/env node
/**
 * Live TV ("Em direto") performance on a TV-sized Chromium (960×540 CSS px, `pointer: none`).
 *
 *   npm run build && node scripts/perf/live-perf.cjs [label]
 *
 * Same requirements as tv-perf.cjs (Playwright with Chromium resolvable by Node, or PLAYWRIGHT_PATH; python3).
 * DIST=<another build's apps/mobile/dist> measures another build (baseline); CPU=<n> sets the CPU slowdown of
 * the scrolling run (default 6, ≈ a TV box); RUNS=<n> repeats the open measurements (default 3).
 *
 * Mock provider: 20 000 channels with generated logos and a 2-hour guide. After adding it as an Xtream source:
 *   openFromHome   Home → Live (in-app navigation): ms until the first channel row is on screen and until the
 *                  rows show guide data (median of RUNS);
 *   coldLive       reload straight on #/live: ms until the first row and the longest main-thread task;
 *   listDown       focus the first row and hold Down (one key every 120 ms, 60 steps) at CPU× slowdown:
 *                  step latency median / p95, long tasks (count / total ms), dropped frames, images requested;
 *   category       OK on another category in the column: ms until its rows are on screen.
 * Prints JSON. Numbers depend on the machine: compare runs made on the same one.
 */
const { spawn } = require('child_process');
const path = require('path');
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');

const ROOT = path.resolve(__dirname, '../..');
const DIST = process.env.DIST || path.join(ROOT, 'apps/mobile/dist');
const CPU = Number(process.env.CPU || 6);
const RUNS = Number(process.env.RUNS || 3);
const APP_PORT = 8768, MOCK_PORT = 8790;
const MOCK = `http://localhost:${MOCK_PORT}`;
const BASE = `http://localhost:${APP_PORT}/`;
const label = process.argv[2] || 'run';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const median = (a) => (a.length ? [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] : null);
const ROW = '.vlist .nx-channel__main';

(async () => {
  const mock = spawn('node', [path.join(ROOT, 'scripts/mock-provider.mjs'), '--port', String(MOCK_PORT), '--channels', '20000', '--images', '1', '--guide-hours', '2'], { env: { ...process.env, QUIET: '1' }, stdio: 'ignore' });
  const server = spawn('python3', ['-m', 'http.server', String(APP_PORT), '-d', DIST], { stdio: 'ignore' });
  await sleep(1500);
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  await page.addInitScript(() => {
    const mm = window.matchMedia.bind(window);
    window.matchMedia = (q) => (q.includes('pointer: none') ? { matches: true, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} } : mm(q));
    window.__lt = [];
    try { new PerformanceObserver((l) => window.__lt.push(...l.getEntries().map((e) => e.duration))).observe({ type: 'longtask', buffered: true }); } catch { /* no long tasks API */ }
  });
  const out = { label, cpuThrottle: CPU };
  // Rows on screen, and rows whose text shows a programme time (guide applied): "11:30" style.
  const rowsShown = () => page.evaluate((sel) => {
    const rows = [...document.querySelectorAll(sel)].filter((r) => { const b = r.getBoundingClientRect(); return b.height > 0 && b.bottom > 0 && b.top < innerHeight; });
    return { rows: rows.length, guided: rows.filter((r) => /\d{1,2}:\d{2}/.test(r.textContent || '') || /, now: |, agora: |, a dar: /i.test(r.getAttribute('aria-label') || '')).length };
  }, ROW);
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

    // Home → Live (in-app navigation, data already loaded).
    out.openFromHome = [];
    for (let i = 0; i < RUNS; i++) {
      await page.goto(`${BASE}#/home`);
      await page.waitForSelector('.screen--home', { timeout: 60000 });
      await sleep(1500);
      const t0 = await page.evaluate(() => { const t = performance.now(); location.hash = '#/live'; return t; });
      await page.waitForSelector(ROW, { timeout: 60000 });
      const firstRowMs = Math.round(await page.evaluate(() => performance.now()) - t0);
      let guidedMs = null;
      for (let k = 0; k < 200; k++) {
        const s = await rowsShown();
        if (s.rows > 0 && s.guided >= Math.min(3, s.rows)) { guidedMs = Math.round(await page.evaluate(() => performance.now()) - t0); break; }
        await sleep(25);
      }
      out.openFromHome.push({ firstRowMs, guidedMs });
    }
    out.openFromHomeMedian = { firstRowMs: median(out.openFromHome.map((x) => x.firstRowMs)), guidedMs: median(out.openFromHome.map((x) => x.guidedMs).filter((x) => x != null)) };

    // Cold start straight on Live.
    out.coldLive = [];
    for (let i = 0; i < RUNS; i++) {
      await page.goto(`${BASE}#/live`);
      await page.reload();
      await page.waitForSelector(ROW, { timeout: 60000 });
      out.coldLive.push(await page.evaluate(() => ({ firstRowMs: Math.round(performance.now()), longestTaskMs: Math.round(Math.max(0, ...window.__lt)) })));
    }
    out.coldLiveMedianMs = median(out.coldLive.map((x) => x.firstRowMs));

    // Hold Down through the list at a TV-like CPU.
    await sleep(2500);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU });
    out.listDown = await page.evaluate(async ({ sel, steps }) => {
      const raf = () => new Promise((r) => requestAnimationFrame(() => r(performance.now())));
      document.querySelector(sel).focus();
      await raf(); await new Promise((r) => setTimeout(r, 1200));
      performance.setResourceTimingBufferSize(100000); performance.clearResourceTimings();
      window.__lt = [];
      const frames = [];
      let running = true;
      (async () => { let last = await raf(); while (running) { const now = await raf(); frames.push(now - last); last = now; } })();
      const stepMs = [];
      for (let i = 0; i < steps; i++) {
        const before = document.activeElement;
        const t0 = performance.now();
        document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
        await raf(); await raf();
        if (document.activeElement !== before) stepMs.push(performance.now() - t0);
        const wait = 120 - (performance.now() - t0);
        if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      }
      await new Promise((r) => setTimeout(r, 1000));
      running = false;
      const sorted = [...stepMs].sort((a, b) => a - b);
      const q = (p) => (sorted.length ? Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]) : null);
      const a = document.activeElement; const r = a.getBoundingClientRect();
      return {
        moves: stepMs.length, stepMsMedian: q(0.5), stepMsP95: q(0.95), stepMsMax: q(1),
        longTasks: window.__lt.length, longTaskMs: Math.round(window.__lt.reduce((x, y) => x + y, 0)),
        droppedFrames: Math.round(frames.reduce((x, d) => x + Math.max(0, Math.round(d / 16.7) - 1), 0)), frames: frames.length,
        images: performance.getEntriesByType('resource').filter((e) => e.initiatorType === 'img').length,
        focusVisible: r.top >= 0 && r.bottom <= innerHeight && r.height > 0,
      };
    }, { sel: ROW, steps: 60 });
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });

    // Another category from the column.
    await page.goto(`${BASE}#/home`); await sleep(800);
    await page.goto(`${BASE}#/live`); await page.waitForSelector(ROW); await sleep(1500);
    const items = await page.$$('[data-nav-zone="sidebar"] button');
    const pick = items[Math.min(items.length - 1, 5)];
    if (pick) {
      const before = await page.evaluate((sel) => document.querySelector(sel)?.getAttribute('aria-label'), ROW);
      const t0 = await page.evaluate(() => performance.now());
      await pick.click();
      for (let k = 0; k < 200; k++) {
        const now = await page.evaluate((sel) => document.querySelector(sel)?.getAttribute('aria-label'), ROW);
        if (now && now !== before) break;
        await sleep(10);
      }
      out.categoryMs = Math.round(await page.evaluate(() => performance.now()) - t0);
    }
  } catch (e) { out.error = String(e); }
  console.log(JSON.stringify(out, null, 1));
  await browser.close(); server.kill(); mock.kill();
})();
