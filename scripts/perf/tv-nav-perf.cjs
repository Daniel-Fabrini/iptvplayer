#!/usr/bin/env node
/**
 * D-pad scrolling profile on a TV-sized Chromium with a throttled CPU (docs/tv-navigation.md,
 * "Performance (round 4)").
 *
 *   npm run build && node scripts/perf/tv-nav-perf.cjs [label]
 *
 * Same requirements as tv-perf.cjs (Playwright with Chromium resolvable by Node, python3). Env:
 *   DIST=<another build's apps/mobile/dist>   measure another build (baseline);
 *   CPU=6                                     CPU slowdown (Chrome DevTools throttling), 4–6 ≈ a TV box;
 *   PROFILE=<scenario>                         also records a CPU profile of that scenario and prints the
 *                                             functions with the most self time (build with --minify false).
 *
 * Mock provider: 20 000 channels, 21 000 movies, 3 000 series, generated artwork for every item
 * (600×900 posters, 400×400 logos, like many providers) and a 2-hour guide. After adding it as an Xtream
 * source, for Home rails, the Cinema grid, the Series grid and the Live TV list it focuses the first item and
 * holds an arrow key (one key every 120 ms, like a remote's auto-repeat), then reports per scenario:
 *   stepMs median/p95   key press → focus moved and two frames painted;
 *   longTasks/longTaskMs main-thread tasks over 50 ms during the run (count / total);
 *   droppedFrames       frames missed against 60 Hz, from requestAnimationFrame gaps;
 *   images              image requests made during the run.
 */
const { spawn } = require('child_process');
const path = require('path');
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');

const ROOT = path.resolve(__dirname, '../..');
const DIST = process.env.DIST || path.join(ROOT, 'apps/mobile/dist');
const CPU = Number(process.env.CPU || 6);
const APP_PORT = 8766, MOCK_PORT = 8788;
const MOCK = `http://localhost:${MOCK_PORT}`;
const BASE = `http://localhost:${APP_PORT}/`;
const label = process.argv[2] || 'run';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const SCENARIOS = [
  { name: 'home-rail-right', path: '#/home', first: '.screen--home .nx-rail .nx-card', key: 'ArrowRight', steps: 20 },
  { name: 'home-down', path: '#/home', first: '.screen--home .nx-rail .nx-card', key: 'ArrowDown', steps: 8 },
  { name: 'cinema-grid-down', path: '#/cinema', first: '.poster-grid .nx-card', key: 'ArrowDown', steps: 30 },
  { name: 'series-grid-down', path: '#/series', first: '.poster-grid .nx-card', key: 'ArrowDown', steps: 20 },
  { name: 'live-list-down', path: '#/live', first: '.vlist .nx-channel__main', key: 'ArrowDown', steps: 60 },
];

(async () => {
  const mock = spawn('node', [path.join(ROOT, 'scripts/mock-provider.mjs'), '--port', String(MOCK_PORT), '--channels', '20000', '--movies', '21000', '--series', '3000', '--images', '1', '--guide-hours', '2'], { env: { ...process.env, QUIET: '1' }, stdio: 'ignore' });
  const server = spawn('python3', ['-m', 'http.server', String(APP_PORT), '-d', DIST], { stdio: 'ignore' });
  await sleep(1500);
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  await page.addInitScript(() => {
    const mm = window.matchMedia.bind(window);
    window.matchMedia = (q) => (q.includes('pointer: none') ? { matches: true, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} } : mm(q));
    window.__lt = [];
    try { new PerformanceObserver((l) => window.__lt.push(...l.getEntries().map((e) => e.duration))).observe({ type: 'longtask', buffered: false }); } catch { /* no long tasks API */ }
  });
  const out = { label, cpuThrottle: CPU, scenarios: {} };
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
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU });

    for (const s of SCENARIOS) {
      await page.goto(`${BASE}${s.path}`);
      // Movies (Module 3) and Series (Module 4) open on rails: the poster grid is "See all" of the all-titles rail.
      if ((s.path === '#/cinema' || s.path === '#/series') && !(await page.waitForSelector(s.first, { timeout: 6000 }).catch(() => null))) {
        await page.click('[data-see-all="all"]', { timeout: 60000 });
      }
      await page.waitForSelector(s.first, { timeout: 120000 });
      await sleep(2500); // initial images and guide settle
      if (process.env.PROFILE === s.name) { await cdp.send('Profiler.enable'); await cdp.send('Profiler.start'); }
      out.scenarios[s.name] = await page.evaluate(async ({ first, key, steps }) => {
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
        await new Promise((r) => setTimeout(r, 1000)); // images requested by the last steps decode
        running = false;
        const sorted = [...stepMs].sort((a, b) => a - b);
        const q = (p) => (sorted.length ? Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]) : null);
        return {
          moves: stepMs.length,
          stepMsMedian: q(0.5), stepMsP95: q(0.95), stepMsMax: q(1),
          longTasks: window.__lt.length, longTaskMs: Math.round(window.__lt.reduce((a, b) => a + b, 0)),
          droppedFrames: Math.round(frames.reduce((a, d) => a + Math.max(0, Math.round(d / 16.7) - 1), 0)),
          frames: frames.length,
          images: performance.getEntriesByType('resource').filter((e) => e.initiatorType === 'img').length,
        };
      }, s);
      if (process.env.PROFILE === s.name) {
        const { profile } = await cdp.send('Profiler.stop');
        const self = new Map();
        const dt = profile.timeDeltas; const byId = new Map(profile.nodes.map((n) => [n.id, n]));
        profile.samples.forEach((id, i) => { const n = byId.get(id); const k = `${n.callFrame.functionName || '(anon)'} ${n.callFrame.url.split('/').pop()}:${n.callFrame.lineNumber}`; self.set(k, (self.get(k) ?? 0) + (dt[i] ?? 0) / 1000); });
        out.profile = [...self.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30).map(([k, v]) => `${Math.round(v)}ms ${k}`);
      }
    }
  } catch (e) { out.error = String(e); }
  console.log(JSON.stringify(out, null, 1));
  await browser.close(); server.kill(); mock.kill();
})();
