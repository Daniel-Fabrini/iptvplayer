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
 *
 * `live-remote` (Module 2) walks Live TV's own paths with the same checks after every key, plus where focus
 * must land: the first row on opening; 30 rows down and back with the list scrolling (focus never lost);
 * Right into the preview hero (Watch now), across its actions and down to its schedule, Left back to the same
 * row; Up from the list to the toolbar, across the toolbar, Up to the header's "Live" tab; Left into the
 * categories and Right back; the Menu key on a row opens the options sheet (Back returns to the row); the
 * country chooser opens its sheet (Back returns to it).
 *
 * `movies-remote` (Module 3) walks Movies with the same checks after every key, plus where focus must land: the
 * hero's Play on opening; Up to the toolbar, across it, Up to the header's "Movies" tab and back down; Down through
 * the rails (a rail moves sideways keeping the focused card whole) and Up back to Play; the categories, sort and
 * filters sheets (focus inside, Back returns to their button); "See all" at the end of the all-titles rail opens
 * the poster grid; 36 rows down (more than three revealed pages) and back; Left into the category column and back;
 * OK on a poster opens its details page on Play; across every action; the trailer and its Back; Down to the cast,
 * the photos (the viewer, Left / Right, Back) and the suggestions, Up back to the actions; "Add to list" with a list
 * created through the field; Play → Back lands on Resume; Escape closes the page on the poster that opened it.
 *
 * `series-remote` (Module 4) walks Series with the same checks after every key, plus where focus must land: the
 * hero's Play on opening; Up to the toolbar and the header's "Series" tab and back; Down through the rails and Up
 * back to Play; the categories sheet (Back returns to its button); "See all" of the all-titles rail opens the grid
 * (rows down and back, Left into the category column and back); OK on a poster opens its details page on Continue /
 * Play (once the episodes are known); across the actions; Down onto the season pills, entered on the season shown;
 * Right shows the next season; Down into its episodes, row by row; Right to an episode's tick and Left back; the
 * Menu key opens the episode's options (focus inside, Back returns to the row); Up from the first row returns to
 * the pills on the season shown; the trailer and its Back; the photos viewer (Left / Right, Back); "Add to list"
 * and its Back; OK on an episode plays it and Back from the player lands on that episode; Escape closes the page on
 * the poster that opened it.
 *
 * `guide-remote` (Module 5) walks the TV guide grid with the same checks after every key, plus where focus must land:
 * the programme on air on the first row on opening; Right through the row (the grid scrolls by time, the row stays);
 * Down / Up through 20 channels and back (the grid, not the screen, scrolls; Down then Up returns to the same
 * programme: the time is kept); Page down; Left until the channel column, Left there goes back in time, Right back into
 * the programmes; Up from
 * the first row to the toolbar, across it, Up to the header's "Guide" tab, Down to the toolbar and Down into the grid
 * on the selected programme; OK on a future programme opens its details (Back returns to it); Menu on the programme
 * on air opens its details; "Amanhã" moves the grid to tomorrow, "Agora" back to now; a channel without guide is one
 * "Sem informação" cell; OK on the programme on air plays it and Back from the player returns to it. The mock's guide runs
 * 30 hours ahead, so tomorrow at this time has programmes whatever the hour of the walk.
 *
 * `sports-remote` (Module 6) walks the Sports hub with the same checks after every key, plus where focus must land: the
 * hero's primary action (Ver agora / Lembrar-me) on opening; Up to the toolbar (view switch, sport chips, Gerir
 * favoritos), across it, Up to the header's "Desporto" tab and back down to the hero; Down into the first rail (a rail
 * moves sideways and stops at its ends) and through every rail, Up back to the hero; Menu on a card opens the event's
 * options (focus inside, Back returns to the card); OK on a card opens the event's page on its primary action, Down to
 * the follow toggles and the "Onde ver" channel rows, Escape back to the card; "Calendário" opens the agenda on the event
 * live or next, rows down and back, Up to the day chips, "Amanhã" then Down lands on tomorrow's first event; OK on a row
 * opens its page and Escape returns to the row; "Ver agora" plays and Back from the player returns to it.
 *
 * `search-remote` (Module 7) walks the search screen with the same checks after every key, plus where focus must land:
 * OK on the header's search button opens it on the keyboard's first key; typing with the D-pad (moves + OK) fills the
 * field; Right past the keyboard's last column enters the results on the first card; Down through the result rails and
 * Up back; Left from a rail's first card returns to the key used last and Right goes back to the same card; Up from the
 * first row reaches the chips, then the header's search button (the current entry), Down returns; the "Filmes" chip
 * shows the grid, rows down, Left from the first column to the keyboard; OK on a film opens its page and Back from it
 * lands on the same card with the query kept; a person opens their titles and Escape returns to the person's card;
 * Escape in the results goes to the keyboard and Escape there leaves, focus back on the header's search button.
 *
 * `profiles-remote` (Module 7) walks the profile panel: OK on the header avatar opens it with focus inside; Down / Up
 * through its items never leave it; OK on "Modo incógnito" turns it on (the avatar shows the mark); Escape closes it
 * and focus returns to the avatar; it is turned off again the same way.
 *
 * `settings-remote` (Module 9) walks the settings hub and two of its pages with the same checks after every key, plus where
 * focus must land: the first row (Fontes) on opening; Down through the left column (Fontes e canais, Sistema) row by row
 * and Up back; Up from the first row reaches the header's Settings entry and Down returns to the row; Right crosses to
 * the right column (Leitor) and Left comes back; "Idioma" opens its sheet on the language in use (Up / Down stay inside,
 * Escape closes it on the row); OK on "Leitor" opens the player settings (focus on the page), Down through its options,
 * Back returns to the same row of the hub.
 *
 * `parental-remote` (Module 9) creates the PIN with the TV numeric pad (OK on "Criar PIN": focus on the pad's first key,
 * the remote's digits type, the submit button takes focus once both entries are full), opens the child-profile editor
 * (focus inside, Right from an item jumps to Guardar and Left returns, Escape closes it on its row), then reloads the app
 * (the page locks again): the pad has focus, arrows move key by key (Right, Down, Left, Up), a wrong PIN is refused and
 * the page stays locked, the right PIN opens it. The PIN is removed from storage at the end (later walks start clean).
 *
 * `sources-remote` (Module 9) walks Sources (focus on the first control, Down through the refresh banner and the cards,
 * Right from a card to its switch and Left back), opens the mock source (OK) and walks its page down the left column and
 * across into the right one, Up to the back button and the header; then the Xtream form (tabs, Down through the fields to
 * the declaration and "Adicionar fonte", text fields stay read-only until OK) and the channel manager (rows of the long
 * list one by one, Right across a row's buttons, Left back). The probe runs after every key.
 *
 * `splash-remote` (Module 10): a healthy start shows the monogram on the centre of the screen (where the Android launch
 * icon and index.html's boot splash put it) and reaches Home; a failed start (reading the saved catalogue is made to
 * fail by an init script, only while sessionStorage 'qa.breakStore' is set) focuses "Tentar novamente", Right / Left
 * (and Down / Up) move along the three actions and stop at the ends, arrows never scroll the splash, OK on "Continuar
 * sem carregar" opens Home with focus on a control there.
 *
 * `welcome-remote` (Module 10) walks the first-run welcome twice — in the browser and with a stand-in for a TV shell that
 * offers phone pairing — : the first choice is focused on opening (the phone / QR code on the TV), Down reaches every way
 * to add a list (phone, Xtream, M3U link, M3U file), Left / Right never lose focus, Up from the first choice reaches the
 * header and Down returns; OK on "Ligação da lista" opens the form on the M3U link kind and Back returns to that choice.
 *
 * `license-remote` (Module 10) uses a stand-in for the Android shell (licenseInfo() returns the licence JSON of each
 * state, billingBuy / billingRestore are only recorded, the shell's fetch is answered from the mock): the paywall
 * focuses "Comprar", Right reaches "Restaurar compra" and then the Settings / About rows, Down / Up between them, Left
 * returns, Up reaches the header and Down comes back; OK on "Comprar" asks Play (recorded); "Definições" opens while
 * locked and Back returns to the paywall on that row. The licence check gives way to the screen when the trial is
 * confirmed (the next key lands on a control); the trial card on Home is reached with Down, Right crosses Comprar /
 * Restaurar / close, and closing it hands focus to the next control; Settings → Sobre reaches the licence actions.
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
  { name: 'live-remote', route: '#/live', custom: walkLive },
  { name: 'cinema', route: '#/cinema', downs: 12 },
  { name: 'movies-remote', route: '#/cinema', custom: walkMovies },
  { name: 'series', route: '#/series', downs: 12 },
  { name: 'series-remote', route: '#/series', custom: walkSeries },
  { name: 'guide', route: '#/guide', downs: 10 },
  { name: 'guide-remote', route: '#/guide', custom: walkGuide },
  { name: 'sports', route: '#/sports', downs: 12 },
  { name: 'sports-remote', route: '#/sports', custom: walkSports },
  { name: 'settings', route: '#/settings', downs: 24 },
  { name: 'settings-player', route: '#/settings/player', downs: 30 },
  { name: 'settings-parental', route: '#/settings/parental', downs: 16 },
  { name: 'settings-about', route: '#/settings/about', downs: 10 },
  { name: 'settings-backup', route: '#/settings/backup', downs: 14 },
  { name: 'settings-organize', route: '#/settings/organize', downs: 8 },
  { name: 'settings-reminders', route: '#/settings/reminders', downs: 6 },
  { name: 'settings-updates', route: '#/settings/updates', downs: 10 },
  { name: 'sources', route: '#/sources', downs: 8 },
  { name: 'detail-movie', route: '#/cinema?item=xtvod%3A50000', downs: 8 },
  { name: 'detail-series', route: '#/series?item=xtseries%3A80000', downs: 14 },
  { name: 'search', route: '#/search', downs: 8 },
  { name: 'search-remote', route: '#/home', custom: walkSearch },
  { name: 'profiles-remote', route: '#/home', custom: walkProfiles },
  { name: 'settings-remote', route: '#/settings', custom: walkSettings },
  { name: 'sources-remote', route: '#/sources', custom: walkSourcesM9 },
  { name: 'parental-remote', route: '#/settings/parental', custom: walkParental },
  { name: 'splash-remote', route: '#/', custom: walkSplash },
  { name: 'welcome-remote', route: '#/welcome', custom: walkWelcome },
  { name: 'license-remote', route: '#/live', custom: walkLicense },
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
  // A text field's ring is drawn by its field wrapper (`:focus-within`).
  if (!visible) { const wrap = el.parentElement?.closest('.nx-search, .nx-field'); if (wrap && ringed(wrap)) visible = true; }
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
    // options): focus stays parked on its control, also while more Down presses at the end of the page change
    // nothing. Not a failure while the next Up brings it back (any other key must show the control again).
    const parked = key === 'ArrowDown' && last && p.el === last.el && p.problem === 'out-of-viewport' && (p.scrollTop !== last.scrollTop || !!last.parked);
    p.parked = !!parked;
    if (!p.ok && !parked) issues.push({ step: steps, key, problem: p.problem, el: p.el, rect: p.rect });
    last = p;
    if (process.env.TRACE) console.log(`      ${key.padEnd(10)} ${p.zone.padEnd(6)} ${p.el ?? p.problem} [${(p.rect || []).join(',')}] s=${p.scrollTop}`);
    return p;
  };
  await page.goto(`${BASE}${screen.route}`);
  await sleep(1800);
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

/** Live TV paths (Module 2): where focus lands, and the probe after every key. */
async function walkLive(page, screen) {
  const issues = [];
  const seen = new Set();
  let steps = 0;
  const state = () => page.evaluate(() => {
    const el = document.activeElement;
    const list = document.querySelector('.live-list');
    const row = el?.closest('.vlist__row');
    return {
      cls: typeof el?.className === 'string' ? el.className : '',
      label: el?.getAttribute('aria-label') || (el?.textContent || '').trim().slice(0, 40),
      inRow: !!el?.matches('.vlist .nx-channel__main'),
      inHero: !!el?.closest('[data-nav-zone="aside"]'),
      inSidebar: !!el?.closest('[data-nav-zone="sidebar"]'),
      inToolbar: !!el?.closest('.live-toolbar'),
      inTopbar: !!el?.closest('[data-nav-zone="topbar"]'),
      current: el?.getAttribute('aria-current') === 'page',
      dialog: !!el?.closest('dialog[open]'),
      rowIndex: row ? Number(row.getAttribute('aria-posinset')) : -1,
      listScroll: list ? Math.round(list.scrollTop) : 0,
      mainScroll: Math.round(document.getElementById('main')?.scrollTop ?? 0),
    };
  });
  const press = async (key) => {
    await page.keyboard.press(key);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    await sleep(45);
    const p = await page.evaluate(probe);
    steps++;
    if (p.id && p.zone !== 'topbar') seen.add(p.id);
    if (!p.ok) issues.push({ step: steps, key, problem: p.problem, el: p.el, rect: p.rect });
    if (process.env.TRACE) console.log(`      ${key.padEnd(10)} ${p.zone.padEnd(6)} ${p.el ?? p.problem} [${(p.rect || []).join(',')}]`);
    return state();
  };
  const expect = (cond, problem, s) => { if (!cond) issues.push({ step: steps, problem, el: s?.label }); };

  // Nothing left open by an earlier screen (a sheet, the search).
  for (let i = 0; i < 3 && await page.evaluate(() => !!document.querySelector('dialog[open], [role="dialog"], [aria-modal="true"]')); i++) { await page.keyboard.press('Escape'); await sleep(300); }
  await page.goto(`${BASE}#/home`); await sleep(600);
  await page.goto(`${BASE}${screen.route}`);
  await page.waitForSelector('.vlist .nx-channel__main', { timeout: 30000 });
  await sleep(2000);
  let s = await state();
  expect(s.inRow && s.rowIndex === 1, 'opening Live did not focus the first channel row', s);
  const total = await page.evaluate(countControls, false);

  // 30 rows down and back: focus moves every time, stays visible, and the list (not the screen) scrolls.
  for (let i = 0; i < 30; i++) {
    const before = s.rowIndex;
    s = await press('ArrowDown');
    expect(s.inRow && s.rowIndex === before + 1, `Down did not move to the next row (${before} → ${s.rowIndex})`, s);
  }
  expect(s.listScroll > 0, 'the channel list did not scroll while going down', s);
  expect(s.mainScroll === 0, 'the screen scrolled instead of the list', s);
  for (let i = 0; i < 30; i++) {
    const before = s.rowIndex;
    s = await press('ArrowUp');
    expect(s.inRow && s.rowIndex === before - 1, `Up did not move to the previous row (${before} → ${s.rowIndex})`, s);
  }
  expect(s.listScroll === 0, 'the list did not scroll back to its top', s);

  // Preview hero: Right lands on Watch now; across its actions; down to the schedule; Left back to the same row.
  // A row with a guide (the hero then has its schedule).
  for (let i = 0; i < 12; i++) {
    s = await press('ArrowDown');
    if (await page.evaluate(() => !!document.activeElement?.closest('.live-row') && !document.activeElement.closest('.live-row').classList.contains('is-noguide'))) break;
  }
  const rowLabel = s.label, rowAt = s.rowIndex;
  s = await press('ArrowRight');
  expect(s.inHero && /live-hero__watch/.test(s.cls), 'Right from a row did not land on "Watch now" in the preview hero', s);
  for (let i = 0; i < 3; i++) s = await press('ArrowRight');
  expect(s.inHero, 'Right across the hero actions left the hero', s);
  s = await press('ArrowDown');
  expect(s.inHero && /live-hero__slot/.test(s.cls), 'Down from the hero actions did not reach the schedule', s);
  s = await press('ArrowUp');
  expect(s.inHero && !/live-hero__slot/.test(s.cls), 'Up from the schedule did not return to the actions', s);
  for (let i = 0; i < 4 && s.inHero; i++) s = await press('ArrowLeft');
  expect(s.inRow && s.label === rowLabel && s.rowIndex === rowAt, 'Left from the hero did not return to the row it shows', s);

  // Up from the first row: the toolbar, across it, then the header's current tab; Down returns to the row.
  for (let i = 0; i < 20 && s.inRow; i++) s = await press('ArrowUp');
  expect(s.inToolbar, 'Up from the first row did not reach the toolbar', s);
  const toolbarSeen = new Set([s.label]);
  for (let i = 0; i < 6; i++) { s = await press('ArrowRight'); if (s.inToolbar) toolbarSeen.add(s.label); }
  for (let i = 0; i < 6; i++) { s = await press('ArrowLeft'); if (s.inToolbar) toolbarSeen.add(s.label); }
  expect(toolbarSeen.size >= 4, `Left/Right reached only ${toolbarSeen.size} toolbar controls`, s);
  s = await press('ArrowUp');
  expect(s.inTopbar && s.current, 'Up from the toolbar did not reach the header\'s current tab', s);
  s = await press('ArrowDown');
  expect(!s.inTopbar, 'Down from the header did not return to the screen', s);
  s = await press('ArrowDown');
  expect(s.inRow || s.inSidebar, 'Down from the toolbar did not enter the list or the categories below it', s);
  if (s.inSidebar) s = await press('ArrowRight');
  expect(s.inRow, 'the list was not reachable from the toolbar', s);

  // Categories: Left from a row lands on the active category; walk them; Right returns to the list.
  s = await press('ArrowLeft');
  expect(s.inSidebar, 'Left from a row did not reach the categories', s);
  for (let i = 0; i < 4; i++) s = await press('ArrowDown');
  expect(s.inSidebar, 'Down in the categories left the column', s);
  for (let i = 0; i < 4; i++) s = await press('ArrowUp');
  s = await press('ArrowRight');
  expect(s.inRow, 'Right from the categories did not return to the list', s);

  // Options sheet (Menu key = hold OK): focus inside it, Down through its actions, Back returns to the row.
  const optionsRow = s.label;
  await page.keyboard.press('ContextMenu'); await sleep(500);
  s = await state();
  expect(s.dialog, 'the Menu key on a row did not open the options sheet', s);
  for (let i = 0; i < 5; i++) s = await press('ArrowDown');
  expect(s.dialog, 'Down left the options sheet', s);
  await page.keyboard.press('Escape'); await sleep(400);
  s = await state();
  expect(s.inRow && s.label === optionsRow, 'closing the options sheet did not return focus to the row', s);

  // Country sheet from the toolbar.
  for (let i = 0; i < 20 && s.inRow; i++) s = await press('ArrowUp');
  for (let i = 0; i < 6 && s.inToolbar && !/live-country__button/.test(s.cls); i++) s = await press(i < 3 ? 'ArrowLeft' : 'ArrowRight');
  if (/live-country__button/.test(s.cls)) {
    await page.keyboard.press('Enter'); await sleep(500);
    s = await state();
    expect(s.dialog, 'OK on the country chooser did not open its sheet', s);
    for (let i = 0; i < 4; i++) s = await press('ArrowDown');
    expect(s.dialog, 'Down left the country sheet', s);
    await page.keyboard.press('Escape'); await sleep(400);
    s = await state();
    expect(/live-country__button/.test(s.cls), 'closing the country sheet did not return focus to the chooser', s);
  } else issues.push({ step: steps, problem: 'the country chooser was not reachable in the toolbar', el: s.label });
  return { screen: screen.name, steps, reached: seen.size, controls: total, issues };
}

/** Movies paths (Module 3): where focus lands, and the probe after every key. */
async function walkMovies(page, screen) {
  const issues = [];
  const seen = new Set();
  let steps = 0;
  const state = () => page.evaluate(() => {
    const el = document.activeElement;
    const r = el?.getBoundingClientRect();
    const rail = el?.closest('.nx-rail');
    const rb = rail?.getBoundingClientRect();
    const item = el?.closest('.movies-grid > [role="listitem"]');
    const grid = item?.parentElement;
    return {
      cls: typeof el?.className === 'string' ? el.className : '',
      label: el?.getAttribute('aria-label') || (el?.textContent || '').trim().slice(0, 40),
      inHero: !!el?.closest('.movies-hero'), primary: el?.matches('[data-nav-primary]') ?? false,
      inToolbar: !!el?.closest('.movies-toolbar'), inTopbar: !!el?.closest('[data-nav-zone="topbar"]'),
      current: el?.getAttribute('aria-current') === 'page', tabText: (el?.textContent || '').trim(),
      railId: el?.closest('[data-rail]')?.getAttribute('data-rail') ?? null,
      wholeInRail: !rail || (r.left >= rb.left - 1 && r.right <= rb.right + 1),
      inGrid: !!item, gridIndex: item ? Array.prototype.indexOf.call(grid.children, item) : -1,
      gridCount: grid ? grid.children.length : 0,
      inSidebar: !!el?.closest('[data-nav-zone="sidebar"]'),
      dialog: el?.closest('dialog[open]')?.getAttribute('aria-label') ?? null,
      inPage: !!el?.closest('.movie-page'), inActions: !!el?.closest('.movie-page__actions'),
      inInfo: !!el?.matches('.movie-page__info'), inPhotos: !!el?.closest('.movie-page__photos'),
      inSimilar: !!el?.closest('.movie-page__section:not(.movie-page__photos)'),
      restore: el?.closest('[data-restore-key]')?.getAttribute('data-restore-key') ?? null,
      hash: location.hash,
    };
  });
  const press = async (key) => {
    await page.keyboard.press(key);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    await sleep(45);
    const p = await page.evaluate(probe);
    steps++;
    if (p.id && p.zone !== 'topbar') seen.add(p.id);
    if (!p.ok) issues.push({ step: steps, key, problem: p.problem, el: p.el, rect: p.rect });
    if (process.env.TRACE) console.log(`      ${key.padEnd(10)} ${p.zone.padEnd(6)} ${p.el ?? p.problem} [${(p.rect || []).join(',')}]`);
    return state();
  };
  const expect = (cond, problem, s) => { if (!cond) issues.push({ step: steps, problem, el: s?.label }); };
  const settle = (ms = 350) => sleep(ms);

  for (let i = 0; i < 3 && await page.evaluate(() => !!document.querySelector('dialog[open]')); i++) { await page.keyboard.press('Escape'); await sleep(300); }
  await page.goto(`${BASE}#/home`); await sleep(600);
  await page.goto(`${BASE}${screen.route}`);
  await page.waitForSelector('.movies-hero [data-nav-primary]', { timeout: 30000 });
  await sleep(1800);
  let s = await state();
  expect(s.inHero && s.primary, 'opening Movies did not focus the hero\'s Play', s);
  const total = await page.evaluate(countControls, false);

  // Up: toolbar, across it, the header's Movies tab; Down back to the toolbar, then the hero's Play.
  s = await press('ArrowUp');
  expect(s.inToolbar, 'Up from the hero did not reach the toolbar', s);
  const tools = new Set([s.label]);
  for (let i = 0; i < 5; i++) { s = await press('ArrowRight'); if (s.inToolbar) tools.add(s.label); }
  for (let i = 0; i < 5; i++) { s = await press('ArrowLeft'); if (s.inToolbar) tools.add(s.label); }
  expect(tools.size >= 4, `Left/Right reached only ${tools.size} toolbar controls`, s);
  s = await press('ArrowUp');
  expect(s.inTopbar && s.current, 'Up from the toolbar did not reach the header\'s current tab', s);
  s = await press('ArrowDown');
  expect(s.inToolbar, 'Down from the header did not return to the toolbar', s);
  s = await press('ArrowDown');
  expect(s.inHero && s.primary, 'Down from the toolbar did not land on the hero\'s Play', s);

  // Rails: Down into the first rail, sideways (the focused card stays whole), down the rails, Up back to Play.
  s = await press('ArrowDown');
  expect(!!s.railId, 'Down from the hero did not enter the first rail', s);
  for (let i = 0; i < 6; i++) { s = await press('ArrowRight'); expect(s.wholeInRail, 'a focused card is cut off by its rail', s); }
  const railsSeen = new Set([s.railId]);
  for (let i = 0; i < 5; i++) { s = await press('ArrowDown'); if (s.railId) railsSeen.add(s.railId); }
  expect(railsSeen.size >= 4, `Down went through only ${railsSeen.size} rails`, s);
  for (let i = 0; i < 12 && !s.inHero; i++) s = await press('ArrowUp');
  expect(s.inHero && s.primary, 'Up from the first rail did not return to the hero\'s Play', s);

  // Sheets from the toolbar: categories, sort, filters (focus inside; Back returns to the button).
  for (const [cls, name] of [['movies-tool--category', 'categories'], ['movies-tool--sort', 'sort'], ['movies-tool--filters', 'filters']]) {
    await page.evaluate((c) => document.querySelector(`.${c}`)?.focus(), cls);
    await page.keyboard.press('Enter'); await settle(500);
    s = await state();
    expect(!!s.dialog, `OK on ${name} did not open its sheet`, s);
    for (let i = 0; i < 3; i++) s = await press('ArrowDown');
    expect(!!s.dialog, `Down left the ${name} sheet`, s);
    await page.keyboard.press('Escape'); await settle(400);
    s = await state();
    expect(s.cls.includes(cls), `closing the ${name} sheet did not return focus to its button`, s);
  }

  // "See all" at the end of the all-titles rail → the poster grid, focus on its first poster.
  await page.evaluate(() => document.querySelector('[data-rail="all"] .nx-card')?.focus());
  s = await state();
  for (let i = 0; i < 24 && !s.restore?.startsWith('more:'); i++) s = await press('ArrowRight');
  expect(s.restore === 'more:all', 'Right along the all-titles rail did not reach its "See all" tile', s);
  await page.keyboard.press('Enter'); await settle(700);
  s = await state();
  expect(s.inGrid && s.gridIndex === 0, '"See all" did not open the grid on its first poster', s);

  // More than three pages down (PAGE_SIZE 48) and back up: focus moves a row every time and stays visible.
  const cols = await page.evaluate(() => { const items = [...document.querySelectorAll('.movies-grid > [role="listitem"]')]; const top = items[0].getBoundingClientRect().top; return items.filter((x) => Math.abs(x.getBoundingClientRect().top - top) < 2).length; });
  for (let i = 0; i < 36; i++) {
    const before = s.gridIndex;
    s = await press('ArrowDown');
    expect(s.inGrid && s.gridIndex === before + cols, `Down did not move one row in the grid (${before} → ${s.gridIndex})`, s);
  }
  expect(s.gridCount > 48 * 3, `only ${s.gridCount} posters were revealed going down`, s);
  for (let i = 0; i < 36; i++) s = await press('ArrowUp');
  expect(s.inGrid && s.gridIndex === 0, 'Up did not return to the first row of the grid', s);
  s = await press('ArrowLeft');
  expect(s.inSidebar, 'Left from the first column did not reach the category column', s);
  s = await press('ArrowRight');
  expect(s.inGrid, 'Right from the category column did not return to the grid', s);

  // Details page: OK on a poster; Play focused; across the actions; the trailer and its Back.
  for (let i = 0; i < 2; i++) s = await press('ArrowRight');
  const opener = s.restore;
  await page.keyboard.press('Enter'); await settle(900);
  s = await state();
  expect(s.inPage && s.primary, 'OK on a poster did not open its details page on Play', s);
  const actions = new Set([s.label]);
  for (let i = 0; i < 6; i++) { s = await press('ArrowRight'); if (s.inActions) actions.add(s.label); }
  expect(actions.size >= 4, `Right reached only ${actions.size} actions`, s);
  for (let i = 0; i < 6; i++) s = await press('ArrowLeft');
  expect(s.primary, 'Left did not return to Play', s);
  const hasTrailer = await page.evaluate(() => !!document.querySelector('[data-md-trailer]'));
  if (hasTrailer) {
    await page.evaluate(() => document.querySelector('[data-md-trailer]').focus());
    await page.keyboard.press('Enter'); await settle(600);
    s = await state();
    expect(/^Trailer/.test(s.dialog ?? ''), 'OK on Trailer did not open the trailer', s);
    for (let i = 0; i < 3; i++) s = await press('ArrowRight');
    expect(/^Trailer/.test(s.dialog ?? ''), 'arrows left the trailer layer', s);
    await page.keyboard.press('Escape'); await settle(400);
    s = await state();
    expect(s.cls.includes('nx-btn') && /Trailer/.test(s.label), 'closing the trailer did not return focus to its button', s);
    await page.evaluate(() => document.querySelector('[data-md-play]').focus());
  } else issues.push({ step: steps, problem: 'the walked title has no trailer (mock --art should give most movies one)' });

  // Down: cast (one stop) → photos (viewer) → suggestions; Up back to the actions.
  s = await press('ArrowDown');
  expect(s.inInfo, 'Down from the actions did not reach the synopsis and cast', s);
  s = await press('ArrowDown');
  if (s.inPhotos) {
    await page.keyboard.press('Enter'); await settle(500);
    s = await state();
    expect(/^(Fotografias|Photos)/.test(s.dialog ?? ''), 'OK on a photo did not open the viewer', s);
    const count = () => page.evaluate(() => document.querySelector('dialog[open] .md-photos__count')?.textContent);
    const first = await count();
    s = await press('ArrowRight');
    expect((await count()) !== first, 'Right in the photo viewer did not show the next photo', s);
    s = await press('ArrowLeft');
    await page.keyboard.press('Escape'); await settle(400);
    s = await state();
    expect(s.inPhotos, 'closing the photo viewer did not return focus to the photo', s);
    s = await press('ArrowDown');
  } else issues.push({ step: steps, problem: 'no photos on the walked title (mock --art gives most movies extra backdrops)' });
  expect(s.inSimilar, 'Down did not reach "You might also like"', s);
  for (let i = 0; i < 4 && !s.inActions; i++) s = await press('ArrowUp');
  expect(s.inActions, 'Up did not return to the actions', s);

  // Add to list: the sheet; a list created through the field (OK opens the keyboard, Enter submits); Back returns.
  await page.evaluate(() => document.querySelector('[data-md-lists]').focus());
  await page.keyboard.press('Enter'); await settle(500);
  s = await state();
  expect(!!s.dialog, 'OK on "Add to list" did not open its sheet', s);
  const inText = () => page.evaluate(() => !!document.activeElement?.matches('dialog[open] input:not([type="checkbox"])'));
  for (let i = 0; i < 8 && !(await inText()); i++) s = await press('ArrowDown');
  for (let i = 0; i < 3 && !(await inText()); i++) s = await press('ArrowLeft');
  const inField = await inText();
  expect(inField, 'the new list field was not reachable in the sheet', s);
  if (inField) { await page.keyboard.press('Enter'); await sleep(150); await page.keyboard.type('Walk list'); await page.keyboard.press('Enter'); await settle(500); }
  const created = await page.evaluate(() => JSON.parse(localStorage.getItem('nexus.mediaLists.v1') || '{"lists":[]}').lists.map((l) => l.name));
  expect(created.includes('Walk list'), 'the list typed in the field was not created', s);
  await page.keyboard.press('Escape'); await settle(400);
  s = await state();
  expect(s.cls.includes('nx-btn') && !s.dialog, 'closing the lists sheet did not return focus to its button', s);

  // Play → Back: the page again, focus on Play / Resume.
  if (!(await page.evaluate(() => !!document.querySelector('[data-md-play]')))) {
    issues.push({ step: steps, problem: 'the details page was left unexpectedly', el: await page.evaluate(() => location.hash) });
    return { screen: screen.name, steps, reached: seen.size, controls: total, issues };
  }
  await page.evaluate(() => document.querySelector('[data-md-play]').focus());
  await page.keyboard.press('Enter'); await settle(1200);
  expect(/#\/player\/movie\//.test(await page.evaluate(() => location.hash)), 'Play did not open the player', s);
  await page.goBack(); await settle(1500);
  s = await state();
  expect(s.inPage && s.primary, 'Back from the player did not land on Play / Resume', s);

  // Escape: the page closes on the poster that opened it.
  await page.keyboard.press('Escape'); await settle(800);
  s = await state();
  expect(s.inGrid && s.restore === opener, 'closing the details page did not return focus to the poster that opened it', s);
  return { screen: screen.name, steps, reached: seen.size, controls: total, issues };
}

/** Series paths (Module 4): where focus lands, and the probe after every key. */
async function walkSeries(page, screen) {
  const issues = [];
  const seen = new Set();
  let steps = 0;
  const state = () => page.evaluate(() => {
    const el = document.activeElement;
    const r = el?.getBoundingClientRect();
    const rail = el?.closest('.nx-rail');
    const rb = rail?.getBoundingClientRect();
    const item = el?.closest('.movies-grid > [role="listitem"]');
    const grid = item?.parentElement;
    const row = el?.closest('.series-episodes__list > li');
    return {
      cls: typeof el?.className === 'string' ? el.className : '',
      label: el?.getAttribute('aria-label') || (el?.textContent || '').trim().slice(0, 40),
      inHero: !!el?.closest('.movies-hero'), primary: el?.matches('[data-nav-primary]') ?? false,
      inToolbar: !!el?.closest('.movies-toolbar'), inTopbar: !!el?.closest('[data-nav-zone="topbar"]'),
      current: el?.getAttribute('aria-current') === 'page',
      railId: el?.closest('[data-rail]')?.getAttribute('data-rail') ?? null,
      wholeInRail: !rail || (r.left >= rb.left - 1 && r.right <= rb.right + 1),
      inGrid: !!item, gridIndex: item ? Array.prototype.indexOf.call(grid.children, item) : -1,
      inSidebar: !!el?.closest('[data-nav-zone="sidebar"]'),
      dialog: el?.closest('dialog[open]')?.getAttribute('aria-label') ?? null,
      inPage: !!el?.closest('.series-page'), inActions: !!el?.closest('.movie-page__actions'),
      season: el?.matches('.series-season') ? el.getAttribute('aria-label') : null, seasonSelected: el?.getAttribute('aria-selected') === 'true',
      seasonShown: document.querySelector('.series-season.is-active')?.getAttribute('aria-label') ?? null,
      inRow: !!el?.matches('.series-ep'), onTick: !!el?.matches('.series-ep__tick'),
      rowIndex: row ? Array.prototype.indexOf.call(row.parentElement.children, row) : -1,
      inPhotos: !!el?.closest('.movie-page__photos'),
      restore: el?.closest('[data-restore-key]')?.getAttribute('data-restore-key') ?? null,
    };
  });
  const press = async (key) => {
    await page.keyboard.press(key);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    await sleep(45);
    const p = await page.evaluate(probe);
    steps++;
    if (p.id && p.zone !== 'topbar') seen.add(p.id);
    if (!p.ok) issues.push({ step: steps, key, problem: p.problem, el: p.el, rect: p.rect });
    if (process.env.TRACE) console.log(`      ${key.padEnd(10)} ${p.zone.padEnd(6)} ${p.el ?? p.problem} [${(p.rect || []).join(',')}]`);
    return state();
  };
  const expect = (cond, problem, s) => { if (!cond) issues.push({ step: steps, problem, el: s?.label }); };
  const settle = (ms = 350) => sleep(ms);

  for (let i = 0; i < 3 && await page.evaluate(() => !!document.querySelector('dialog[open]')); i++) { await page.keyboard.press('Escape'); await sleep(300); }
  await page.goto(`${BASE}#/home`); await sleep(600);
  await page.goto(`${BASE}${screen.route}`);
  await page.waitForSelector('.movies-hero [data-nav-primary]', { timeout: 30000 });
  await sleep(1800);
  let s = await state();
  expect(s.inHero && s.primary, 'opening Series did not focus the hero\'s Play', s);
  const total = await page.evaluate(countControls, false);

  // Up: toolbar, the header's Series tab; Down back to the toolbar and the hero's Play.
  s = await press('ArrowUp');
  expect(s.inToolbar, 'Up from the hero did not reach the toolbar', s);
  s = await press('ArrowUp');
  expect(s.inTopbar && s.current, 'Up from the toolbar did not reach the header\'s current tab', s);
  s = await press('ArrowDown');
  expect(s.inToolbar, 'Down from the header did not return to the toolbar', s);
  s = await press('ArrowDown');
  expect(s.inHero && s.primary, 'Down from the toolbar did not land on the hero\'s Play', s);

  // Rails: Down into the first rail, sideways (cards stay whole), down the rails, Up back to Play.
  s = await press('ArrowDown');
  expect(!!s.railId, 'Down from the hero did not enter the first rail', s);
  for (let i = 0; i < 4; i++) { s = await press('ArrowRight'); expect(s.wholeInRail, 'a focused card is cut off by its rail', s); }
  const railsSeen = new Set([s.railId]);
  for (let i = 0; i < 4; i++) { s = await press('ArrowDown'); if (s.railId) railsSeen.add(s.railId); }
  expect(railsSeen.size >= 3, `Down went through only ${railsSeen.size} rails`, s);
  for (let i = 0; i < 10 && !s.inHero; i++) s = await press('ArrowUp');
  expect(s.inHero && s.primary, 'Up from the first rail did not return to the hero\'s Play', s);

  // Categories sheet: focus inside; Back returns to its button.
  await page.evaluate(() => document.querySelector('.movies-tool--category')?.focus());
  await page.keyboard.press('Enter'); await settle(500);
  s = await state();
  expect(!!s.dialog, 'OK on categories did not open its sheet', s);
  for (let i = 0; i < 3; i++) s = await press('ArrowDown');
  expect(!!s.dialog, 'Down left the categories sheet', s);
  await page.keyboard.press('Escape'); await settle(400);
  s = await state();
  expect(s.cls.includes('movies-tool--category'), 'closing the categories sheet did not return focus to its button', s);

  // "See all" of the all-titles rail → the grid; rows down and back; the category column and back.
  await page.evaluate(() => document.querySelector('[data-see-all="all"]')?.click());
  await settle(800);
  s = await state();
  expect(s.inGrid && s.gridIndex === 0, '"See all" did not open the grid on its first poster', s);
  for (let i = 0; i < 4; i++) s = await press('ArrowDown');
  for (let i = 0; i < 4; i++) s = await press('ArrowUp');
  expect(s.inGrid && s.gridIndex === 0, 'Up did not return to the first row of the grid', s);
  s = await press('ArrowLeft');
  expect(s.inSidebar, 'Left from the first column did not reach the category column', s);
  s = await press('ArrowRight');
  expect(s.inGrid, 'Right from the category column did not return to the grid', s);

  // Details page: OK on a poster (the third: a series with several seasons in the mock); Continue / Play focused.
  for (let i = 0; i < 2; i++) s = await press('ArrowRight');
  const opener = s.restore;
  await page.keyboard.press('Enter'); await settle(2000);
  s = await state();
  expect(s.inPage && s.primary, 'OK on a poster did not open its details page on Play (once the episodes are known)', s);
  const actions = new Set([s.label]);
  for (let i = 0; i < 6; i++) { s = await press('ArrowRight'); if (s.inActions) actions.add(s.label); }
  expect(actions.size >= 4, `Right reached only ${actions.size} actions`, s);
  for (let i = 0; i < 6; i++) s = await press('ArrowLeft');
  expect(s.primary, 'Left did not return to Play', s);

  // Seasons: Down lands on the season shown; Right shows the next one; Down into its episodes.
  s = await press('ArrowDown');
  expect(!!s.season && s.seasonSelected, 'Down from the actions did not land on the season shown', s);
  const firstSeason = s.season;
  s = await press('ArrowRight');
  expect(!!s.season && s.season !== firstSeason && s.seasonShown === s.season, 'Right on the seasons did not show the next season', s);
  s = await press('ArrowDown');
  expect(s.inRow && s.rowIndex === 0, 'Down from the seasons did not reach the first episode', s);
  for (let i = 0; i < 4; i++) {
    const before = s.rowIndex;
    s = await press('ArrowDown');
    expect(s.inRow && s.rowIndex === before + 1, `Down did not move to the next episode (${before} → ${s.rowIndex})`, s);
  }
  s = await press('ArrowRight');
  expect(s.onTick, 'Right from an episode did not reach its watched tick', s);
  s = await press('ArrowLeft');
  expect(s.inRow, 'Left from the tick did not return to the episode', s);
  const optionsRow = s.label;
  await page.keyboard.press('ContextMenu'); await settle(500);
  s = await state();
  expect(!!s.dialog, 'the Menu key on an episode did not open its options', s);
  for (let i = 0; i < 3; i++) s = await press('ArrowDown');
  expect(!!s.dialog, 'Down left the episode options', s);
  await page.keyboard.press('Escape'); await settle(400);
  s = await state();
  expect(s.inRow && s.label === optionsRow, 'closing the episode options did not return focus to the episode', s);
  for (let i = 0; i < 8 && s.inRow; i++) s = await press('ArrowUp');
  expect(!!s.season && s.seasonSelected, 'Up from the first episode did not return to the season shown', s);

  // Trailer (most mock series have one) and its Back.
  if (await page.evaluate(() => !!document.querySelector('[data-md-trailer]'))) {
    await page.evaluate(() => document.querySelector('[data-md-trailer]').focus());
    await page.keyboard.press('Enter'); await settle(600);
    s = await state();
    expect(/^Trailer/.test(s.dialog ?? ''), 'OK on Trailer did not open the trailer', s);
    await page.keyboard.press('Escape'); await settle(400);
    s = await state();
    expect(/Trailer/.test(s.label), 'closing the trailer did not return focus to its button', s);
  } else issues.push({ step: steps, problem: 'the walked series has no trailer (mock --art gives most series one)' });

  // Photos viewer.
  if (await page.evaluate(() => !!document.querySelector('.movie-page__photos .movie-photo'))) {
    await page.evaluate(() => { const b = document.querySelector('.movie-page__photos .movie-photo'); b.focus(); b.scrollIntoView({ block: 'center' }); });
    await page.keyboard.press('Enter'); await settle(500);
    s = await state();
    expect(/^(Fotografias|Photos)/.test(s.dialog ?? ''), 'OK on a photo did not open the viewer', s);
    const count = () => page.evaluate(() => document.querySelector('dialog[open] .md-photos__count')?.textContent);
    const first = await count();
    s = await press('ArrowRight');
    expect((await count()) !== first, 'Right in the photo viewer did not show the next photo', s);
    await page.keyboard.press('Escape'); await settle(400);
    s = await state();
    expect(s.inPhotos, 'closing the photo viewer did not return focus to the photo', s);
  } else issues.push({ step: steps, problem: 'no photos on the walked series (mock --art gives most series extra backdrops)' });

  // Add to list: the sheet and its Back.
  await page.evaluate(() => { document.getElementById('main').scrollTop = 0; document.querySelector('[data-md-lists]').focus(); });
  await page.keyboard.press('Enter'); await settle(500);
  s = await state();
  expect(!!s.dialog, 'OK on "Add to list" did not open its sheet', s);
  await page.keyboard.press('Escape'); await settle(400);
  s = await state();
  expect(s.cls.includes('nx-btn') && !s.dialog, 'closing the lists sheet did not return focus to its button', s);

  // OK on an episode plays it; Back from the player lands on that episode.
  await page.evaluate(() => { const b = document.querySelectorAll('.series-episodes__list > li .series-ep')[1]; b.focus(); b.scrollIntoView({ block: 'center' }); });
  s = await state();
  const played = s.restore;
  await page.keyboard.press('Enter'); await settle(1200);
  expect(/#\/player\/episode\//.test(await page.evaluate(() => location.hash)), 'OK on an episode did not open the player', s);
  await page.goBack(); await settle(1800);
  s = await state();
  expect(s.inRow && s.restore === played, 'Back from the player did not land on the episode just played', s);

  // Escape: the page closes on the poster that opened it.
  await page.keyboard.press('Escape'); await settle(900);
  s = await state();
  expect(s.inGrid && s.restore === opener, 'closing the details page did not return focus to the poster that opened it', s);
  return { screen: screen.name, steps, reached: seen.size, controls: total, issues };
}

/** TV guide paths (Module 5): where focus lands, and the probe after every key. */
async function walkGuide(page, screen) {
  const issues = [];
  const seen = new Set();
  let steps = 0;
  const state = () => page.evaluate(() => {
    const el = document.activeElement;
    const sc = document.querySelector('.guide-grid__scroll');
    const num = (v) => (v === undefined ? -1 : Number(v));
    return {
      label: el?.getAttribute('aria-label') || (el?.textContent || '').trim().slice(0, 40),
      inCell: !!el?.matches('.guide-cell'),
      inChannel: !!el?.matches('.guide-chan'),
      live: !!el?.matches('.guide-cell.is-live'),
      future: !!el?.matches('.guide-cell.is-future'),
      none: !!el?.matches('.guide-cell.is-none'),
      row: el?.matches('.guide-cell') ? num(el.dataset.row) : el?.matches('.guide-chan') ? num(el.dataset.chan) : -1,
      start: el?.matches('.guide-cell') ? num(el.dataset.start) : -1,
      inToolbar: !!el?.closest('.guide-toolbar'),
      day: el?.matches('.guide-day') ? el.textContent : '',
      inTopbar: !!el?.closest('[data-nav-zone="topbar"]'),
      current: el?.getAttribute('aria-current') === 'page',
      dialog: el?.closest('dialog[open]')?.getAttribute('aria-label') ?? null,
      scrollLeft: sc ? Math.round(sc.scrollLeft) : 0,
      scrollTop: sc ? Math.round(sc.scrollTop) : 0,
      mainScroll: Math.round(document.getElementById('main')?.scrollTop ?? 0),
    };
  });
  const settle = async (ms = 45) => { await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); await sleep(ms); };
  const press = async (key) => {
    await page.keyboard.press(key);
    await settle();
    const p = await page.evaluate(probe);
    steps++;
    if (p.id && p.zone !== 'topbar') seen.add(p.id);
    if (!p.ok) issues.push({ step: steps, key, problem: p.problem, el: p.el, rect: p.rect });
    if (process.env.TRACE) console.log(`      ${key.padEnd(10)} ${p.zone.padEnd(6)} ${p.el ?? p.problem} [${(p.rect || []).join(',')}]`);
    return state();
  };
  const expect = (cond, problem, s) => { if (!cond) issues.push({ step: steps, problem, el: s?.label }); };

  for (let i = 0; i < 3 && await page.evaluate(() => !!document.querySelector('dialog[open], [role="dialog"], [aria-modal="true"]')); i++) { await page.keyboard.press('Escape'); await sleep(300); }
  await page.goto(`${BASE}#/home`); await sleep(600);
  // A fresh start on the guide: the walk of `guide` just before left the guide's session memory (where the viewer left
  // it), which a history step back to it (what a second page.goto is) restores by design.
  await page.goto(`${BASE}${screen.route}`); await page.reload();
  await page.waitForSelector('.guide-grid .guide-cell', { timeout: 30000 });
  await sleep(2000);
  let s = await state();
  expect(s.inCell && s.row === 0 && s.live, 'opening the guide did not focus the programme on air on the first row', s);
  const total = await page.evaluate(countControls, false);

  // Right through the row: the same row, later programmes, the grid scrolling by time.
  const left0 = s.scrollLeft;
  for (let i = 0; i < 6; i++) {
    const before = s.start;
    s = await press('ArrowRight');
    expect(s.inCell && s.row === 0 && s.start > before, `Right did not move to the next programme of the row (${before} → ${s.start})`, s);
  }
  expect(s.scrollLeft > left0, 'the grid did not scroll by time while going right', s);
  // Back to now from the toolbar later; first, channels: Down / Up through 20 rows.
  for (let i = 0; i < 20; i++) {
    const before = s.row;
    s = await press('ArrowDown');
    expect((s.inCell || s.inChannel) && s.row === before + 1, `Down did not move to the next channel (${before} → ${s.row})`, s);
  }
  expect(s.scrollTop > 0, 'the grid did not scroll while going down', s);
  expect(s.mainScroll === 0, 'the screen scrolled instead of the grid', s);
  // The time is kept: Down then Up lands on the same programme.
  const kept = s.start;
  s = await press('ArrowDown'); s = await press('ArrowUp');
  expect(s.start === kept, 'Down then Up did not return to the same programme (the time was not kept)', s);
  const beforePage = s.row;
  s = await press('PageDown');
  expect(s.row >= beforePage + 2, 'Page down did not move several channels', s);
  for (let i = 0; i < 40 && s.row > 0; i++) s = await press('ArrowUp');
  expect(s.row === 0 && s.scrollTop === 0, 'Up did not return to the first channel with the grid at its top', s);

  // Left until the channel column (from the earliest programme in view), Left there goes back in time, Right back in.
  for (let i = 0; i < 12 && s.inCell; i++) s = await press('ArrowLeft');
  expect(s.inChannel && s.row === 0, 'Left never reached the channel column', s);
  const timeBefore = s.scrollLeft;
  s = await press('ArrowLeft');
  expect(s.inChannel && s.scrollLeft < timeBefore, 'Left on the channel column did not go back in time (focus must stay on the channel)', s);
  s = await press('ArrowRight');
  expect(s.inCell && s.row === 0, 'Right from the channel column did not enter the programmes', s);

  // Up from the first row: the toolbar; across it; Up to the header's tab; Down, Down into the grid.
  s = await press('ArrowUp');
  expect(s.inToolbar, 'Up from the first row did not reach the toolbar', s);
  const toolbarSeen = new Set([s.label]);
  for (let i = 0; i < 8; i++) { s = await press('ArrowRight'); if (s.inToolbar) toolbarSeen.add(s.label); }
  for (let i = 0; i < 8; i++) { s = await press('ArrowLeft'); if (s.inToolbar) toolbarSeen.add(s.label); }
  expect(toolbarSeen.size >= 4, `Left/Right reached only ${toolbarSeen.size} toolbar controls`, s);
  s = await press('ArrowUp');
  expect(s.inTopbar && s.current, 'Up from the toolbar did not reach the header\'s current tab', s);
  s = await press('ArrowDown');
  expect(s.inToolbar, 'Down from the header did not return to the toolbar', s);
  s = await press('ArrowDown');
  expect(s.inCell && s.row === 0, 'Down from the toolbar did not enter the grid on the selected programme', s);

  // "Agora": back to the programme on air.
  await page.evaluate(() => document.querySelector('.guide-tool--now')?.focus());
  await page.keyboard.press('Enter'); await settle(250);
  s = await press('ArrowDown');
  expect(s.inCell && s.live, '"Agora" then Down did not land on the programme on air', s);

  // OK on a future programme: details; Back returns to it. Menu on the programme on air: details.
  s = await press('ArrowRight');
  const future = s.label;
  expect(s.future, 'Right from the programme on air did not reach a future programme', s);
  await page.keyboard.press('Enter'); await settle(500);
  s = await state();
  expect(!!s.dialog, 'OK on a future programme did not open its details', s);
  for (let i = 0; i < 3; i++) s = await press('ArrowDown');
  expect(!!s.dialog, 'Down left the details sheet', s);
  await page.keyboard.press('Escape'); await settle(400);
  s = await state();
  expect(s.inCell && s.label === future, 'closing the details did not return focus to the programme', s);
  s = await press('ArrowLeft');
  await page.keyboard.press('ContextMenu'); await settle(500);
  s = await state();
  expect(!!s.dialog, 'Menu on the programme on air did not open its details', s);
  await page.keyboard.press('Escape'); await settle(400);

  // Tomorrow, then now again.
  await page.evaluate(() => { const b = [...document.querySelectorAll('.guide-day')].find((x) => /Amanhã/.test(x.textContent)); b?.focus(); });
  if (await page.evaluate(() => !!document.activeElement?.matches('.guide-day'))) {
    await page.keyboard.press('Enter'); await settle(250);
    s = await press('ArrowDown');
    // The ruler's corner names the day shown, and the focused programme ends tomorrow.
    const tomorrow = await page.evaluate(() => {
      const d = new Date(); d.setHours(24, 0, 0, 0);
      const el = document.activeElement;
      return /Amanhã/.test(document.querySelector('.guide-grid__corner')?.textContent || '') && !!el?.matches('.guide-cell') && Number(el.dataset.start) >= d.getTime() - 3 * 3600_000;
    });
    expect(s.inCell && tomorrow, '"Amanhã" did not move the grid to tomorrow', s);
    await page.evaluate(() => document.querySelector('.guide-tool--now')?.focus());
    await page.keyboard.press('Enter'); await settle(250);
    s = await press('ArrowDown');
  } else issues.push({ step: steps, problem: 'no "Amanhã" chip in the toolbar (the mock guide covers tomorrow)' });

  // A channel without guide (mock --no-guide 5: the 3rd channel): one "Sem informação" cell.
  for (let i = 0; i < 2; i++) s = await press('ArrowDown');
  expect(s.none && s.row === 2, 'the channel without guide is not one "no information" cell', s);
  for (let i = 0; i < 2; i++) s = await press('ArrowUp');

  // OK on the programme on air plays it; Back returns to it.
  expect(s.live, 'not on the programme on air before playing', s);
  const played = s.label;
  await page.keyboard.press('Enter'); await settle(1200);
  expect(/#\/player\/live\//.test(await page.evaluate(() => location.hash)), 'OK on the programme on air did not open the player', s);
  await page.goBack(); await settle(1800);
  s = await state();
  expect(s.inCell && s.label === played, 'Back from the player did not return to the programme played', s);
  return { screen: screen.name, steps, reached: seen.size, controls: total, issues };
}

/** Sports hub paths (Module 6): where focus lands, and the probe after every key. */
async function walkSports(page, screen) {
  const issues = [];
  const seen = new Set();
  let steps = 0;
  const state = () => page.evaluate(() => {
    const el = document.activeElement;
    return {
      label: el?.getAttribute('aria-label') || (el?.textContent || '').trim().slice(0, 50),
      hero: !!el?.closest('.sports-hero'),
      primary: el?.hasAttribute('data-nav-primary') ?? false,
      toolbar: !!el?.closest('.sports-toolbar'),
      card: !!el?.matches('.sports-card'),
      rail: el?.closest('[data-rail]')?.getAttribute('data-rail') ?? '',
      railIndex: el?.closest('.sports-card-item') ? Array.prototype.indexOf.call(el.closest('.nx-rail').children, el.closest('.sports-card-item')) : -1,
      row: !!el?.matches('.sports-row'),
      rowIndex: el?.matches('.sports-row') ? Number(el.closest('[aria-posinset]')?.getAttribute('aria-posinset') ?? 0) - 1 : -1,
      rowLive: !!el?.matches('.sports-row.is-live'),
      day: el?.matches('.sports-day') ? el.textContent : '',
      page: !!el?.closest('.sports-page'),
      follow: !!el?.matches('.sports-follow__item'),
      where: !!el?.closest('.sports-where'),
      inTopbar: !!el?.closest('[data-nav-zone="topbar"]'),
      current: el?.getAttribute('aria-current') === 'page',
      dialog: el?.closest('dialog[open]')?.getAttribute('aria-label') ?? null,
      hash: location.hash,
    };
  });
  const settle = async (ms = 60) => { await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); await sleep(ms); };
  const press = async (key) => {
    await page.keyboard.press(key);
    await settle();
    const p = await page.evaluate(probe);
    steps++;
    if (p.id && p.zone !== 'topbar') seen.add(p.id);
    if (!p.ok) issues.push({ step: steps, key, problem: p.problem, el: p.el, rect: p.rect });
    if (process.env.TRACE) console.log(`      ${key.padEnd(10)} ${p.zone.padEnd(6)} ${p.el ?? p.problem} [${(p.rect || []).join(',')}]`);
    return state();
  };
  const expect = (cond, problem, st) => { if (!cond) issues.push({ step: steps, problem, el: st?.label }); };
  const open = async (route) => {
    for (let i = 0; i < 3 && await page.evaluate(() => !!document.querySelector('dialog[open]')); i++) { await page.keyboard.press('Escape'); await sleep(300); }
    await page.goto(`${BASE}#/home`); await sleep(500);
    await page.goto(`${BASE}${route}`); await page.reload();
    await page.waitForSelector('.sports-hero, .sports-calendar, .guide-state', { timeout: 60000 });
    await sleep(2200);
  };

  await open(screen.route);
  let s = await state();
  expect(s.hero && s.primary, 'opening Sports did not focus the hero\'s primary action', s);
  const total = await page.evaluate(countControls, false);
  const heroLabel = s.label;

  // Toolbar, header, back down.
  s = await press('ArrowUp');
  expect(s.toolbar, 'Up from the hero did not reach the toolbar', s);
  const tools = new Set([s.label]);
  for (let i = 0; i < 9; i++) { s = await press('ArrowRight'); if (s.toolbar) tools.add(s.label); }
  for (let i = 0; i < 9; i++) { s = await press('ArrowLeft'); if (s.toolbar) tools.add(s.label); }
  expect(tools.size >= 4, `Left/Right reached only ${tools.size} toolbar controls`, s);
  s = await press('ArrowUp');
  expect(s.inTopbar && s.current, 'Up from the toolbar did not reach the header\'s "Desporto" tab', s);
  s = await press('ArrowDown');
  expect(s.toolbar, 'Down from the header did not return to the toolbar', s);
  s = await press('ArrowDown');
  expect(s.hero, 'Down from the toolbar did not enter the hero', s);

  // Into the first rail, sideways, then every rail; Up back to the hero.
  s = await press('ArrowDown');
  expect(s.card && s.rail === 'featured' && s.railIndex === 0, 'Down from the hero did not land on the first card of "Em destaque"', s);
  for (let i = 0; i < 3; i++) { const b = s.railIndex; s = await press('ArrowRight'); expect(s.card && s.rail === 'featured' && s.railIndex >= b, 'Right left the rail', s); }
  for (let i = 0; i < 6; i++) s = await press('ArrowLeft');
  expect(s.card && s.railIndex === 0, 'Left did not stop at the first card of the rail', s);
  const rails = new Set([s.rail]);
  for (let i = 0; i < 12; i++) { s = await press('ArrowDown'); if (s.rail) rails.add(s.rail); }
  expect(rails.size >= 4, `Down reached only ${rails.size} rails (${[...rails].join(', ')})`, s);
  for (let i = 0; i < 24 && !s.hero && !s.toolbar; i++) s = await press('ArrowUp');
  expect(s.hero, 'Up through the rails did not return to the hero', s);

  // Menu on a card: the event's options; Back returns to the card.
  s = await press('ArrowDown');
  const card = s.label;
  await page.keyboard.press('ContextMenu'); await settle(500);
  s = await state();
  expect(!!s.dialog, 'Menu on a card did not open the event\'s options', s);
  for (let i = 0; i < 4; i++) s = await press('ArrowDown');
  expect(!!s.dialog, 'Down left the options sheet', s);
  await page.keyboard.press('Escape'); await settle(400);
  s = await state();
  expect(s.card && s.label === card, 'closing the options did not return focus to the card', s);

  // OK on a card: its page; follow toggles and "Onde ver"; Escape back to the card.
  await page.keyboard.press('Enter'); await settle(1200);
  s = await state();
  expect(/event=/.test(s.hash) && s.page && s.primary, 'OK on a card did not open the event\'s page on its primary action', s);
  for (let i = 0; i < 6 && !s.follow; i++) s = await press('ArrowDown');
  expect(s.follow, 'Down from the actions did not reach the follow toggles', s);
  for (let i = 0; i < 6 && !s.where; i++) s = await press('ArrowDown');
  expect(s.where, 'Down did not reach the "Onde ver" channel rows', s);
  await page.keyboard.press('Escape'); await settle(1200);
  s = await state();
  expect(!/event=/.test(s.hash) && s.card && s.label === card, 'Escape on the event\'s page did not return to the card that opened it', s);

  // Calendar.
  await page.evaluate(() => { const b = [...document.querySelectorAll('.sports-switch__item')].find((x) => /Calendário/.test(x.textContent)); b?.focus(); });
  await page.keyboard.press('Enter'); await settle(900);
  s = await state();
  expect(/view=calendar/.test(s.hash), '"Calendário" did not open the calendar', s);
  s = await press('ArrowDown');
  for (let i = 0; i < 3 && !s.row; i++) s = await press('ArrowDown');
  expect(s.row, 'Down from the calendar tools did not enter the agenda', s);
  const first = s.rowIndex;
  for (let i = 0; i < 5; i++) { const b = s.rowIndex; s = await press('ArrowDown'); expect(s.row && s.rowIndex >= b, 'Down did not move through the agenda', s); }
  for (let i = 0; i < 5; i++) s = await press('ArrowUp');
  expect(s.row && s.rowIndex === first, 'Up did not return through the agenda', s);
  const rowLabel = s.label;
  await page.keyboard.press('Enter'); await settle(1200);
  s = await state();
  expect(s.page, 'OK on an agenda row did not open the event\'s page', s);
  await page.keyboard.press('Escape'); await settle(1200);
  s = await state();
  expect(s.row && s.label === rowLabel, 'Escape on the page did not return to the agenda row', s);
  await page.evaluate(() => { const b = [...document.querySelectorAll('.sports-day')].find((x) => /Amanhã/.test(x.textContent)); b?.focus(); });
  if (await page.evaluate(() => !!document.activeElement?.matches('.sports-day'))) {
    await page.keyboard.press('Enter'); await settle(500);
    s = await press('ArrowDown');
    const tomorrow = await page.evaluate(() => {
      const d = new Date(); d.setHours(24, 0, 0, 0);
      return /Amanhã/.test(document.querySelector('.sports-day.is-active')?.textContent || '') && !!document.activeElement?.matches('.sports-row');
    });
    expect(tomorrow, '"Amanhã" then Down did not land on tomorrow\'s agenda', s);
  } else issues.push({ step: steps, problem: 'no "Amanhã" chip (the mock guide has sports events tomorrow)' });

  // Play from the hero; Back from the player returns to it.
  await open(screen.route);
  s = await state();
  if (/Ver agora/.test(s.label)) {
    await page.keyboard.press('Enter'); await settle(1500);
    expect(/#\/player\/live\//.test(await page.evaluate(() => location.hash)), '"Ver agora" did not open the player', s);
    await page.goBack(); await settle(2200);
    s = await state();
    expect(s.hero && s.label === heroLabel, 'Back from the player did not return to "Ver agora"', s);
  } else issues.push({ step: steps, problem: 'the hero has no live event to play (the mock guide has one on air)' });
  return { screen: screen.name, steps, reached: seen.size, controls: total, issues };
}

/** Search screen paths (Module 7): where focus lands, and the probe after every key. */
async function walkSearch(page, screen) {
  const issues = [];
  const seen = new Set();
  let steps = 0;
  const state = () => page.evaluate(() => {
    const el = document.activeElement;
    return {
      label: el?.getAttribute('aria-label') || (el?.textContent || '').trim().slice(0, 50),
      kb: el?.dataset?.kb ?? '',
      field: !!el?.closest('.search-field'),
      results: !!el?.closest('.search-main'),
      chip: el?.getAttribute('data-search-chip') ?? '',
      first: !!el?.closest('[data-search-first]'),
      rail: el?.closest('.search-rail') ? [...el.closest('.search-rails, .search-person')?.querySelectorAll('.search-rail') ?? []].indexOf(el.closest('.search-rail')) : -1,
      railIndex: el?.closest('.nx-rail') ? Array.prototype.indexOf.call(el.closest('.nx-rail').children, el.closest('.nx-rail > *')) : -1,
      grid: !!el?.closest('.search-grid'),
      key: el?.closest('[data-search-key]')?.getAttribute('data-search-key') ?? '',
      inTopbar: !!el?.closest('[data-nav-zone="topbar"]'),
      current: el?.getAttribute('aria-current') === 'page',
      query: document.querySelector('.search-field input')?.value ?? null,
      hash: location.hash,
    };
  });
  const settle = async (ms = 60) => { await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); await sleep(ms); };
  const press = async (key, wait = 60) => {
    await page.keyboard.press(key);
    await settle(wait);
    const p = await page.evaluate(probe);
    steps++;
    if (p.id && p.zone !== 'topbar') seen.add(p.id);
    if (!p.ok) issues.push({ step: steps, key, problem: p.problem, el: p.el, rect: p.rect });
    if (process.env.TRACE) console.log(`      ${key.padEnd(10)} ${p.zone.padEnd(6)} ${p.el ?? p.problem} [${(p.rect || []).join(',')}]`);
    return state();
  };
  const expect = (cond, problem, st) => { if (!cond) issues.push({ step: steps, problem, el: st?.label }); };
  const open = async () => {
    for (let i = 0; i < 3 && await page.evaluate(() => !!document.querySelector('dialog[open]')); i++) { await page.keyboard.press('Escape'); await sleep(300); }
    await page.goto(`${BASE}${screen.route}`); await sleep(1500);
    await page.evaluate(() => document.querySelector('.app-header__search')?.focus());
    await page.keyboard.press('Enter'); await settle(900);
  };
  /** Moves on the keyboard to a key (row / column arithmetic of the 6-column grid) and presses OK. */
  const typeKey = async (k) => {
    const pos = (id) => { const i = 'abcdefghijklmnopqrstuvwxyz1234567890'.indexOf(id); return [Math.floor(i / 6), i % 6]; };
    let s = await state();
    const [tr, tc] = pos(k);
    for (let guard = 0; guard < 14 && s.kb !== k; guard++) {
      const [r, c] = pos(s.kb);
      s = await press(r < tr ? 'ArrowDown' : r > tr ? 'ArrowUp' : c < tc ? 'ArrowRight' : 'ArrowLeft', 40);
    }
    await press('Enter', 80);
  };

  await open();
  let s = await state();
  expect(/#\/search/.test(s.hash) && s.kb === 'a', 'OK on the header\'s search button did not open the search on the key "A"', s);
  const total = await page.evaluate(countControls, false);
  for (const k of 'aur') await typeKey(k);
  await settle(700);
  s = await state();
  expect(s.query === 'aur', `typing with the D-pad gave "${s.query}" instead of "aur"`, s);

  // Into the results: Right past the last column lands on the first card.
  for (let i = 0; i < 8 && !s.results; i++) s = await press('ArrowRight');
  expect(s.results && s.first, 'Right past the keyboard did not enter the results on the first card', s);
  const firstKey = s.key;
  const rails = new Set([s.rail]);
  for (let i = 0; i < 6; i++) { s = await press('ArrowDown', 90); if (s.rail >= 0) rails.add(s.rail); expect(s.results, 'Down left the results', s); }
  expect(rails.size >= 3, `Down reached only ${rails.size} result rails`, s);
  for (let i = 0; i < 10 && !(s.rail === 0); i++) s = await press('ArrowUp', 90);
  expect(s.results && s.rail === 0, 'Up through the rails did not return to the first rail', s);
  for (let i = 0; i < 3; i++) s = await press('ArrowRight');
  expect(s.railIndex >= 2, 'Right did not move along the rail', s);
  for (let i = 0; i < 3; i++) s = await press('ArrowLeft');
  expect(s.railIndex === 0, 'Left did not return to the rail\'s first card', s);
  s = await press('ArrowLeft');
  expect(s.kb === 'r', 'Left from the first card did not return to the key used last ("R")', s);
  s = await press('ArrowRight');
  expect(s.results && s.key === firstKey, 'Right from the keyboard did not return to the same card', s);

  // Up: the chips, then the header's search button (the current entry); Down returns.
  for (let i = 0; i < 3 && !s.chip; i++) s = await press('ArrowUp');
  expect(!!s.chip, 'Up from the first rail did not reach the category chips', s);
  s = await press('ArrowUp');
  expect(s.inTopbar && s.current, 'Up from the chips did not reach the header\'s search button', s);
  s = await press('ArrowDown');
  expect(s.results, 'Down from the header did not return to the results', s);

  // The "Filmes" chip: the grid; rows; Left from the first column to the keyboard.
  await page.evaluate(() => document.querySelector('[data-search-chip="movie"]')?.focus());
  s = await press('Enter', 500);
  s = await press('ArrowDown', 200);
  expect(s.grid, '"Filmes" then Down did not enter the films grid', s);
  for (let i = 0; i < 8 && s.grid; i++) s = await press('ArrowLeft');
  expect(!!s.kb, 'Left along the grid\'s row did not end on the keyboard', s);
  s = await press('ArrowRight');
  expect(s.grid, 'Right from the keyboard did not return to the grid', s);
  const filmKey = s.key;

  // OK on a film: its page; Back: the same card, the query kept.
  await page.keyboard.press('Enter'); await settle(1400);
  s = await state();
  expect(/item=/.test(s.hash), 'OK on a film did not open its page', s);
  await page.goBack(); await settle(1600);
  s = await state();
  expect(/#\/search/.test(s.hash) && s.query === 'aur' && s.key === filmKey, 'Back from the film did not land on the same card with the query kept', s);

  // A person: their titles; Escape returns to the person's card.
  await open();
  await page.keyboard.type('mock actor', { delay: 30 }); await settle(900);
  await page.evaluate(() => document.querySelector('[data-search-chip="person"]')?.focus());
  if (await page.evaluate(() => !!document.activeElement?.matches('[data-search-chip]'))) {
    await page.keyboard.press('Enter'); await settle(500);
    s = await press('ArrowDown', 200);
    const personKey = s.key;
    expect(/^person:/.test(personKey), 'Down from the "Pessoas" chip did not reach a person', s);
    await page.keyboard.press('Enter'); await settle(1200);
    s = await state();
    expect(/person=/.test(s.hash) && s.results && s.first, 'OK on a person did not open their titles on the first one', s);
    await page.keyboard.press('Escape'); await settle(1200);
    s = await state();
    expect(!/person=/.test(s.hash) && s.key === personKey, 'Escape on the person\'s titles did not return to the person\'s card', s);
  } else issues.push({ step: steps, problem: 'no "Pessoas" chip for "mock actor" (the mock lists a cast for most series)' });

  // Escape: results → keyboard; keyboard → leave, focus on the header's search button.
  s = await press('Escape', 200);
  expect(!!s.kb, 'Escape in the results did not return to the keyboard', s);
  s = await press('Escape', 1200);
  expect(!/#\/search/.test(s.hash) && s.inTopbar && /pesquisa/i.test(s.label), 'Escape on the keyboard did not leave the search with focus on the header\'s search button', s);
  return { screen: screen.name, steps, reached: seen.size, controls: total, issues };
}

/** Profile panel (Module 7): focus inside, items, incognito on / off, Escape back to the avatar. */
async function walkProfiles(page, screen) {
  const issues = [];
  const seen = new Set();
  let steps = 0;
  const state = () => page.evaluate(() => {
    const el = document.activeElement;
    return {
      label: el?.getAttribute('aria-label') || (el?.textContent || '').trim().slice(0, 50),
      inPanel: !!el?.closest('dialog.profile-panel[open]'),
      avatar: !!el?.matches('.app-header__profile'),
      incognitoItem: !!el?.matches('.profile-panel__incognito'),
      checked: el?.getAttribute('aria-checked'),
      mark: !!document.querySelector('.app-header__profile .app-header__incognito'),
      open: !!document.querySelector('dialog.profile-panel[open]'),
    };
  });
  const settle = async (ms = 60) => { await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); await sleep(ms); };
  const press = async (key, wait = 60) => {
    await page.keyboard.press(key);
    await settle(wait);
    const p = await page.evaluate(probe);
    steps++;
    if (p.id) seen.add(p.id);
    if (!p.ok) issues.push({ step: steps, key, problem: p.problem, el: p.el, rect: p.rect });
    if (process.env.TRACE) console.log(`      ${key.padEnd(10)} ${p.zone.padEnd(6)} ${p.el ?? p.problem} [${(p.rect || []).join(',')}]`);
    return state();
  };
  const expect = (cond, problem, st) => { if (!cond) issues.push({ step: steps, problem, el: st?.label }); };
  for (let i = 0; i < 3 && await page.evaluate(() => !!document.querySelector('dialog[open]')); i++) { await page.keyboard.press('Escape'); await sleep(300); }
  await page.goto(`${BASE}${screen.route}`); await sleep(1500);
  // Up into the header, then Right to its last control: the avatar.
  let s;
  for (let i = 0; i < 12; i++) { s = await press('ArrowUp'); if (await page.evaluate(() => !!document.activeElement?.closest('[data-nav-zone="topbar"]'))) break; }
  for (let i = 0; i < 10; i++) s = await press('ArrowRight');
  expect(s.avatar, 'Right along the header did not end on the profile avatar', s);
  s = await press('Enter', 500);
  expect(s.open && s.inPanel, 'OK on the avatar did not open the panel with focus inside', s);
  const total = await page.evaluate(() => document.querySelectorAll('dialog.profile-panel[open] button:not(:disabled)').length);
  const items = new Set([s.label]);
  for (let i = 0; i < 8; i++) { s = await press('ArrowDown'); items.add(s.label); expect(s.inPanel, 'Down left the panel', s); }
  expect(s.incognitoItem, 'Down did not reach "Modo incógnito" at the end of the panel', s);
  expect(items.size >= 4, `Down reached only ${items.size} panel items`, s);
  for (let i = 0; i < 8; i++) { s = await press('ArrowUp'); expect(s.inPanel, 'Up left the panel', s); }
  for (let i = 0; i < 8 && !s.incognitoItem; i++) s = await press('ArrowDown');
  s = await press('Enter', 300);
  expect(s.checked === 'true' && s.mark, 'OK on "Modo incógnito" did not turn it on (or the avatar shows no mark)', s);
  s = await press('Escape', 400);
  expect(!s.open && s.avatar, 'Escape did not close the panel with focus back on the avatar', s);
  s = await press('Enter', 500);
  for (let i = 0; i < 8 && !s.incognitoItem; i++) s = await press('ArrowDown');
  s = await press('Enter', 300);
  expect(s.checked === 'false' && !s.mark, 'OK on "Modo incógnito" did not turn it off again', s);
  s = await press('Escape', 400);
  expect(!s.open && s.avatar, 'Escape did not close the panel the second time', s);
  return { screen: screen.name, steps, reached: seen.size, controls: total, issues };
}

/** Shared helpers of the Module 9 walks: the probe after every key, the focused control's state, expectations. */
function m9Walker(page) {
  const issues = [];
  const seen = new Set();
  let steps = 0;
  const state = () => page.evaluate(() => {
    const el = document.activeElement;
    const label = el?.querySelector?.('.set-row__label')?.textContent || el?.getAttribute('aria-label') || (el?.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 60);
    return {
      label,
      tag: el?.tagName?.toLowerCase() ?? '',
      row: !!el?.matches?.('.set-row'),
      col: el?.closest('.set-hub__col') ? [...document.querySelectorAll('.set-hub__col')].indexOf(el.closest('.set-hub__col')) : -1,
      inTopbar: !!el?.closest('[data-nav-zone="topbar"]'),
      current: el?.getAttribute('aria-current') === 'page',
      inDialog: !!el?.closest('dialog[open]'),
      dialog: document.querySelector('dialog[open]')?.getAttribute('aria-label') ?? '',
      checked: el?.getAttribute('aria-checked') ?? '',
      padKey: el?.getAttribute('data-pin-key') ?? '',
      readOnly: !!el?.readOnly,
      textField: !!el?.matches?.('input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=file]), textarea'),
      hash: location.hash,
      back: !!el?.matches?.('.set-page__back'),
    };
  });
  const settle = async (ms = 60) => { await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); await sleep(ms); };
  const press = async (key, wait = 60) => {
    await page.keyboard.press(key);
    await settle(wait);
    const p = await page.evaluate(probe);
    steps++;
    if (p.id && p.zone !== 'topbar') seen.add(p.id);
    if (!p.ok) issues.push({ step: steps, key, problem: p.problem, el: p.el, rect: p.rect });
    const st = { ...(await state()), pid: p.id };
    if (process.env.TRACE) console.log(`      ${key.padEnd(10)} ${p.zone.padEnd(6)} ${p.el ?? p.problem} [${(p.rect || []).join(',')}] label=${JSON.stringify(st.label)}`);
    return st;
  };
  const expect = (cond, problem, st) => { if (!cond) issues.push({ step: steps, problem, el: st?.label }); };
  /** Android Back: the app's handler first (closes a sheet / focuses the tab), else history back (the shell does that). */
  const back = async (wait = 1200) => {
    const handled = await page.evaluate(() => window.__nexusBack?.() ?? false);
    if (!handled) await page.goBack();
    await settle(wait);
    return state();
  };
  const closeDialogs = async () => { for (let i = 0; i < 3 && await page.evaluate(() => !!document.querySelector('dialog[open]')); i++) { await page.keyboard.press('Escape'); await sleep(300); } };
  const result = (screen, controls = 0) => ({ screen: screen.name, steps, reached: seen.size, controls, issues });
  return { issues, state, settle, press, expect, back, closeDialogs, result };
}

/** Settings hub (Module 9): rows, columns, the language sheet, a page and Back. */
async function walkSettings(page, screen) {
  const w = m9Walker(page);
  await w.closeDialogs();
  await page.goto(`${BASE}${screen.route}`); await sleep(1800);
  let s = await w.state();
  if (!s.row) { s = await w.press('ArrowDown'); }
  w.expect(s.row && s.col === 0 && /Fontes/.test(s.label), 'opening Settings did not focus the first row (Fontes)', s);
  const total = await page.evaluate(() => document.querySelectorAll('.set-hub button.set-row').length);
  const left = [s.label];
  for (let i = 0; i < 8; i++) { s = await w.press('ArrowDown'); if (s.label === left.at(-1)) break; left.push(s.label); w.expect(s.col === 0, 'Down left the first column', s); }
  w.expect(left.length >= 7, `Down reached only ${left.length} rows of the first column`, s);
  w.expect(/Sobre/.test(left.at(-1) ?? ''), 'Down did not end on "Sobre e privacidade"', s);
  for (let i = 0; i < 10 && !/^Fontes$/.test(s.label); i++) s = await w.press('ArrowUp');
  w.expect(/^Fontes$/.test(s.label), 'Up did not return to Fontes', s);
  s = await w.press('ArrowUp');
  w.expect(s.inTopbar && s.current && /Definições|Settings/.test(s.label), 'Up from the first row did not reach the header’s Settings entry', s);
  s = await w.press('ArrowDown');
  w.expect(/^Fontes$/.test(s.label), 'Down from the header did not return to Fontes', s);
  s = await w.press('ArrowRight');
  w.expect(s.col === 1 && /Leitor/.test(s.label), 'Right from Fontes did not reach Leitor (second column)', s);
  s = await w.press('ArrowLeft');
  w.expect(s.col === 0 && /^Fontes$/.test(s.label), 'Left from Leitor did not return to Fontes', s);
  s = await w.press('ArrowRight');
  for (let i = 0; i < 4 && !/Idioma/.test(s.label); i++) s = await w.press('ArrowDown');
  w.expect(/Idioma/.test(s.label), 'Down the second column did not reach Idioma', s);
  s = await w.press('Enter', 500);
  w.expect(s.inDialog && s.checked === 'true', 'OK on Idioma did not open its sheet on the language in use', s);
  for (let i = 0; i < 6; i++) { s = await w.press('ArrowDown'); w.expect(s.inDialog, 'Down left the language sheet', s); }
  for (let i = 0; i < 6; i++) { s = await w.press('ArrowUp'); w.expect(s.inDialog, 'Up left the language sheet', s); }
  s = await w.press('Escape', 400);
  w.expect(!s.inDialog && /Idioma/.test(s.label), 'Escape did not close the sheet on the Idioma row', s);
  for (let i = 0; i < 4 && !/Leitor/.test(s.label); i++) s = await w.press('ArrowUp');
  s = await w.press('Enter', 1500);
  w.expect(/#\/settings\/player/.test(s.hash), 'OK on Leitor did not open the player settings', s);
  s = await w.state();
  if (s.tag === 'body' || !s.tag) s = await w.press('ArrowDown');
  for (let i = 0; i < 14; i++) s = await w.press('ArrowDown');
  for (let i = 0; i < 30 && !s.inTopbar; i++) s = await w.press('ArrowUp');
  w.expect(s.inTopbar, 'Up never reached the header from the player settings', s);
  s = await w.press('ArrowDown');
  w.expect(!s.inTopbar, 'Down from the header did not return into the player settings', s);
  s = await w.back(1500);
  w.expect(/#\/settings$/.test(s.hash), 'Back did not return to the hub', s);
  await sleep(800);
  s = await w.state();
  w.expect(/Leitor/.test(s.label), 'Back from the player settings did not land on the Leitor row', s);
  return w.result(screen, total);
}

/** Parental settings (Module 9): the TV PIN pad, the profile editor, the lock after a restart. */
async function walkParental(page, screen) {
  const w = m9Walker(page);
  const PIN = '482916';
  await w.closeDialogs();
  await page.goto(`${BASE}${screen.route}`); await sleep(1800);
  let s = await w.state();
  if (!s.row) s = await w.press('ArrowDown');
  w.expect(/Criar PIN|Alterar PIN/.test(s.label), 'opening parental settings did not focus the PIN row', s);
  const creating = /Criar PIN/.test(s.label);
  if (creating) {
    s = await w.press('Enter', 600);
    w.expect(s.inDialog && s.padKey === '1', 'OK on "Criar PIN" did not open the pad with focus on its first key', s);
    s = await w.press('ArrowRight'); w.expect(s.padKey === '2', 'Right on the pad did not move to 2', s);
    s = await w.press('ArrowDown'); w.expect(s.padKey === '5', 'Down on the pad did not move to 5', s);
    for (const d of PIN + PIN) await page.keyboard.press(d);
    await w.settle(200);
    s = await w.state();
    w.expect(/Criar PIN/.test(s.label) && s.tag === 'button' && s.inDialog, 'with both entries full, the submit button did not take focus', s);
    s = await w.press('Enter', 900);
    w.expect(!s.inDialog, 'the PIN sheet did not close after creating the PIN', s);
  }
  // The child-profile editor: focus inside, Right → Guardar, Left back, Escape closes it on its row.
  for (let i = 0; i < 6 && !/Adicionar perfil infantil/.test(s.label); i++) s = await w.press('ArrowDown');
  w.expect(/Adicionar perfil infantil/.test(s.label), 'Down did not reach "Adicionar perfil infantil"', s);
  s = await w.press('Enter', 700);
  w.expect(s.inDialog, 'OK did not open the child-profile editor with focus inside', s);
  for (let i = 0; i < 4; i++) s = await w.press('ArrowDown');
  const item = s.label;
  s = await w.press('ArrowRight');
  w.expect(/Guardar/.test(s.label), 'Right from an item did not jump to Guardar', s);
  s = await w.press('ArrowLeft');
  w.expect(s.label === item, 'Left from Guardar did not return to the item', s);
  s = await w.press('Escape', 500);
  w.expect(!s.inDialog && /Adicionar perfil infantil/.test(s.label), 'Escape did not close the editor on its row', s);
  // A restart locks the page again: the pad has focus; a wrong PIN is refused; the right one opens.
  await page.reload(); await sleep(2500);
  await page.goto(`${BASE}${screen.route}`); await sleep(1800);
  s = await w.state();
  if (!s.padKey) s = await w.press('ArrowDown');
  w.expect(s.padKey === '1', 'the locked page did not focus the pad', s);
  const moves = [['ArrowRight', '2'], ['ArrowDown', '5'], ['ArrowLeft', '4'], ['ArrowUp', '1'], ['ArrowDown', '4'], ['ArrowDown', '7'], ['ArrowDown', 'clear']];
  for (const [k, want] of moves) { s = await w.press(k); w.expect(s.padKey === want, `${k} on the pad did not reach ${want}`, s); }
  for (const d of '000000') await page.keyboard.press(d);
  await w.settle(200);
  s = await w.press('Enter', 900);
  w.expect(await page.evaluate(() => !!document.querySelector('[role="alert"]')), 'a wrong PIN was not refused', s);
  w.expect(await page.evaluate(() => !!document.querySelector('.pin-pad')), 'a wrong PIN opened the page', s);
  s = await w.state();
  if (!s.padKey) { await page.evaluate(() => document.querySelector('[data-pin-key="1"]')?.focus()); }
  for (const d of PIN) await page.keyboard.press(d);
  await w.settle(200);
  s = await w.state();
  w.expect(/Abrir/.test(s.label), 'after six digits the "Abrir" button did not take focus', s);
  s = await w.press('Enter', 900);
  w.expect(await page.evaluate(() => !document.querySelector('.pin-pad') && !!document.querySelector('.profile-row__main')), 'the right PIN did not open the page', s);
  if (creating) await page.evaluate(() => { localStorage.removeItem('nexus.parental.pin.v1'); localStorage.removeItem('nexus.parental.profiles.v1'); });
  return w.result(screen, 0);
}

/** Sources (Module 9): the list, a source's page, the Xtream form and the channel manager. */
async function walkSourcesM9(page, screen) {
  const w = m9Walker(page);
  await w.closeDialogs();
  await page.goto(`${BASE}${screen.route}`); await sleep(1800);
  let s = await w.state();
  if (!s.tag || s.tag === 'body') s = await w.press('ArrowDown');
  const total = await page.evaluate(() => document.querySelectorAll('main button:not(:disabled)').length);
  for (let i = 0; i < 6 && !/PIPO Demo|localhost|mock/i.test(s.label); i++) s = await w.press('ArrowDown');
  // TV: the cards are two columns (the demo, then the mock source on its right): Right, Right.
  for (let i = 0; i < 3 && !/localhost|mock/i.test(s.label); i++) s = await w.press('ArrowRight');
  w.expect(/localhost|mock/i.test(s.label), 'the mock source card was not reached', s);
  const card = s.label;
  s = await w.press('ArrowRight');
  w.expect(s.tag === 'button' && /Mostrar|Show/.test(s.label), 'Right from a card did not reach its switch', s);
  s = await w.press('ArrowLeft');
  w.expect(s.label === card, 'Left from the switch did not return to the card', s);
  s = await w.press('Enter', 1500);
  w.expect(/#\/sources\/[^/]+$/.test(s.hash), 'OK on the card did not open the source page', s);
  s = await w.state();
  if (!s.tag || s.tag === 'body') s = await w.press('ArrowDown');
  for (let i = 0; i < 9; i++) s = await w.press('ArrowDown');
  s = await w.press('ArrowRight');
  for (let i = 0; i < 6; i++) s = await w.press('ArrowDown');
  for (let i = 0; i < 40 && !s.inTopbar; i++) { const before = s.pid; s = await w.press('ArrowUp'); if (s.back) { s = await w.press('ArrowUp'); break; } if (s.pid === before && !s.inTopbar) break; }
  w.expect(s.inTopbar, 'Up from the source page did not reach the header', s);
  // The Xtream form: fields stay read-only until OK (the TV keyboard opens only then).
  await page.goto(`${BASE}#/sources/new`); await sleep(1400);
  s = await w.state();
  if (!s.tag || s.tag === 'body') s = await w.press('ArrowDown');
  let fields = 0;
  for (let i = 0; i < 14; i++) {
    s = await w.press('ArrowDown');
    if (s.textField) { fields++; w.expect(s.readOnly, 'a text field took focus without being locked (the keyboard would open)', s); }
    if (/Adicionar fonte/.test(s.label)) break;
  }
  w.expect(fields >= 3, `Down reached only ${fields} text fields of the form`, s);
  // The channel manager: rows of the long list one by one, Right across a row, Left back.
  await page.goto(`${BASE}#/sources`); await sleep(1200);
  await page.locator('.source-card__main', { hasText: /localhost|mock/i }).first().click();
  await page.waitForURL(/#\/sources\/[^/]+$/);
  const id = decodeURIComponent(new URL(page.url()).hash.replace(/^#\/sources\//, ''));
  await page.goto(`${BASE}#/sources/${encodeURIComponent(id)}/manage`); await sleep(1800);
  await page.evaluate(() => document.activeElement?.blur?.());
  s = await w.press('ArrowDown');
  for (let i = 0; i < 8 && !/Número do canal|Channel number/.test(s.label); i++) s = await w.press('ArrowDown');
  w.expect(/Número do canal|Channel number/.test(s.label), 'Down did not reach the first channel row', s);
  const rows = new Set([s.label]);
  for (let i = 0; i < 10; i++) { s = await w.press('ArrowDown'); rows.add(s.label); }
  w.expect(rows.size >= 8, `Down moved through only ${rows.size} channel rows`, s);
  const row = s.label;
  for (let i = 0; i < 3; i++) s = await w.press('ArrowRight');
  w.expect(s.tag === 'button' && s.label !== row, 'Right did not move across the row’s buttons', s);
  for (let i = 0; i < 3; i++) s = await w.press('ArrowLeft');
  w.expect(s.label === row, 'Left did not come back to the row’s number', s);
  return w.result(screen, total);
}

// ---------- Module 10: splash, welcome, licence ----------

let breakStoreInit = false;
/** While sessionStorage 'qa.breakStore' is '1', reading the saved channels / guide / titles from IndexedDB fails (splash error). */
async function installBreakStore(page) {
  if (breakStoreInit) return;
  breakStoreInit = true;
  await page.addInitScript(() => {
    if (sessionStorage.getItem('qa.breakStore') !== '1') return;
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (...a) {
      if (['channels', 'epg', 'vod'].includes(this.name)) throw new DOMException('qa: storage made unreadable', 'UnknownError');
      return get.apply(this, a);
    };
  });
}

let shellInit = false;
/**
 * A stand-in for the Android shell on the next load, while localStorage 'qa.shell' is set: licenseInfo() returns
 * localStorage 'qa.license', billingBuy / billingRestore are only recorded (window.__qaCalls), `pairing` adds the TV's
 * phone pairing. With the bridge the app sends provider requests through the shell's /__nexus/fetch: answered from the mock.
 */
async function useShell(page, { license, pairing = false } = {}) {
  if (!shellInit) {
    shellInit = true;
    await page.addInitScript(() => {
      const cfg = localStorage.getItem('qa.shell');
      if (!cfg) return;
      const { pairing } = JSON.parse(cfg);
      window.__qaCalls = [];
      window.NexusAndroid = {
        play: () => false,
        version: () => 'qa',
        licenseInfo: () => localStorage.getItem('qa.license'),
        billingBuy: () => { window.__qaCalls.push('buy'); return true; },
        billingRestore: () => { window.__qaCalls.push('restore'); return true; },
        ...(pairing ? { pairingStart: () => JSON.stringify({ error: 'no-network' }), pairingStop: () => true } : {}),
      };
    });
  }
  await page.route('**/__nexus/fetch?**', async (route) => {
    const target = new URL(route.request().url()).searchParams.get('url');
    try { await route.fulfill({ response: await route.fetch({ url: target }) }); } catch { await route.abort(); }
  });
  await page.evaluate(({ license, pairing }) => {
    localStorage.setItem('qa.shell', JSON.stringify({ pairing }));
    if (license) localStorage.setItem('qa.license', license); else localStorage.removeItem('qa.license');
  }, { license, pairing });
}
async function dropShell(page) {
  await page.evaluate(() => { localStorage.removeItem('qa.shell'); localStorage.removeItem('qa.license'); sessionStorage.removeItem('nexus.licenseCard.dismissed'); });
  await page.unroute('**/__nexus/fetch?**');
}

/** Splash (Module 10): the monogram's place, the failed start and its actions. */
async function walkSplash(page, screen) {
  const w = m9Walker(page);
  await w.closeDialogs();
  await installBreakStore(page);
  await page.goto(`${BASE}#/`); await page.reload(); await sleep(450);
  const geo = await page.evaluate(() => {
    const m = document.querySelector('.splash .nx-monogram');
    if (!m) return null;
    const r = m.getBoundingClientRect();
    return { dx: Math.round(r.left + r.width / 2 - innerWidth / 2), dy: Math.round(r.top + r.height / 2 - innerHeight / 2) };
  });
  w.expect(geo && Math.abs(geo.dx) <= 2 && Math.abs(geo.dy) <= 2, `the splash monogram is not on the centre of the screen (${JSON.stringify(geo)})`, { label: 'splash' });
  await page.waitForURL(/#\/home/, { timeout: 15000 }).catch(() => w.expect(false, 'a healthy start did not reach Home', { label: page.url() }));
  // A failed start.
  await page.evaluate(() => sessionStorage.setItem('qa.breakStore', '1'));
  await page.goto(`${BASE}#/`); await page.reload(); await sleep(2800);
  let s = await w.state();
  w.expect(/Tentar novamente/.test(s.label), 'the failed start did not focus "Tentar novamente"', s);
  const p0 = await page.evaluate(probe);
  if (!p0.ok) w.issues.push({ step: 0, key: '(initial)', problem: p0.problem, el: p0.el, rect: p0.rect });
  s = await w.press('ArrowRight'); w.expect(/Gerir fontes/.test(s.label), 'Right did not reach "Gerir fontes"', s);
  s = await w.press('ArrowRight'); w.expect(/Continuar sem carregar/.test(s.label), 'Right did not reach "Continuar sem carregar"', s);
  s = await w.press('ArrowRight'); w.expect(/Continuar sem carregar/.test(s.label), 'Right past the last action moved focus away', s);
  s = await w.press('ArrowDown'); w.expect(/Continuar sem carregar/.test(s.label), 'Down past the last action moved focus away', s);
  s = await w.press('ArrowLeft'); w.expect(/Gerir fontes/.test(s.label), 'Left did not come back to "Gerir fontes"', s);
  s = await w.press('ArrowUp'); w.expect(/Tentar novamente/.test(s.label), 'Up did not come back to "Tentar novamente"', s);
  s = await w.press('ArrowLeft'); w.expect(/Tentar novamente/.test(s.label), 'Left before the first action moved focus away', s);
  const scrolled = await page.evaluate(() => (document.scrollingElement?.scrollTop ?? 0) + (document.querySelector('.splash')?.scrollTop ?? 0));
  w.expect(scrolled === 0, 'arrows scrolled the splash', s);
  s = await w.press('ArrowRight'); s = await w.press('ArrowRight');
  s = await w.press('Enter', 1900);
  w.expect(/#\/home/.test(s.hash) && s.tag === 'button', 'OK on "Continuar sem carregar" did not open Home with focus on a control', s);
  await page.evaluate(() => sessionStorage.removeItem('qa.breakStore'));
  await page.goto(`${BASE}#/`); await page.reload();
  await page.waitForURL(/#\/home/, { timeout: 15000 }).catch(() => w.expect(false, 'the start after the failure did not reach Home', { label: page.url() }));
  await sleep(800);
  return w.result(screen, 3);
}

/** Welcome (Module 10): every way to add a list, in the browser and on a TV shell with phone pairing. */
async function walkWelcome(page, screen) {
  const w = m9Walker(page);
  await w.closeDialogs();
  for (const pairing of [false, true]) {
    const where = pairing ? 'TV with pairing' : 'browser';
    if (pairing) await useShell(page, { pairing: true });
    await page.goto(`${BASE}#/home`); await page.goto(`${BASE}#/welcome`); await page.reload(); await sleep(1900);
    let s = await w.state();
    w.expect(s.row && (pairing ? /^Adicionar pelo telemóvel/ : /^Conta Xtream Codes/).test(s.label), `opening the welcome did not focus its first choice (${where})`, s);
    const seen = [s.label];
    for (let i = 0; i < 5; i++) { s = await w.press('ArrowDown'); if (!seen.includes(s.label)) seen.push(s.label); }
    for (const x of [...(pairing ? ['Adicionar pelo telemóvel'] : []), 'Conta Xtream Codes', 'Ligação da lista', 'Ficheiro da lista']) {
      w.expect(seen.some((l) => l.startsWith(x)), `Down did not reach "${x}" (${where})`, s);
    }
    const here = s.label;
    s = await w.press('ArrowLeft'); w.expect(s.tag === 'button' && !s.inTopbar, `Left lost focus (${where})`, s);
    s = await w.press('ArrowRight'); w.expect(s.tag === 'button' && !s.inTopbar, `Right lost focus (${where})`, s);
    w.expect(s.label === here, `Left / Right moved away from "${here}" (${where})`, s);
    for (let i = 0; i < 9 && !s.inTopbar; i++) s = await w.press('ArrowUp');
    w.expect(s.inTopbar, `Up from the first choice did not reach the header (${where})`, s);
    s = await w.press('ArrowDown'); w.expect(!s.inTopbar && s.row, `Down from the header did not come back to the choices (${where})`, s);
    for (let i = 0; i < 6 && !/^Ligação da lista/.test(s.label); i++) s = await w.press('ArrowDown');
    s = await w.press('Enter', 1500);
    w.expect(/#\/sources\/new\?.*type=m3u-url/.test(s.hash), `OK on "Ligação da lista" did not open the form on that kind (${where})`, s);
    const tab = await page.evaluate(() => document.querySelector('[role="tab"][aria-selected="true"]')?.textContent ?? '');
    w.expect(/M3U/.test(tab) && !/Xtream/.test(tab), `the form did not open on the M3U link kind (${tab}, ${where})`, s);
    s = await w.back(1500);
    w.expect(/#\/welcome/.test(s.hash) && /^Ligação da lista/.test(s.label), `Back from the form did not return to "Ligação da lista" (${where})`, s);
    if (pairing) await dropShell(page);
  }
  await page.goto(`${BASE}#/home`); await page.reload(); await sleep(1500);
  return w.result(screen, 0);
}

/** Licence (Module 10): paywall, licence check, the trial card on Home and Settings → Sobre, with a stand-in shell. */
async function walkLicense(page, screen) {
  const w = m9Walker(page);
  await w.closeDialogs();
  const lic = (o, billing = { status: 'ready', pending: false, price: '7,99 €' }) =>
    JSON.stringify({ channel: 'production', debug: false, status: 'trial', daysLeft: 2, periodDays: 3, locked: false, billing, ...o });
  await useShell(page, { license: lic({ status: 'expired', daysLeft: 0, locked: true }) });
  await page.goto(`${BASE}${screen.route}`); await page.reload(); await sleep(2300);
  let s = await w.state();
  w.expect(/Comprar · 7,99 €/.test(s.label), 'the paywall did not focus "Comprar"', s);
  s = await w.press('ArrowRight'); w.expect(/Restaurar compra/.test(s.label), 'Right did not reach "Restaurar compra"', s);
  s = await w.press('ArrowRight'); w.expect(s.row && /Definições|Sobre e privacidade/.test(s.label), 'Right from the purchase buttons did not reach the Settings / About rows', s);
  for (let i = 0; i < 2 && !/Sobre e privacidade/.test(s.label); i++) s = await w.press('ArrowDown');
  w.expect(/Sobre e privacidade/.test(s.label), 'Down did not reach "Sobre e privacidade"', s);
  s = await w.press('ArrowUp'); w.expect(/Definições/.test(s.label), 'Up did not return to "Definições"', s);
  s = await w.press('ArrowLeft'); w.expect(/Comprar|Restaurar compra/.test(s.label), 'Left from the rows did not return to the purchase buttons', s);
  for (let i = 0; i < 8 && !s.inTopbar; i++) s = await w.press('ArrowUp');
  w.expect(s.inTopbar, 'Up from the paywall did not reach the header', s);
  s = await w.press('ArrowDown'); w.expect(!s.inTopbar && s.tag === 'button', 'Down from the header did not return to the paywall', s);
  for (let i = 0; i < 3 && !/Comprar/.test(s.label); i++) s = await w.press('ArrowLeft');
  s = await w.press('Enter', 300);
  w.expect((await page.evaluate(() => window.__qaCalls?.slice() ?? [])).includes('buy'), 'OK on "Comprar" did not ask Play for the purchase', s);
  w.expect(await page.evaluate(() => !!document.querySelector('.paywall')), 'OK on "Comprar" left the paywall', s);
  s = await w.press('ArrowRight'); s = await w.press('ArrowRight');
  w.expect(/Definições/.test(s.label), 'the "Definições" row was not reached again', s);
  s = await w.press('Enter', 1500);
  w.expect(/#\/settings$/.test(s.hash) && await page.evaluate(() => !document.querySelector('.paywall') && !!document.querySelector('.set-hub')), '"Definições" did not open while locked', s);
  s = await w.back(1600);
  w.expect(/#\/live/.test(s.hash) && await page.evaluate(() => !!document.querySelector('.paywall')), 'Back did not return to the paywall', s);
  w.expect(/Definições/.test(s.label), 'Back did not land on the "Definições" row', s);
  // The licence check gives way to the screen once the trial is confirmed.
  await page.evaluate((j) => localStorage.setItem('qa.license', j), lic({ status: 'checking', daysLeft: 0, locked: true }));
  await page.goto(`${BASE}#/home`); await page.reload(); await sleep(1500);
  w.expect(await page.evaluate(() => !!document.querySelector('.paywall--checking')), 'the licence check was not shown', { label: 'checking' });
  await page.evaluate((j) => { localStorage.setItem('qa.license', j); window.__nexusLicense?.(j); }, lic({}));
  await w.settle(1900);
  s = await w.state();
  w.expect(s.tag === 'button' && !s.inTopbar && /Reproduzir/.test(s.label), 'after the check the remote did not land on Home’s primary control', s);
  // The trial card on Home.
  for (let i = 0; i < 14 && !/Comprar · 7,99 €/.test(s.label); i++) s = await w.press('ArrowDown');
  w.expect(/Comprar · 7,99 €/.test(s.label), 'Down did not reach the trial card', s);
  s = await w.press('ArrowRight'); w.expect(/Restaurar compra/.test(s.label), 'Right did not reach "Restaurar compra" on the card', s);
  s = await w.press('ArrowRight'); w.expect(/Fechar aviso/.test(s.label), 'Right did not reach the card’s close button', s);
  s = await w.press('Enter', 500);
  w.expect(await page.evaluate(() => !document.querySelector('.license-card:not(.license-card--compact)')), 'the close button did not dismiss the card', s);
  w.expect(s.tag === 'button' && !s.inTopbar && !/Fechar aviso/.test(s.label), 'closing the card lost focus', s);
  // Settings → Sobre: the licence actions.
  await page.goto(`${BASE}#/settings/about`); await sleep(1600);
  s = await w.state();
  for (let i = 0; i < 30 && !/Comprar/.test(s.label); i++) s = await w.press('ArrowDown');
  w.expect(/Comprar · 7,99 €/.test(s.label), 'Down did not reach the licence actions in Sobre', s);
  s = await w.press('ArrowRight'); w.expect(/Restaurar compra/.test(s.label), 'Right did not reach "Restaurar compra" in Sobre', s);
  await dropShell(page);
  await page.goto(`${BASE}#/home`); await page.reload(); await sleep(1500);
  return w.result(screen, 0);
}

(async () => {
  const only = arg('screens')?.split(',');
  const mock = spawn('node', [path.join(ROOT, 'scripts/mock-provider.mjs'), '--port', String(MOCK_PORT), '--channels', '300', '--movies', '1200', '--series', '40', '--art', '1', '--no-guide', '5', '--guide-hours', '30'], { env: { ...process.env, QUIET: '1' }, stdio: 'ignore' });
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
      const r = s.custom ? await s.custom(page, s) : await walk(page, s);
      report.screens.push(r);
      if (r.issues.length) failed = true;
      const status = r.issues.length ? `FAIL (${r.issues.length})` : 'ok';
      console.log(`${s.name.padEnd(20)} ${status.padEnd(10)} steps ${String(r.steps).padStart(3)} · reached ${r.reached}/${r.controls} controls`);
      for (const i of r.issues.slice(0, process.env.ALL_ISSUES ? 100 : 8)) console.log(`    #${i.step} ${i.key ?? ''} ${i.problem}${i.el ? ` — ${i.el}` : ''}${i.rect ? ` [${i.rect.join(',')}]` : ''}`);
    }
  } catch (e) { report.error = String(e); failed = true; console.error(e); }
  const out = arg('json');
  if (out) fs.writeFileSync(out, JSON.stringify(report, null, 1));
  await browser.close(); server.kill(); mock.kill();
  process.exit(failed ? 1 : 0);
})();
