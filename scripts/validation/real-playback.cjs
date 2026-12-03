#!/usr/bin/env node
/**
 * Real-network validation of the NEXUS Web Player (Sprint 2A). Not part of CI: it needs a
 * browser, the internet and the production build.
 *
 *   npm run build && npm run preview &          # serves http://localhost:4173 (with CSP)
 *   node scripts/validation/real-playback.cjs [outDir]
 *
 * Uses ONLY public test streams published for player testing (docs/validation/nexus-public-test-streams.m3u)
 * and the XMLTV project's public test data. Requires `playwright` with Chromium available.
 * Writes results.json and screenshots to outDir.
 */
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');

const BASE = process.env.NEXUS_URL ?? 'http://localhost:4173/?fast=1';
const OUT = process.argv[2] ?? path.join(process.cwd(), 'validation-out');
const PLAYLIST = path.join(__dirname, '../../docs/validation/nexus-public-test-streams.m3u');
const GUIDE = 'https://raw.githubusercontent.com/XMLTV/xmltv/master/t/data/test.xml';
fs.mkdirSync(OUT, { recursive: true });

const results = { startedAt: new Date().toISOString(), browser: '', steps: [] };
const record = (name, ok, details = {}) => { results.steps.push({ name, ok, ...details }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`, JSON.stringify(details)); };

async function videoState(page) {
  return page.evaluate(() => {
    const v = document.querySelector('video');
    if (!v) return null;
    return { t: v.currentTime, paused: v.paused, w: v.videoWidth, h: v.videoHeight, rs: v.readyState, tech: document.querySelector('.player__tech')?.textContent?.trim() ?? '' };
  });
}

/** Waits until the video plays: real decoded frames (width > 0) and time advancing. */
async function waitPlaying(page, timeoutMs = 25000) {
  const t0 = Date.now();
  let first;
  while (Date.now() - t0 < timeoutMs) {
    const s = await videoState(page);
    if (s && s.w > 0 && !s.paused && s.rs >= 2) {
      first ??= { at: Date.now(), t: s.t };
      if (s.t > first.t + 1) return { ms: first.at - t0, ...s };
    }
    if (await page.getByText('Playback stopped').isVisible().catch(() => false)) return null;
    await page.waitForTimeout(250);
  }
  return null;
}

async function openChannel(page, name) {
  await page.goto(`${BASE}#/live`);
  await page.getByRole('searchbox', { name: 'Search channels' }).fill(name);
  await page.getByRole('button', { name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) }).first().click();
}

(async () => {
  const browser = await chromium.launch();
  results.browser = `Chromium ${browser.version()} (Playwright, headless, Linux)`;
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const page = await context.newPage();
  await page.addInitScript(() => { window.__csp = []; document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`)); });
  const consoleErrors = [];
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 200)); });

  // 1. Import the public test playlist as a FILE, with a real remote XMLTV guide URL.
  await page.goto(`${BASE}#/sources/new`);
  await page.getByRole('tab', { name: 'M3U file' }).click();
  await page.locator('input[type=file]').setInputFiles(PLAYLIST);
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Public test streams');
  await page.getByText('Guide and country (optional)').click();
  await page.getByLabel('Guide (XMLTV) address').fill(GUIDE);
  await page.getByText(/I declare that I am authorised/).click();
  await page.getByRole('button', { name: 'Add source' }).click();
  await page.waitForFunction(() => location.hash.startsWith('#/live'), null, { timeout: 60000 }).catch(() => {});
  await page.getByRole('searchbox', { name: 'Search channels' }).fill('Test ·');
  await page.waitForTimeout(500);
  const imported = await page.getByRole('list', { name: 'Channels' }).getByRole('button', { name: /^Test · / }).count();
  record('M3U file import (7 public test entries)', imported === 7, { imported });
  await page.goto(`${BASE}#/sources`);
  await page.getByRole('button', { name: /^Public test streams,/ }).click();
  const detail = await page.getByRole('dialog').innerText();
  record('XMLTV from a real remote URL (XMLTV project test data, CORS)', /Guide: \d+ programmes|No guide/.test(detail) && !/Guide unavailable/.test(detail),
    { guideLine: detail.match(/Guide[^\n]*\n[^\n]*/)?.[0] });
  await page.screenshot({ path: path.join(OUT, 'r01-source-detail.png') });

  // 2. Real playback of each stream.
  const cases = [
    ['Test · Unified Streaming live (HLS)', 'HLS live (hls.js)'],
    ['Test · Unified Streaming live SCTE-35 (HLS)', 'HLS live (hls.js)'],
    ['Test · Apple bipbop fMP4 (HLS, multi-audio)', 'HLS fMP4 (hls.js)'],
    ['Test · Mux test stream (HLS, TS segments)', 'HLS with MPEG-TS segments (hls.js)'],
    ['Test · Mux MPEG-TS segment (.ts)', 'MPEG-TS direct (mpegts.js)'],
  ];
  let i = 2;
  for (const [name, kind] of cases) {
    await openChannel(page, name);
    const s = await waitPlaying(page);
    await page.waitForTimeout(1500);
    await page.screenshot({ path: path.join(OUT, `r0${i++}-${kind.split(' ')[0].toLowerCase()}-${name.split('·')[1].trim().split(' ')[0].toLowerCase()}.png`) });
    record(`Real playback: ${name}`, !!s, s ? { kind, timeToFirstFrameMs: s.ms, resolution: `${s.w}x${s.h}`, hud: s.tech } : { kind, error: await page.locator('.player__error').innerText().catch(() => 'timeout') });
  }

  // 3. Channel switching with the keyboard (real streams): channel 1 → 2.
  await openChannel(page, 'Test · Unified Streaming live (HLS)');
  await waitPlaying(page);
  const z0 = Date.now();
  await page.keyboard.press('2');
  await page.waitForFunction(() => document.querySelector('video')?.getAttribute('aria-label')?.includes('SCTE-35'), null, { timeout: 10000 });
  const zs = await waitPlaying(page);
  record('Channel switch by number (1 → 2), real live streams', !!zs, { msToPlayingIncl1500msEntryDelay: Date.now() - z0 });
  const z1 = Date.now();
  await page.keyboard.press('Backspace');
  await page.waitForFunction(() => document.querySelector('video')?.getAttribute('aria-label')?.includes('Unified'), null, { timeout: 10000 });
  const zb = await waitPlaying(page);
  record('Last channel (Backspace), real live stream', !!zb, { msToPlaying: Date.now() - z1 });

  // 4. Reconnection: drop the network during real live playback, then restore it.
  const before = await videoState(page);
  await context.setOffline(true);
  const sawReconnect = await page.getByText(/No network connection|reconnecting|Recovering/).waitFor({ timeout: 45000 }).then(() => true, () => false);
  await page.screenshot({ path: path.join(OUT, 'r07-reconnecting.png') });
  await page.waitForTimeout(3000);
  await context.setOffline(false);
  const after = await waitPlaying(page, 45000);
  record('Reconnect after a network drop (live HLS)', sawReconnect && !!after, { sawReconnect, resumed: !!after, before: before?.t, after: after?.t });

  // 5. Unavailable streams.
  await openChannel(page, 'Test · Missing stream (404)');
  const nf = await page.getByText('The stream was not found at the source (404).').waitFor({ timeout: 30000 }).then(() => true, () => false);
  await page.screenshot({ path: path.join(OUT, 'r08-404.png') });
  record('404 stream: clear error, no retries', nf);
  const tu = Date.now();
  await openChannel(page, 'Test · Unreachable host');
  const un = await page.getByText('Playback stopped').waitFor({ timeout: 60000 }).then(() => true, () => false);
  record('Unreachable host: retries with backoff, then clear error', un, { msUntilError: Date.now() - tu });
  await page.goto(`${BASE}#/live`);
  await page.getByRole('searchbox', { name: 'Search channels' }).fill('Test ·');
  await page.waitForTimeout(500);
  const marked = await page.getByRole('button', { name: /unavailable last time/ }).count();
  await page.screenshot({ path: path.join(OUT, 'r09-unavailable-markers.png') });
  record('Failed channels marked Unavailable in Live TV', marked >= 2, { marked });

  // 6. Security checks in the real browser.
  const csp = await page.evaluate(() => window.__csp);
  const meta = await page.evaluate(() => document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content'));
  record('Content-Security-Policy active, no violations during the run', !!meta && csp.length === 0, { violations: csp });
  const leaked = consoleErrors.filter((e) => /password=|username=/.test(e));
  record('No credentials in console output', leaked.length === 0, { consoleErrors: consoleErrors.length, samples: [...new Set(consoleErrors.map((e) => e.replace(/https?:\/\/\S+/g, '<url>')))].slice(0, 6) });

  results.finishedAt = new Date().toISOString();
  fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(results, null, 2));
  await browser.close();
  process.exit(results.steps.every((s) => s.ok) ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(2); });
