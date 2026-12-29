#!/usr/bin/env node
/**
 * Sports crests: how long from opening Sports until the crests of the cards on screen are painted, on a phone profile
 * with the CPU slowed down 6× (an entry-level Android phone), and whether a card ever shows a team's initials first
 * and then swaps in its crest.
 *
 *   npm run build && node scripts/perf/sports-crests-perf.cjs [label]
 *
 * Needs Playwright with Chromium where Node can resolve it (not a project dependency; PLAYWRIGHT_PATH to point at one)
 * and python3 (static server). DIST=<another build's apps/mobile/dist> measures another build (e.g. a baseline).
 * CPU=<rate> changes the throttling (default 6), RUNS=<n> the number of cold opens (default 3).
 *
 * What it does:
 *  1. starts scripts/mock-provider.mjs (its fictional sports guide) and serves the build with python http.server;
 *     the guide's football listings are renamed, for this measurement only, to clubs that have a bundled crest
 *     ("[Mock] Brasileirão Série A: Flamengo vs Palmeiras"…): fictional listings, real club names as team names;
 *  2. adds the mock as an Xtream source through the real form;
 *  3. RUNS times: reloads straight into #/sports with the CPU throttled and records, from the reload:
 *     - cardAt: the first event card painted,
 *     - crestsAt: every crest <img> of the cards in the viewport loaded (null: none ever was within 15 s); both are
 *       the start of the frame that saw it (equal: the crests came with the cards),
 *     - initialsFirst: badges that showed initials before a crest replaced them (should be 0 for bundled crests).
 * Prints JSON. Numbers depend on the machine: compare runs made on the same one.
 */
const { spawn } = require('child_process');
const path = require('path');
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');

const ROOT = path.resolve(__dirname, '../..');
const DIST = process.env.DIST || path.join(ROOT, 'apps/mobile/dist');
const APP_PORT = 8766, MOCK_PORT = 8788;
const MOCK = `http://localhost:${MOCK_PORT}`;
const BASE = `http://localhost:${APP_PORT}/`;
const CPU = Number(process.env.CPU || 6);
const RUNS = Number(process.env.RUNS || 3);
const label = process.argv[2] || 'run';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const median = (a) => { const v = a.filter((x) => x != null).sort((x, y) => x - y); return v.length ? v[Math.floor(v.length / 2)] : null; };

/** Mock listings renamed to clubs of the bundled set (fictional listings; real club names only as team names). */
const REAL_TEAMS = [
  ['Liga Mock: Mock FC Aurora vs Mock United', 'Brasileirão Série A: Flamengo vs Palmeiras'],
  ['Mock FC Aurora x Mock United', 'Flamengo x Palmeiras'],
  ['Liga Mock - Mock Aurora FC v Mock United', 'Brasileirão Série A - Flamengo v Palmeiras'],
  ['Liga Mock: Mock Cobalt vs Mock Ember', 'Brasileirão Série A: Santos vs Botafogo'],
  ['Resumo: Mock Cobalt vs Mock Ember', 'Resumo: Santos vs Botafogo'],
  ['Liga Mock: Mock Atlético Meridian vs Mock Harbour City', 'Liga Portugal: Benfica vs Sporting CP'],
  ['Antevisão: Mock Atlético Meridian vs Mock Harbour City', 'Antevisão: Benfica vs Sporting CP'],
  ['Liga Mock: Mock Riverside vs Mock FC Aurora', 'LaLiga: Real Madrid vs Barcelona'],
  ['Liga Mock: Mock United vs Mock Cobalt', 'Premier League: Arsenal vs Chelsea'],
  ['Liga Mock: Mock FC Aurora vs Mock United (R)', 'Brasileirão Série A: Flamengo vs Palmeiras (R)'],
  ['Taça Mock: Mock Vertex SC vs Mock Lumen FC - Meia-final', 'Copa do Brasil: Grêmio vs Internacional - Semifinal'],
];
const renameGuide = (xml) => REAL_TEAMS.reduce((s, [from, to]) => s.split(`[Mock] ${from}<`).join(`[Mock] ${to}<`), xml);

(async () => {
  const mock = spawn('node', [path.join(ROOT, 'scripts/mock-provider.mjs'), '--port', String(MOCK_PORT), '--channels', '160', '--movies', '72', '--series', '24', '--art', '1', '--guide-hours', '30'], { env: { ...process.env, QUIET: '1' }, stdio: 'ignore' });
  const server = spawn('python3', ['-m', 'http.server', String(APP_PORT), '-d', DIST], { stdio: 'ignore' });
  await sleep(1500);
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'pt-BR' });
  await ctx.addInitScript(() => { try { if (!localStorage.getItem('nexus.locale.v1')) localStorage.setItem('nexus.locale.v1', 'pt-BR'); } catch { /* */ } });
  await ctx.route(/xmltv\.php/, async (route) => { const res = await route.fetch(); await route.fulfill({ response: res, body: renameGuide(await res.text()) }); });
  // Watches every badge: when cards appear, when their crests are loaded, and whether one showed initials before a crest.
  await ctx.addInitScript(() => {
    window.__sports = { cardAt: null, crestsAt: null, initials: new WeakSet(), initialsFirst: 0 };
    // Both times are the frame's start: the layout this check forces must not count as time the crests took.
    const tick = (frame) => {
      const s = window.__sports;
      const cards = [...document.querySelectorAll('.sports-card')];
      if (cards.length && s.cardAt == null) s.cardAt = frame;
      const vh = window.innerHeight;
      const badges = cards.filter((c) => { const r = c.getBoundingClientRect(); return r.bottom > 0 && r.top < vh; }).flatMap((c) => [...c.querySelectorAll('.sports-badge')]);
      let imgs = 0, done = 0;
      for (const b of badges) {
        const img = b.querySelector('img');
        const mono = b.querySelector('.sports-badge__mono');
        const monoShown = !!mono && getComputedStyle(mono).visibility !== 'hidden';
        if (monoShown && !img) s.initials.add(b);
        if (img) { imgs++; if (img.complete && img.naturalWidth > 0) { done++; if (s.initials.has(b) && !b.dataset.counted) { b.dataset.counted = '1'; s.initialsFirst++; } } }
      }
      if (imgs && done === imgs && s.crestsAt == null) s.crestsAt = frame;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const page = await ctx.newPage();
  const out = { label, cpu: CPU, runs: [] };
  try {
    await page.goto(`${BASE}#/sources/new`); await sleep(1500);
    const typeInto = async (sel, v) => { await page.locator(sel).click(); await page.keyboard.type(v); };
    await typeInto('input[data-field="server"]', MOCK);
    await typeInto('input[data-field="username"]', 'mock');
    await typeInto('input[data-field="password"]', 'mock');
    await page.locator('input[type=checkbox]').last().check();
    await page.locator('button[type=submit]').click();
    await page.waitForURL(/#\/home/, { timeout: 120000 }); await sleep(4000);
    const cdp = await ctx.newCDPSession(page);
    for (let i = 0; i < RUNS; i++) {
      await page.goto(`${BASE}#/sports`);
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU });
      await page.reload();
      const t0 = Date.now();
      while (Date.now() - t0 < 15000) {
        const s = await page.evaluate(() => ({ cardAt: window.__sports?.cardAt, crestsAt: window.__sports?.crestsAt }));
        if (s.crestsAt != null) break;
        await sleep(100);
      }
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
      const r = await page.evaluate(() => ({ cardAt: window.__sports.cardAt, crestsAt: window.__sports.crestsAt, initialsFirst: window.__sports.initialsFirst, crestImgs: document.querySelectorAll('.sports-card .sports-badge img').length }));
      out.runs.push(Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === 'number' ? Math.round(v) : v])));
    }
    out.median = { cardAt: median(out.runs.map((r) => r.cardAt)), crestsAt: median(out.runs.map((r) => r.crestsAt)), initialsFirst: median(out.runs.map((r) => r.initialsFirst)) };
  } catch (e) { out.error = String(e); }
  console.log(JSON.stringify(out, null, 2));
  await browser.close(); server.kill(); mock.kill();
})();
