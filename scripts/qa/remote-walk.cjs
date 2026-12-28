#!/usr/bin/env node
/**
 * Remote-control (D-pad) smoke walk over every top-level screen (docs/tv-navigation.md).
 *
 *   npm run build && node scripts/qa/remote-walk.cjs [--screens home,live,...] [--json out.json]
 *
 * Needs Playwright with Chromium resolvable by Node (not a project dependency; or set PLAYWRIGHT_PATH)
 * and python3 (static server). DIST=<another build's apps/mobile/dist> walks another build.
 *
 * On a TV-sized Chromium (960×540 CSS px, `pointer: none`, so the app is in remote mode) it adds the mock
 * provider as an Xtream source through the real form, seeds a little library state (two favourite channels,
 * one film in progress) in the app's own storage, then on each screen presses arrow keys only:
 *   - Down until the end of the screen, with Right ×3 / Left ×3 bursts on the way (rails, grids, rows);
 *   - Up until focus is in the app header (it must get there: no trap at the top of a screen);
 *   - Left / Right across the header row.
 * After every key press it checks that focus is on a real control (never <body>), that the control is
 * inside the viewport, and that it shows a visible focus indicator (outline, ring or a ringed child). Down
 * pressed while focus does not move and the screen can still scroll counts as a trap. It also reports how
 * many of the screen's controls were reached. Exits 1 when any check failed.
 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');

const ROOT = path.resolve(__dirname, '../..');
const DIST = process.env.DIST || path.join(ROOT, 'apps/mobile/dist');
const APP_PORT = 8767, MOCK_PORT = 8789;
const MOCK = `http://localhost:${MOCK_PORT}`;
const BASE = `http://localhost:${APP_PORT}/`;
const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Screens walked: route, and an optional step that opens something first (detail sheet, search). */
const SCREENS = [
  { name: 'home', route: '#/home', downs: 14 },
  { name: 'live', route: '#/live', downs: 16 },
  { name: 'cinema', route: '#/cinema', downs: 12 },
  { name: 'series', route: '#/series', downs: 12 },
  { name: 'guide', route: '#/guide', downs: 10 },
  { name: 'sports', route: '#/sports', downs: 4 },
  { name: 'settings', route: '#/settings', downs: 24 },
  { name: 'settings-player', route: '#/settings/player', downs: 30 },
  { name: 'settings-parental', route: '#/settings/parental', downs: 16 },
  { name: 'settings-about', route: '#/settings/about', downs: 10 },
  { name: 'settings-backup', route: '#/settings/backup', downs: 14 },
  { name: 'settings-organize', route: '#/settings/organize', downs: 8 },
  { name: 'settings-reminders', route: '#/settings/reminders', downs: 6 },
  { name: 'settings-updates', route: '#/settings/updates', downs: 10 },
  { name: 'sources', route: '#/sources', downs: 8 },
  { name: 'detail-movie', route: '#/cinema?item=xtvod%3A50000', downs: 8, dialog: true },
  { name: 'detail-series', route: '#/series?item=xtseries%3A80000', downs: 14, dialog: true },
  { name: 'search', route: '#/home', open: 'search', downs: 8, dialog: true },
];

/** Runs in the page: what is focused, is it visible, in the viewport and ringed. */
function probe() {
  const el = document.activeElement;
  if (!el || el === document.body || el === document.documentElement) return { ok: false, problem: 'no-focus' };
  const describe = (e) => {
    const label = e.getAttribute('aria-label') || e.getAttribute('title') || (e.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    return `${e.tagName.toLowerCase()}${e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\s+/).slice(0, 2).join('.') : ''} "${label}"`;
  };
  const r = el.getBoundingClientRect();
  const W = innerWidth, H = innerHeight, tol = 3;
  // Inside the viewport: wholly, or (a control larger than the space left, e.g. a 2-hour programme in the
  // guide) with its start edge inside and a good part of it visible.
  const visW = Math.min(r.right, W) - Math.max(r.left, 0), visH = Math.min(r.bottom, H) - Math.max(r.top, 0);
  const inView = r.width > 0 && r.height > 0 && r.left >= -tol && r.top >= -tol
    && (r.right <= W + tol || visW >= Math.min(r.width, W * 0.25)) && (r.bottom <= H + tol || visH >= Math.min(r.height, 40));
  const ringed = (e) => {
    const s = getComputedStyle(e);
    const outline = s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 1 && s.outlineColor !== 'rgba(0, 0, 0, 0)';
    const shadow = s.boxShadow && s.boxShadow !== 'none';
    return outline || shadow;
  };
  // The ring may sit on the control or on a child drawn for it (card media, avatar, label pill).
  let visible = ringed(el);
  if (!visible) for (const c of el.querySelectorAll('*')) { if (ringed(c) && c.getBoundingClientRect().width > 0) { visible = true; break; } }
  const main = document.getElementById('main');
  const canScroll = !!main && main.scrollTop < main.scrollHeight - main.clientHeight - 4;
  const scrollTop = main ? main.scrollTop : 0;
  const zone = el.closest('[data-nav-zone="topbar"], .nx-tv-topbar') ? 'topbar' : el.closest('dialog[open]') ? 'dialog' : main && main.contains(el) ? 'main' : 'other';
  const id = `${describe(el)}@${Math.round(r.left)},${Math.round(r.top + (main ? main.scrollTop : 0))}`;
  const problem = !inView ? 'out-of-viewport' : !visible ? 'no-visible-focus' : undefined;
  return { ok: !problem, problem, el: describe(el), id, zone, canScroll, scrollTop, rect: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)] };
}

/** Focusable controls on the screen (main or the open dialog), for the coverage figure. */
function countControls(dialog) {
  const scope = dialog ? [...document.querySelectorAll('dialog[open]')].at(-1) : document.getElementById('main');
  if (!scope) return 0;
  const sel = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
  return [...scope.querySelectorAll(sel)].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !e.closest('[inert], [hidden], [aria-hidden="true"]'); }).length;
}

async function walk(page, screen) {
  const issues = [];
  const seen = new Set();
  let steps = 0;
  let last;
  const press = async (key) => {
    await page.keyboard.press(key);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    await sleep(40);
    const p = await page.evaluate(probe);
    steps++;
    if (p.id && p.zone !== 'topbar') seen.add(p.id);
    // Down with nothing focusable below scrolls the screen to show the rest (trailing text, read-only
    // options): focus stays parked on its control. Not a failure while the next Up brings it back.
    const parked = key === 'ArrowDown' && last && p.el === last.el && p.scrollTop !== last.scrollTop && p.problem === 'out-of-viewport';
    if (!p.ok && !parked) issues.push({ step: steps, key, problem: p.problem, el: p.el, rect: p.rect });
    last = p;
    if (process.env.TRACE) console.log(`      ${key.padEnd(10)} ${p.zone.padEnd(6)} ${p.el ?? p.problem} [${(p.rect || []).join(',')}] s=${p.scrollTop}`);
    return p;
  };
  await page.goto(`${BASE}${screen.route}`);
  await sleep(1800);
  if (screen.open === 'search') {
    await page.evaluate(() => document.querySelector('.app-header__action[aria-label]')?.focus());
    await page.keyboard.press('Enter');
    await sleep(500);
  }
  if (screen.dialog) await page.waitForSelector('dialog[open]', { timeout: 8000 }).catch(() => issues.push({ step: 0, problem: 'dialog-did-not-open' }));
  let p = await page.evaluate(probe);
  last = p;
  if (!p.ok) issues.push({ step: 0, key: '(initial)', problem: p.problem, el: p.el, rect: p.rect });
  if (p.id && p.zone !== 'topbar') seen.add(p.id);
  const total = await page.evaluate(countControls, !!screen.dialog);

  // Down through the screen, with sideways bursts in rails / grids / rows.
  let still = 0;
  for (let i = 0; i < screen.downs; i++) {
    const before = p.id, scrolled = p.scrollTop;
    p = await press('ArrowDown');
    const moved = p.id !== before || p.scrollTop !== scrolled;
    // Sideways: into the row and back (a rail, a grid row, a channel's buttons); now and then all the way
    // left (into a sidebar of filters) and back right into the collection.
    if (i % 6 === 5) {
      for (let k = 0; k < 4; k++) await press('ArrowLeft');
      p = await press('ArrowRight');
    } else if (i % 2 === 0) {
      for (let k = 0; k < 3; k++) await press('ArrowRight');
      for (let k = 0; k < 2; k++) p = await press('ArrowLeft');
    }
    if (!moved) {
      still++;
      if (still >= 2 && p.canScroll && !screen.dialog) { issues.push({ step: steps, key: 'ArrowDown', problem: 'trap: Down does not move while the screen scrolls further', el: p.el }); break; }
    } else still = 0;
    if (still >= 3) break; // the end of the screen
  }
  // Back up: the app header must be reached (dialogs keep focus inside, so stop at their top).
  let reachedTop = false;
  for (let i = 0; i < screen.downs * 4 + 10; i++) {
    const before = p.id;
    p = await press('ArrowUp');
    if (p.zone === 'topbar') { reachedTop = true; break; }
    if (screen.dialog && p.id === before) { reachedTop = true; break; }
    if (p.id === before) { issues.push({ step: steps, key: 'ArrowUp', problem: 'trap: Up does not move and focus is not in the header', el: p.el }); break; }
  }
  if (!reachedTop) issues.push({ step: steps, problem: 'Up never reached the header' });
  if (!screen.dialog) {
    for (let k = 0; k < 9; k++) await press('ArrowRight');
    for (let k = 0; k < 9; k++) await press('ArrowLeft');
    p = await press('ArrowDown');
    if (p.zone !== 'main') issues.push({ step: steps, key: 'ArrowDown', problem: 'Down from the header did not enter the screen', el: p.el });
  }
  return { screen: screen.name, steps, reached: seen.size, controls: total, issues };
}

(async () => {
  const only = arg('screens')?.split(',');
  const mock = spawn('node', [path.join(ROOT, 'scripts/mock-provider.mjs'), '--port', String(MOCK_PORT), '--channels', '300', '--movies', '120', '--series', '40', '--images', '1', '--guide-hours', '6'], { env: { ...process.env, QUIET: '1' }, stdio: 'ignore' });
  const server = spawn('python3', ['-m', 'http.server', String(APP_PORT), '-d', DIST], { stdio: 'ignore' });
  await sleep(1500);
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 1 });
  await page.addInitScript(() => {
    const mm = window.matchMedia.bind(window);
    window.matchMedia = (q) => (q.includes('pointer: none') ? { matches: true, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} } : mm(q));
    try { localStorage.setItem('nexus.locale.v1', 'pt-PT'); } catch { /* storage unavailable */ }
  });
  const report = { viewport: '960x540', screens: [] };
  let failed = false;
  try {
    await page.goto(BASE); await sleep(2500);
    await page.goto(`${BASE}#/sources/new`); await sleep(800);
    await page.getByText(/Xtream/).first().click();
    const typeInto = async (loc, v) => { await loc.click(); await page.keyboard.type(v); };
    await typeInto(page.getByRole('textbox', { name: /^servidor/i }), MOCK);
    await typeInto(page.getByRole('textbox', { name: /^(nome de )?utilizador/i }), 'mock');
    await typeInto(page.locator('input[type=password]'), 'mock');
    await page.locator('input[type=checkbox]').last().check();
    await page.getByRole('button', { name: /adicionar fonte/i }).click();
    await page.waitForURL(/#\/home/, { timeout: 120000 });
    // A little library state in the app's own storage (as the player and the star buttons save it).
    // Channel keys are "<source id>:xt:<stream id>": the source id is read from its Sources entry.
    await page.goto(`${BASE}#/sources`); await sleep(1200);
    await page.locator('.source-card__main', { hasText: /localhost|mock/i }).first().click();
    await page.waitForURL(/#\/sources\/[^/]+$/);
    const src = decodeURIComponent(new URL(page.url()).hash.replace(/^#\/sources\//, ''));
    await page.evaluate((id) => {
      const lib = JSON.parse(localStorage.getItem('nexus.library.v1') || '{}');
      const now = Date.now();
      lib.version = 2;
      lib.favoriteChannels = [`${id}:xt:1001`, `${id}:xt:1002`];
      lib.progress = { 'xtvod:50003': { position: 1500, duration: 6000, updatedAt: now - 60000 } };
      localStorage.setItem('nexus.library.v1', JSON.stringify(lib));
    }, src);
    await page.goto(`${BASE}#/home`); await page.reload(); await sleep(2500);
    for (const s of SCREENS) {
      if (only && !only.includes(s.name)) continue;
      const r = await walk(page, s);
      report.screens.push(r);
      if (r.issues.length) failed = true;
      const status = r.issues.length ? `FAIL (${r.issues.length})` : 'ok';
      console.log(`${s.name.padEnd(20)} ${status.padEnd(10)} steps ${String(r.steps).padStart(3)} · reached ${r.reached}/${r.controls} controls`);
      for (const i of r.issues.slice(0, 8)) console.log(`    #${i.step} ${i.key ?? ''} ${i.problem}${i.el ? ` — ${i.el}` : ''}${i.rect ? ` [${i.rect.join(',')}]` : ''}`);
    }
  } catch (e) { report.error = String(e); failed = true; console.error(e); }
  const out = arg('json');
  if (out) fs.writeFileSync(out, JSON.stringify(report, null, 1));
  await browser.close(); server.kill(); mock.kill();
  process.exit(failed ? 1 : 0);
})();
