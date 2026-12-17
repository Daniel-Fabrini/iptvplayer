#!/usr/bin/env node
/**
 * Live TV channel-logo loading on a phone-sized Chromium (412×915), with dead logo hosts.
 *
 *   npm run build && node scripts/perf/live-logos-perf.cjs [label]
 *
 * DIST=<another build's apps/mobile/dist> measures another build; DEAD=<N> (default 4) makes one logo in N
 * hang forever on another host and one in N a 404 (scripts/mock-provider.mjs --dead-logos); IMG_DELAY=<ms>
 * slows the good logos; MISSING=<N> sets the 404 share separately (0: none). Needs Playwright with Chromium and python3, like tv-perf.cjs.
 *
 * Measures, for the rows on screen: time until every logo that can load has loaded (first open), and the
 * same after scrolling 6 screens down and jumping back to the top (rows remount; logos are in the HTTP cache).
 * "Loaded" = an <img> inside .nx-logo that is complete with naturalWidth > 0, in the viewport.
 */
const { spawn } = require('child_process');
const path = require('path');
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');

const ROOT = path.resolve(__dirname, '../..');
const DIST = process.env.DIST || path.join(ROOT, 'apps/mobile/dist');
const APP_PORT = 8766, MOCK_PORT = 8788;
const MOCK = `http://localhost:${MOCK_PORT}`;
const BASE = `http://localhost:${APP_PORT}/`;
const DEAD = process.env.DEAD ?? '4';
const label = process.argv[2] || 'run';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const mock = spawn('node', [path.join(ROOT, 'scripts/mock-provider.mjs'), '--port', String(MOCK_PORT), '--channels', '3000', '--images', '1', '--dead-logos', DEAD, '--missing-logos', process.env.MISSING ?? DEAD, '--img-delay', process.env.IMG_DELAY || '150', '--guide-hours', '2'], { env: { ...process.env, QUIET: '1' }, stdio: 'ignore' });
  const server = spawn('python3', ['-m', 'http.server', String(APP_PORT), '-d', DIST], { stdio: 'ignore' });
  await sleep(1500);
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  const out = { label, dead: `1 in ${DEAD} hangs, 1 in ${process.env.MISSING ?? DEAD} is 404` };
  // Visible logo tiles: [loaded, total rows, expected-loadable] — expected comes from the row's channel number.
  const probe = () => page.evaluate((dead) => {
    // Only rows the list's own scroll box shows (the bottom navigation covers the rest of the window).
    let box = document.querySelector('.nx-channel');
    while (box && !(box.scrollHeight > box.clientHeight + 10 && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
    const top = box ? Math.max(0, box.getBoundingClientRect().top) : 0;
    const vh = box ? Math.min(innerHeight, box.getBoundingClientRect().bottom) : innerHeight;
    let loaded = 0, rows = 0, expect = 0;
    for (const el of document.querySelectorAll('.nx-channel .nx-logo')) {
      const r = el.getBoundingClientRect();
      if (r.top + r.height / 2 <= top || r.top + r.height / 2 >= vh || r.height === 0) continue;
      rows++;
      const img = el.querySelector('img');
      if (img && img.complete && img.naturalWidth > 0) loaded++;
      const name = el.closest('.nx-channel')?.querySelector('.nx-channel__main')?.getAttribute('aria-label') ?? '';
      if (window.__logoOk?.(name, dead) !== false) expect++;
    }
    return { loaded, rows, expect };
  }, Number(DEAD));
  const waitAll = async (limit = 20000) => {
    const t0 = Date.now();
    let s;
    for (;;) {
      s = await probe();
      if ((s.rows > 0 && s.loaded >= s.expect) || Date.now() - t0 > limit) break;
      await sleep(50);
    }
    const r = { ms: Date.now() - t0, ...s, timedOut: s.loaded < s.expect };
    if (r.timedOut && process.env.DEBUG) r.pending = await page.evaluate(() => [...document.querySelectorAll('.nx-channel .nx-logo')].filter((el) => { const b = el.getBoundingClientRect(); return b.bottom > 0 && b.top < innerHeight; }).map((el) => `${el.closest('.nx-channel').querySelector('.nx-channel__main').getAttribute('aria-label').slice(0, 40)} | ${el.querySelector('img')?.src ?? 'no img'} ${el.querySelector('img')?.complete}`));
    return r;
  };
  try {
    await page.goto(BASE); await sleep(2000);
    await page.goto(`${BASE}#/sources/new`); await sleep(800);
    await page.getByText(/Xtream/).first().click();
    const typeInto = async (loc, v) => { await loc.click(); await page.keyboard.type(v); };
    await typeInto(page.getByRole('textbox', { name: /^server/i }), MOCK);
    await typeInto(page.getByRole('textbox', { name: /^username/i }), 'mock');
    await typeInto(page.locator('input[type=password]'), 'mock');
    await page.locator('input[type=checkbox]').last().check();
    await page.getByRole('button', { name: /add source/i }).click();
    await page.waitForURL(/#\/home/, { timeout: 120000 });
    // Which channel names have a loadable logo: read the mock's own list (stream_icon per name).
    const streams = await (await fetch(`${MOCK}/player_api.php?username=mock&password=mock&action=get_live_streams`)).json();
    const ok = {};
    for (const s of streams) ok[s.name] = !!s.stream_icon && !/\/hang\/|\/missing\//.test(s.stream_icon);
    await page.evaluate((ok) => { window.__logoOk = (label) => { const n = Object.keys(ok).find((k) => label.startsWith(k + ',') || label === k || label.startsWith(k + ' (')); return n === undefined ? undefined : ok[n]; }; }, ok);
    // Fresh page load so nothing is in the memory cache; the HTTP cache is cleared too.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Network.clearBrowserCache');
    await page.goto(`${BASE}#/live`);
    await page.reload();
    await page.evaluate((ok) => { window.__logoOk = (label) => { const n = Object.keys(ok).find((k) => label.startsWith(k + ',') || label === k || label.startsWith(k + ' (')); return n === undefined ? undefined : ok[n]; }; }, ok);
    await page.waitForSelector('.nx-channel .nx-logo', { timeout: 60000 });
    out.firstScreen = await waitAll();
    // Scroll down 6 screens (one screen every 300 ms), then measure each stop and the return to the top.
    const scroller = await page.evaluateHandle(() => { let el = document.querySelector('.nx-channel'); while (el && !(el.scrollHeight > el.clientHeight + 10 && /auto|scroll/.test(getComputedStyle(el).overflowY))) el = el.parentElement; return el || document.scrollingElement; });
    for (let i = 0; i < 6; i++) { await scroller.evaluate((el) => el.scrollBy(0, el.clientHeight)); await sleep(300); }
    out.afterScroll = await waitAll();
    await scroller.evaluate((el) => el.scrollTo(0, 0));
    out.backToTop = await waitAll();
  } catch (e) {
    out.error = String(e && e.message || e).slice(0, 300);
  } finally {
    await browser.close(); mock.kill(); server.kill();
  }
  console.log(JSON.stringify(out));
})();
