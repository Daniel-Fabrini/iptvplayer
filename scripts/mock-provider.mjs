#!/usr/bin/env node
/**
 * Local mock IPTV provider for development and end-to-end tests. NOT a content source.
 *
 * Serves a fictional line-up (generated names) whose streams point at PUBLIC TEST STREAMS
 * published for player testing (Unified Streaming, Apple, Mux). Implements the subset of the
 * Xtream Codes API, M3U and XMLTV endpoints NEXUS uses, with CORS enabled.
 *
 *   node scripts/mock-provider.mjs [--port 8787] [--channels 120] [--movies 0] [--series 0] [--info-delay 0] [--guide-hours 48] [--images 0] [--dead-logos 0] [--missing-logos N] [--img-delay 0]
 *
 *   --movies / --series add a fictional VOD catalogue (titles start with "Mock"); --info-delay (ms) slows
 *   get_series_info / get_vod_info down to simulate a slow provider. GET /__stats returns request counts
 *   per action (for the performance measurements in docs/tv-navigation.md).
 *
 *   Xtream:  server http://localhost:8787   username mock   password mock
 *   M3U:     http://localhost:8787/get.php?username=mock&password=mock&type=m3u_plus
 *   XMLTV:   http://localhost:8787/xmltv.php?username=mock&password=mock  (gzip: /guide.xml.gz)
 *
 *   --long-series 1: first series gets 3 seasons (S1: 44 episodes) with per-episode artwork field variations.
 *
 *   --bare N: one movie in N (the 23rd, 46th… with N=23) has no poster and get_vod_info answers with an empty info
 *   block, like real catalogues: the app must fall back to initials and say what is missing. One series in N (the 11th,
 *   22nd… with N=11, the 23rd… with N=23) likewise has no cover and get_series_info answers with no details and no
 *   episodes.
 *
 *   --no-guide N: one channel in N (the 3rd of every N) has no guide at all (no tvg-id and no listings), like
 *   real playlists: Live TV must show such channels intentionally (category · country, no empty bars).
 *
 *   --guide-past H (default 6; 30 with --art): hours of guide before now. --guide-hours H: hours after now (default 48;
 *   84 with --art, so the TV guide offers today and the next three days). Earlier listings are added before the usual
 *   ones: what is on now is the same whatever --guide-past says.
 *
 *   --catchup N (default 0; 6 with --art): one channel in N (the 1st, 7th… with N=6) declares a 3-day archive
 *   (tv_archive=1, tv_archive_duration=3), like real Xtream panels; the others none.
 *
 *   --art 1: cinematic generated artwork instead of plain gradients (screenshots, design reviews): SVG posters
 *   (2:3, with a title and a "PIPO mock pictures" billing line), 16:9 backdrops (get_vod_info / get_series_info
 *   `backdrop_path`), episode stills and channel wordmark logos. Scenes (mountains, skyline, sea, dunes) and
 *   palettes are seeded by id, so a title's poster and backdrop match. Movie details (get_vod_info) then also
 *   carry most of what real panels send: a duration, director and cast, a star rating, an age certificate (under
 *   the field names panels use: certification / mpaa_rating / age), a YouTube trailer id (Blender open movies,
 *   CC-licensed), several backdrops, a TMDB-like id, video quality and, for some, an original title; a few
 *   titles leave each of them out so the fallbacks show. Implies --images 1 and keeps the same
 *   --dead-logos / --missing-logos behaviour. Still fictional and labelled: no third-party images. The guide
 *   then also carries a one-paragraph fictional synopsis, a category and (for series-like shows) an episode
 *   number per programme, so the Live TV preview can be reviewed with realistic text; and the shapes real guides
 *   have: short bulletins (10 / 15 min) on one channel in five, 4-hour-plus marathons on one in seven, holes with no
 *   listing on one in eight. Series (get_series_info) then
 *   carry several seasons of varied length (the 4th series has a 120-episode first season, for performance),
 *   fictional episode titles and plots (a few episodes have no title of their own), stills on most series but not
 *   all (and a few episodes without one), and, like movies, a trailer, several backdrops, an age certificate, an
 *   original title and a cast for some and not others. The get_series list itself also carries a cast and a director for
 *   most series, as real panels send them there (invented "Mock Actor …" names shared between titles: the search's
 *   people results, Module 7).
 *
 *   --sports 1 (default with --art): eight fictional sports channels (stream ids 2000–2007, after every other channel, so
 *   earlier ids never move) with a sports guide for the Sports hub (Module 6): football ("Liga Mock: Mock FC Aurora vs
 *   Mock United", live now on three channels under three spellings), basketball ("Liga Mock de Basquetebol: Mock City
 *   Hoopers vs Mock Bay Dunkers", on two channels), a Grand Prix weekend ("Fórmula 1: Grande Prémio Mock — Qualificação"),
 *   a fight card ("UFC Mock 999: …"), a national-teams cup ("Taça Mock das Nações"), tennis, volleyball ("Superliga Mock
 *   de Voleibol"), futsal, handball, a match whose listing names no sport (shown as "other"), events later today, in the
 *   next days and finished a moment ago (one channel keeps a 3-day archive), a replay "(R)", highlights ("Resumo"), and
 *   sports magazines / previews that are NOT events. A few listings carry a programme image (/art/sport/<n>.svg).
 *   Every team, competition and athlete name is invented and contains "Mock".
 *
 * Everything it returns is labelled as simulated: channel names contain "Mock", programme titles
 * start with "[Mock]", and the account carries a "SIMULATED" notice. It is not a provider and
 * its account is not a subscription.
 */
import { createServer } from 'node:http';
import { deflateSync as deflate, gzipSync } from 'node:zlib';

const arg = (name, def) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? Number(process.argv[i + 1]) : def; };
const PORT = arg('port', 8787);
const COUNT = arg('channels', 120);
const MOVIES = arg('movies', 0);
const SERIES = arg('series', 0);
const INFO_DELAY = arg('info-delay', 0);
// (ART is read below; the guide span defaults depend on it.)
// --images 1: every channel / movie / series gets generated artwork (/img/<kind>/<id>.png), oversized like
// many real providers' posters (600×900, logos 400×400), to measure image loading and decoding.
const ART = arg('art', 0) > 0;
const GUIDE_HOURS = arg('guide-hours', ART ? 84 : 48);
const GUIDE_PAST = Math.max(6, arg('guide-past', ART ? 30 : 6));
const CATCHUP = arg('catchup', ART ? 6 : 0);
const hasArchive = (i) => CATCHUP > 1 && i % CATCHUP === 0;
const IMAGES = arg('images', 0) > 0 || ART;
// --long-series 1: the first series has 3 seasons (44/20/10 episodes) whose artwork field varies per episode like real
// panels (info.movie_image, cover_big, TMDB-relative still_path, stream_icon, "null", arrays, a 404, none).
const LONG_SERIES = arg('long-series', 0) > 0;
// --dead-logos N: like real playlists, some channel logos live on dead hosts. Of every N logos one points at a
// host that accepts the connection and never answers (127.0.0.1, a different host than the rest) and one is a
// 404. --img-delay (ms) slows every good image (a slow logo CDN).
const DEAD_LOGOS = arg('dead-logos', 0);
const IMG_DELAY = arg('img-delay', 0);
const MISSING_LOGOS = arg('missing-logos', DEAD_LOGOS); // one in N logos is a 404 (default: same N)
const NO_GUIDE = arg('no-guide', 0);
const BARE = arg('bare', 0);
const bareMovie = (i) => BARE > 1 && i % BARE === BARE - 1;
const bareSeries = (i) => BARE > 1 && i % Math.max(2, Math.round(BARE / 2)) === Math.max(2, Math.round(BARE / 2)) - 1;
const noGuide = (i) => NO_GUIDE > 1 && i % NO_GUIDE === 2;
const IMG = (kind, id) => {
  if (!IMAGES) return '';
  if (kind === 'logo' && DEAD_LOGOS > 0 && id % DEAD_LOGOS === 0) return `http://127.0.0.1:${PORT}/hang/logo/${id}.png`;
  if (kind === 'logo' && MISSING_LOGOS > 1 && id % MISSING_LOGOS === 1) return `http://localhost:${PORT}/img/missing/${id}.png`;
  if (ART) return `http://localhost:${PORT}/art/${kind}/${id}.svg`;
  return `http://localhost:${PORT}/img/${kind}/${id}.png`;
};
/** Backdrop (16:9) of a movie / series, only with --art. */
const BACKDROP = (id) => (ART ? `http://localhost:${PORT}/art/backdrop/${id}.svg` : undefined);
const USER = 'mock', PASS = 'mock';
const stats = {};

const STREAMS = [
  'https://demo.unified-streaming.com/k8s/live/stable/live.isml/.m3u8',
  'https://demo.unified-streaming.com/k8s/live/stable/scte35.isml/.m3u8',
  'https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_fmp4/master.m3u8',
  'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8',
];
const COUNTRIES = [['PT', 'Portugal'], ['GB', 'UK'], ['FR', 'FR'], ['ES', 'ES'], ['BR', 'BR'], ['DE', 'DE']];
const CATEGORIES = ['Generalistas', 'Desporto', 'News', 'Kids', 'Movies', 'Documentaries', 'Music'];
const WORDS = ['Aurora', 'Meridian', 'Atlas', 'Solstice', 'Vertex', 'Harbor', 'Summit', 'Nova', 'Orbit', 'Lumen', 'Cobalt', 'Ember'];

const cats = [];
for (const [, label] of COUNTRIES) for (const c of CATEGORIES) cats.push({ category_id: String(cats.length + 1), category_name: `${label} | ${c}`, parent_id: 0 });

const channels = Array.from({ length: COUNT }, (_, i) => {
  const cat = cats[i % cats.length];
  const [code] = COUNTRIES[Math.floor((i % cats.length) / CATEGORIES.length)];
  const kind = CATEGORIES[(i % cats.length) % CATEGORIES.length];
  const name = `${code}: Mock ${WORDS[i % WORDS.length]} ${kind} ${Math.floor(i / WORDS.length) + 1}${i % 5 === 0 ? ' HD' : ''}`;
  return {
    num: i + 1, name, stream_type: 'live', stream_id: 1000 + i, stream_icon: IMG('logo', 1000 + i),
    epg_channel_id: i % 4 === 3 || noGuide(i) ? '' : `mock${i}.${code.toLowerCase()}`, // some without ids: matched by name
    category_id: cat.category_id, tv_archive: hasArchive(i) ? 1 : 0, ...(hasArchive(i) ? { tv_archive_duration: 3 } : {}), url: STREAMS[i % STREAMS.length],
  };
});
// One deliberately broken channel to exercise reconnect + "Unavailable".
channels.push({ num: COUNT + 1, name: 'PT: Mock Offline', stream_type: 'live', stream_id: 9999, stream_icon: '', epg_channel_id: '', category_id: '1', tv_archive: 0, url: 'https://offline.nexus-mock.invalid/live.m3u8' });

// --sports (default with --art): fictional sports channels with their own guide (sportsGuide below). Added after every
// other channel so the ids and numbers of the classic line-up never change.
const SPORTS = arg('sports', ART ? 1 : 0) > 0;
const SPORT_CHANNELS = SPORTS ? [
  ['PT: Mock Desporto 1 HD', '2', 3], ['PT: Mock Desporto 2', '2', 0], ['PT: Mock Arena Sport', '2', 0], ['UK: Mock Sports Plus', '9', 0],
  ['PT: Mock Motor', '2', 0], ['PT: Mock Combate', '2', 0], ['PT: Mock Basket TV', '2', 0], ['PT: Mock Generalista Plus', '1', 0],
].map(([name, category_id, archive], k) => ({
  num: COUNT + 2 + k, name, stream_type: 'live', stream_id: 2000 + k, stream_icon: IMAGES ? `http://localhost:${PORT}/art/logo/${2000 + k}.svg` : '',
  epg_channel_id: `mocksport${k}.${name.slice(0, 2).toLowerCase()}`, category_id, tv_archive: archive ? 1 : 0, ...(archive ? { tv_archive_duration: archive } : {}),
  url: STREAMS[k % STREAMS.length], sports: true,
})) : [];
channels.push(...SPORT_CHANNELS);

/** A fictional one-paragraph plot (mock catalogue with --art), clearly generic. */
function fictionalPlot(i, kind) {
  const who = ['A retired cartographer', 'Two estranged sisters', 'A night-shift radio host', 'A young lighthouse keeper', 'An exiled chef', 'A small-town detective', 'A crew of salvage divers', 'A forgotten jazz pianist'][i % 8];
  const what = ['follows a map that should not exist', 'returns home for one last summer', 'uncovers a secret buried under the harbour', 'races a storm across the mountains', 'must decide who to trust before dawn', 'chases a signal from the edge of the city'][i % 6];
  const end = kind === 'series' ? 'Each season a new mystery unfolds.' : 'A fictional story generated by the PIPO mock provider.';
  return `${who} ${what}. ${end}`;
}

// ---------- --art: cinematic generated SVG artwork (fictional, seeded by id) ----------
function rng(seed) { let a = seed >>> 0; return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const PALETTES = [
  { sky: ['#0B1A2E', '#F08A4B'], sun: '#FFD9A0', land: ['#2A1E2F', '#170F1C', '#0A070C'] }, // dusk
  { sky: ['#05080F', '#1E3A5F'], sun: '#E8F1FF', land: ['#16263B', '#0D1726', '#05090F'] }, // moonlit
  { sky: ['#2B1407', '#E2A44E'], sun: '#FFF0C2', land: ['#6B3A1A', '#3F210F', '#1C0E06'] }, // desert gold
  { sky: ['#071A17', '#3E8C7A'], sun: '#D8FFF2', land: ['#12352E', '#0A221D', '#04100D'] }, // forest teal
  { sky: ['#14051E', '#C2408A'], sun: '#FFD1E8', land: ['#2E0F3D', '#1B0826', '#0B0310'] }, // neon magenta
  { sky: ['#1C0505', '#C7372F'], sun: '#FFC9A8', land: ['#3A0D0D', '#220707', '#0E0303'] }, // crimson
  { sky: ['#0A1418', '#7FA7B5'], sun: '#F4FBFF', land: ['#2B3D45', '#18252B', '#0A1114'] }, // winter
  { sky: ['#120E05', '#9C7B2E'], sun: '#FFE7A6', land: ['#3A2E12', '#231B0A', '#0F0B04'] }, // antique
];
const svgEsc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function scene(id, W, H, { figure = true } = {}) {
  const r = rng(id * 2654435761);
  const p = PALETTES[id % PALETTES.length];
  const kind = Math.floor(r() * 4); // 0 mountains, 1 skyline, 2 sea, 3 dunes
  const horizon = H * (0.52 + r() * 0.12);
  const sx = W * (0.25 + r() * 0.5), sy = horizon - H * (0.1 + r() * 0.16), sr = Math.min(W, H) * (0.07 + r() * 0.06);
  let g = `<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${p.sky[0]}"/><stop offset="1" stop-color="${p.sky[1]}"/></linearGradient>`
    + `<radialGradient id="glow" cx="${sx / W}" cy="${sy / H}" r="0.5"><stop offset="0" stop-color="${p.sun}" stop-opacity=".55"/><stop offset=".35" stop-color="${p.sun}" stop-opacity=".12"/><stop offset="1" stop-color="${p.sun}" stop-opacity="0"/></radialGradient>`
    + `<radialGradient id="vig" cx=".5" cy=".45" r=".75"><stop offset=".55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".65"/></radialGradient></defs>`;
  g += `<rect width="${W}" height="${H}" fill="url(#sky)"/><rect width="${W}" height="${H}" fill="url(#glow)"/>`;
  for (let k = 0; k < 18; k++) g += `<circle cx="${(r() * W).toFixed(0)}" cy="${(r() * horizon * 0.7).toFixed(0)}" r="${(0.6 + r() * 1.2).toFixed(1)}" fill="#fff" opacity="${(0.15 + r() * 0.4).toFixed(2)}"/>`;
  g += `<circle cx="${sx.toFixed(0)}" cy="${sy.toFixed(0)}" r="${sr.toFixed(0)}" fill="${p.sun}" opacity=".92"/>`;
  const layer = (base, amp, steps, color) => {
    let d = `M0 ${H} L0 ${base.toFixed(0)}`;
    for (let x = 0; x <= steps; x++) d += ` L${((x / steps) * W).toFixed(0)} ${(base - r() * amp).toFixed(0)}`;
    return `<path d="${d} L${W} ${H}Z" fill="${color}"/>`;
  };
  if (kind === 0) { g += layer(horizon, H * 0.22, 9, p.land[0]) + layer(horizon + H * 0.08, H * 0.16, 12, p.land[1]) + layer(horizon + H * 0.18, H * 0.1, 16, p.land[2]); }
  else if (kind === 1) {
    g += layer(horizon + H * 0.02, H * 0.08, 20, p.land[0]);
    let x = 0; let city = '';
    while (x < W) { const w = W * (0.03 + r() * 0.06), h = H * (0.08 + r() * 0.3), top = horizon + H * 0.12 - h; city += `<rect x="${x.toFixed(0)}" y="${top.toFixed(0)}" width="${w.toFixed(0)}" height="${(H - top).toFixed(0)}" fill="${p.land[1]}"/>`;
      for (let k = 0; k < 3; k++) if (r() > 0.4) city += `<rect x="${(x + r() * w * 0.8).toFixed(0)}" y="${(horizon + H * 0.12 - h + r() * h * 0.8).toFixed(0)}" width="${(W * 0.004).toFixed(1)}" height="${(H * 0.008).toFixed(1)}" fill="${p.sun}" opacity=".8"/>`;
      x += w + W * 0.004; }
    g += city + layer(horizon + H * 0.2, H * 0.03, 8, p.land[2]);
  } else if (kind === 2) {
    g += `<rect y="${horizon.toFixed(0)}" width="${W}" height="${(H - horizon).toFixed(0)}" fill="${p.land[1]}"/>`;
    for (let k = 0; k < 9; k++) { const y = horizon + (k + 1) * (H - horizon) / 11; const w = sr * (2.2 - k * 0.18); g += `<rect x="${(sx - w / 2).toFixed(0)}" y="${y.toFixed(0)}" width="${w.toFixed(0)}" height="${(H * 0.006).toFixed(1)}" fill="${p.sun}" opacity="${(0.55 - k * 0.05).toFixed(2)}"/>`; }
    g += layer(horizon - H * 0.01, H * 0.05, 6, p.land[0]).replace(/fill="/, 'opacity=".9" fill="');
  } else {
    for (let k = 0; k < 3; k++) { const base = horizon + k * H * 0.1; const a = r() * W; g += `<path d="M0 ${H} L0 ${(base + H * 0.05).toFixed(0)} Q${a.toFixed(0)} ${(base - H * 0.12).toFixed(0)} ${W} ${(base + H * 0.03).toFixed(0)} L${W} ${H}Z" fill="${p.land[k]}"/>`; }
  }
  if (figure && r() > 0.35) {
    const fx = W * (0.3 + r() * 0.4), fh = H * (0.16 + r() * 0.08), fy = H * 0.9;
    g += `<g fill="#050505" opacity=".92"><circle cx="${fx.toFixed(0)}" cy="${(fy - fh * 0.88).toFixed(0)}" r="${(fh * 0.09).toFixed(0)}"/>`
      + `<path d="M${(fx - fh * 0.14).toFixed(0)} ${(fy - fh * 0.76).toFixed(0)} L${(fx + fh * 0.14).toFixed(0)} ${(fy - fh * 0.76).toFixed(0)} L${(fx + fh * 0.17).toFixed(0)} ${(fy - fh * 0.35).toFixed(0)} L${(fx + fh * 0.09).toFixed(0)} ${fy.toFixed(0)} L${(fx - fh * 0.09).toFixed(0)} ${fy.toFixed(0)} L${(fx - fh * 0.17).toFixed(0)} ${(fy - fh * 0.35).toFixed(0)}Z"/></g>`;
  }
  return g + `<rect width="${W}" height="${H}" fill="url(#vig)"/>`;
}
const ROMAN = ['', '', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
/** Poster billing: the title word big, "Part II"… small (the card under the poster shows the full name). */
const titleOf = (id) => {
  const m = movies.find((x) => x.stream_id === id) ?? seriesList.find((x) => x.series_id === id);
  const words = (m?.name ?? 'PIPO').replace(/^Mock (Series )?/, '').split(' ');
  const n = Number(words.at(-1));
  return { big: words[0] ?? 'PIPO', sub: [m?.genre && !m.series_id ? m.genre : m?.series_id ? 'The series' : '', n > 1 ? `Part ${ROMAN[n] ?? n}` : ''].filter(Boolean).join(' · ') };
};
function artSvg(kind, id) {
  if (kind === 'poster') {
    const W = 400, H = 600, { big, sub } = titleOf(id);
    const fit = big.length > 8 ? ' textLength="330" lengthAdjust="spacingAndGlyphs"' : '';
    const text = `<text x="200" y="492" text-anchor="middle" font-family="DejaVu Serif, Georgia, serif" font-size="54" font-weight="700" letter-spacing="6" fill="#F4F0E7"${fit}>${svgEsc(big.toUpperCase())}</text>`
      + (sub ? `<text x="200" y="528" text-anchor="middle" font-family="DejaVu Sans, Arial, sans-serif" font-size="15" letter-spacing="5" fill="#F4F0E7" opacity=".8">${svgEsc(sub.toUpperCase())}</text>` : '');
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">${scene(id, W, H)}`
      + `<rect y="380" width="${W}" height="220" fill="url(#fade)"/><defs><linearGradient id="fade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".85"/></linearGradient></defs>`
      + `${text}<text x="200" y="572" text-anchor="middle" font-family="DejaVu Sans, Arial, sans-serif" font-size="11" letter-spacing="3" fill="#D6B56E" opacity=".85">PIPO MOCK PICTURES · FICTIONAL</text></svg>`;
  }
  if (kind === 'backdrop' || kind === 'still') {
    const W = 1280, H = 720;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">${scene(id, W, H)}</svg>`;
  }
  // Channel logo: an emblem and a wordmark on a transparent square, like many real channel logos.
  const c = channels.find((x) => x.stream_id === id);
  const word = (c?.name.split(' ')[2] ?? 'PIPO').toUpperCase(), tag = (c?.name.split(' ')[3] ?? '').toUpperCase();
  const p = PALETTES[id % PALETTES.length];
  const shape = id % 3 === 0 ? `<circle cx="200" cy="150" r="78" fill="${p.sky[1]}"/>` : id % 3 === 1 ? `<rect x="128" y="78" width="144" height="144" rx="28" fill="${p.sky[1]}"/>` : `<path d="M200 66 284 150 200 234 116 150Z" fill="${p.sky[1]}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400" width="400" height="400">${shape}`
    + `<text x="200" y="176" text-anchor="middle" font-family="DejaVu Sans, Arial, sans-serif" font-size="72" font-weight="700" fill="#fff">${svgEsc(word[0] ?? 'P')}</text>`
    + `<text x="200" y="306" text-anchor="middle" font-family="DejaVu Sans, Arial, sans-serif" font-size="${word.length > 7 ? 46 : 56}" font-weight="700" letter-spacing="2" fill="#F4F0E7">${svgEsc(word)}</text>`
    + (tag ? `<text x="200" y="352" text-anchor="middle" font-family="DejaVu Sans, Arial, sans-serif" font-size="28" letter-spacing="8" fill="${p.sun}">${svgEsc(tag)}</text>` : '') + '</svg>';
}

// Fictional VOD catalogue (generated names, no artwork, streams point at the same public test streams).
const VOD_GENRES = ['Drama', 'Thriller', 'Comedy', 'Documentary', 'Animation', 'Crime', 'Sci-Fi', 'Romance'];
const vodCats = VOD_GENRES.map((g, i) => ({ category_id: String(100 + i), category_name: g, parent_id: 0 }));
const movies = Array.from({ length: MOVIES }, (_, i) => ({
  num: i + 1, name: `Mock ${WORDS[i % WORDS.length]} ${VOD_GENRES[i % VOD_GENRES.length]} ${Math.floor(i / WORDS.length) + 1}`,
  stream_type: 'movie', stream_id: 50000 + i, stream_icon: bareMovie(i) ? '' : IMG('poster', 50000 + i), rating: String((i * 7) % 10), added: String(1700000000 + i),
  category_id: vodCats[i % vodCats.length].category_id, container_extension: 'mp4', year: String(1990 + (i % 35)), genre: VOD_GENRES[i % VOD_GENRES.length],
  plot: ART ? fictionalPlot(i, 'movie') : 'Fictional title generated by the NEXUS mock provider.',
}));
/** --art: a fictional cast per series, from a small pool so the same (invented) people appear in several titles. */
const CAST_POOL = ['Mock Actor Ana Ribeiro', 'Mock Actor Tomás Vidal', 'Mock Actor Inês Calado', 'Mock Actor Rui Mendes', 'Mock Actor Clara Sousa',
  'Mock Actor Duarte Lobo', 'Mock Actor Marta Pires', 'Mock Actor Hugo Faria', 'Mock Actor Lia Moreno', 'Mock Actor Pedro Abreu'];
const seriesCast = (i) => [0, 3, 7].map((k) => CAST_POOL[(i + k) % CAST_POOL.length]).join(', ');
const seriesList = Array.from({ length: SERIES }, (_, i) => ({
  num: i + 1, name: `Mock Series ${WORDS[i % WORDS.length]} ${Math.floor(i / WORDS.length) + 1}`, series_id: 80000 + i, cover: bareSeries(i) ? '' : IMG('poster', 80000 + i),
  category_id: vodCats[i % vodCats.length].category_id, genre: VOD_GENRES[i % VOD_GENRES.length], releaseDate: `${1995 + (i % 30)}-01-01`,
  rating: ART ? String([7.8, 8.4, 6.9, 9.1, 7.2, 5.8, 8.7, 0][i % 8]) : '7',
  plot: ART ? fictionalPlot(i, 'series') : 'Fictional series generated by the NEXUS mock provider.',
  // --art: like real panels, get_series lists carry the cast and director (fictional names; a few series have none).
  ...(ART && i % 4 !== 2 ? { cast: seriesCast(i), director: `Mock Director ${'ABCDEF'[(i + 2) % 6]}` } : {}),
}));
/** Blender open movies on YouTube (CC-licensed), as the mock's trailers. */
const TRAILERS = ['aqz-KE-bpKQ', 'https://www.youtube.com/watch?v=R6MlUcmOul8', 'https://youtu.be/eRsGyueVLvQ'];
const CERTS = [['certification', 'M/12'], ['mpaa_rating', 'PG-13'], ['age', '16+'], ['certification', 'M/6']];
/** --art movie details beyond the plot: each field left out for some titles, like real panels. */
function artDetails(i, m) {
  const vid = 50000 + i;
  const extra = i % 3 === 0 ? [] : Array.from({ length: 2 + (i % 3) }, (_, k) => `http://localhost:${PORT}/art/still/${vid * 10 + k + 1}.svg`);
  const out = {
    name: m.name, genre: m.genre, rating: m.rating, releasedate: `${m.year}-0${1 + (i % 9)}-1${i % 9}`,
    backdrop_path: [BACKDROP(vid), ...extra], tmdb_id: String(100000 + i),
    director: `Mock Director ${'ABCDEF'[i % 6]}`,
    video: { width: 1920, height: [1080, 2160, 720][i % 3], codec_name: ['h264', 'hevc', 'h264'][i % 3] },
  };
  if (i % 4 !== 3) out.youtube_trailer = TRAILERS[i % TRAILERS.length];
  if (i % 5 !== 4) { const [k, v] = CERTS[i % CERTS.length]; out[k] = v; }
  if (i % 6 === 2) out.o_name = `Les ${WORDS[i % WORDS.length]}`;
  return out;
}

/** --art: fictional episode titles and one-line plots (generic, generated). */
const EP_TITLES = ['Cold Open', 'The Harbour Light', 'Low Tide', 'Signal Lost', 'The Night Ferry', 'Paper Maps', 'Second Summer', 'Under the Pier',
  'The Long Drive', 'Static', 'Northbound', 'A Room Upstairs', 'The Salt Road', 'Blue Hour', 'Echo Valley', 'Last Orders'];
const EP_PLOTS = ['An old letter turns up and nobody admits to having written it.', 'A storm cuts the town off for one long night.',
  'The crew follows a lead that points back to the lighthouse.', 'Two old friends meet again and pick up an unfinished argument.',
  'A stranger arrives on the last ferry with a familiar face.', 'Secrets surface when the harbour is dredged.'];
/** Per-season episode counts of series `i` (--art: the 4th series has a 120-episode first season). */
const seasonLengths = (i) => (!ART ? Array.from({ length: 1 + (i % 6) }, () => 6 + (i % 18))
  : i === 3 ? [120, 12] : Array.from({ length: 1 + (i % 6) }, (_, k) => 6 + ((i + k * 5) % 18)));
function seriesInfo(id) {
  const i = Number(id) - 80000;
  const s = seriesList[i];
  if (!s) return { info: [], episodes: {} };
  if (LONG_SERIES && i === 0) return longSeriesInfo(s);
  if (bareSeries(i)) return { info: [], episodes: {} };
  const episodes = {};
  const lengths = seasonLengths(i);
  const step = lengths.some((n) => n >= 50) ? 200 : 50; // episode ids stay stable; a long season needs a wider range
  lengths.forEach((per, si) => {
    const k = si + 1;
    episodes[String(k)] = Array.from({ length: per }, (_, e) => ({
      id: String(9_000_000 + i * 1000 + k * step + e), episode_num: e + 1, season: k, container_extension: 'mp4',
      title: ART ? ((e + k) % 9 === 8 ? '' : EP_TITLES[(i * 3 + k * 5 + e) % EP_TITLES.length]) : `Mock Episode ${k}x${e + 1}`,
      info: { duration_secs: ART ? 1500 + ((i * 7 + e * 13) % 31) * 60 : 2400 + e * 60, plot: ART ? `${EP_PLOTS[(i + k + e) % EP_PLOTS.length]} Fictional episode.` : 'Fictional episode generated by the NEXUS mock provider.' },
    }));
  });
  // Stills on most series (not every third one), and not on every episode.
  if (ART && i % 3 !== 2) for (const list of Object.values(episodes)) for (const ep of list) if (ep.episode_num % 7 !== 0) ep.info.movie_image = `http://localhost:${PORT}/art/still/${ep.id}.svg`;
  const info = { name: s.name, plot: s.plot, genre: s.genre, cast: 'Mock Actor A, Mock Actor B; Mock Actor C, Mock Actor D, Mock Actor E, Mock Actor F, Mock Actor G', director: 'Mock Director', releaseDate: s.releaseDate, rating: s.rating };
  if (ART) {
    const sid = s.series_id;
    const extra = i % 3 === 0 ? [] : Array.from({ length: 2 + (i % 3) }, (_, k) => `http://localhost:${PORT}/art/still/${sid * 10 + k + 1}.svg`);
    Object.assign(info, { cover: IMG('poster', sid), backdrop_path: [BACKDROP(sid), ...extra], tmdb_id: String(200000 + i), episode_run_time: '42' });
    if (i % 4 !== 3) info.youtube_trailer = TRAILERS[i % TRAILERS.length];
    if (i % 5 !== 4) { const [k, v] = CERTS[(i + 1) % CERTS.length]; info[k] = v; }
    if (i % 6 === 2) info.o_name = `La ${WORDS[i % WORDS.length]}`;
    if (i % 4 === 2) delete info.cast;
  }
  return { info, episodes };
}

function longSeriesInfo(s) {
  const art = (n) => `http://localhost:${PORT}/img/poster/${n}.png`;
  const episodes = {};
  [44, 20, 10].forEach((per, si) => {
    const k = si + 1;
    episodes[String(k)] = Array.from({ length: per }, (_, e) => {
      const n = e + 1, ep = { id: String(7_000_000 + k * 100 + n), episode_num: n, season: k, title: `Mock Episode ${k}x${n}`, container_extension: 'mp4', info: { duration_secs: 2400 } };
      switch (n % 8) {
        case 0: ep.info.movie_image = art(n); break;
        case 1: ep.info.movie_image = ''; ep.info.cover_big = ` ${art(n)} `; break;
        case 2: ep.info.movie_image = 'null'; ep.info.cover = art(n); break;
        case 3: ep.info.thumbnail = [art(n)]; break;
        case 4: ep.stream_icon = art(n); break;
        case 5: ep.info.movie_image = `http://localhost:${PORT}/img/missing/${n}.png`; break; // 404 → series art
        case 6: ep.info.still_path = `/mock-${n}.jpg`; break; // TMDB-relative
        case 7: break; // no artwork at all → series art
      }
      return ep;
    });
  });
  return { info: { name: s.name, plot: s.plot, genre: s.genre, cover: art(80000), backdrop_path: [art(80001)], releaseDate: s.releaseDate, rating: '7' }, episodes };
}

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const xmlTime = (t) => new Date(t).toISOString().replace(/[-:T]/g, '').slice(0, 14) + ' +0000';
const TITLES = ['Morning Edition', 'The Long Table', 'Match Night', 'Field Notes', 'Night Shift', 'Open Studio', 'Coastlines', 'Late Review'];
/** --art: a fictional synopsis, category and (series-like shows) an episode label per title. Clearly generic. */
const LISTINGS = {
  'Morning Edition': ['The day starts here: headlines, weather and traffic from the studio, with reporters across the country. Fictional listing.', 'News'],
  'The Long Table': ['Six guests, one dinner and a question nobody wants to answer first. A talk show about food, family and memory. Fictional listing.', 'Talk', true],
  'Match Night': ['Live coverage of tonight\'s league fixture, with the build-up, every goal and the reaction from both dressing rooms. Fictional listing.', 'Sport'],
  'Field Notes': ['A biologist spends a season on a remote island, following the birds that return there every spring. Fictional listing.', 'Documentary', true],
  'Night Shift': ['Inside a city hospital after midnight, where a young doctor learns that every decision counts. Fictional drama.', 'Drama', true],
  'Open Studio': ['Musicians drop by for an unplugged session and a conversation about the songs that changed their lives. Fictional listing.', 'Music'],
  'Coastlines': ['A journey along the Atlantic coast, from fishing villages to surf towns, meeting the people who live by the sea. Fictional listing.', 'Travel', true],
  'Late Review': ['The week in film, books and television, argued over by three critics who rarely agree. Fictional listing.', 'Arts'],
  'News Flash': ['Ten minutes of headlines on the hour. Fictional listing.', 'News'],
  'Weather': ['The forecast for the next three days, region by region. Fictional listing.', 'News'],
  'Marathon Night': ['Four hours of back-to-back fictional feature films, introduced live from the studio. Fictional listing.', 'Movies'],
};

/**
 * One listing of channel `i` (its `k`-th): length, title and the hole left after it. Without --art the classic
 * 30–120 min rotation; with --art also short bulletins, 4-hour-plus marathons and holes on some channels.
 */
function slot(i, k) {
  const len = (30 + ((k * 37) % 4) * 30) * 60_000;
  const title = TITLES[k % TITLES.length];
  if (!ART) return { len, title, gap: 0 };
  if (i % 5 === 1 && k % 3 === 0) return k % 2 ? { len: 10 * 60_000, title: 'News Flash', gap: 0 } : { len: 15 * 60_000, title: 'Weather', gap: 0 };
  if (i % 7 === 2 && k % 9 === 4) return { len: 255 * 60_000, title: 'Marathon Night', gap: 0 };
  if (i % 8 === 6 && k % 5 === 2) return { len, title, gap: 45 * 60_000 };
  return { len, title, gap: 0 };
}

function guide() {
  const now = Date.now(), start = now - (now % 3600_000) - 6 * 3600_000;
  let out = '<?xml version="1.0" encoding="UTF-8"?>\n<tv generator-info-name="nexus-mock">\n';
  channels.forEach((c, i) => {
    if (c.sports) { out += `  <channel id="${c.epg_channel_id}"><display-name>${esc(c.name)}</display-name></channel>\n`; return; }
    if (noGuide(i)) return;
    const id = c.epg_channel_id || `byname${i}.mock`;
    out += `  <channel id="${id}"><display-name>${esc(c.name)}</display-name></channel>\n`;
  });
  const listing = (id, t, len, title, k) => {
    const [desc, category, series] = ART ? LISTINGS[title] : ['Fictional programme generated by the NEXUS mock provider.'];
    const extra = ART ? `<category>${category}</category>${series ? `<episode-num system="onscreen">S${1 + (k % 3)} E${1 + (k % 12)}</episode-num>` : ''}` : '';
    return `  <programme start="${xmlTime(t)}" stop="${xmlTime(t + len)}" channel="${id}"><title>[Mock] ${title}</title><desc>${esc(desc)}</desc>${extra}</programme>\n`;
  };
  channels.forEach((c, i) => {
    if (c.sports || noGuide(i)) return;
    const id = c.epg_channel_id || `byname${i}.mock`;
    // --guide-past beyond the usual 6 hours: listings before `start`, built backwards (what is on now never changes).
    for (let t = start, k = i + 5000; t > now - GUIDE_PAST * 3600_000; k++) {
      const { len, title, gap } = slot(i, k);
      out += listing(id, t - gap - len, len, title, k);
      t -= gap + len;
    }
    for (let t = start, k = i; t < now + GUIDE_HOURS * 3600_000; k++) {
      const { len, title, gap } = slot(i, k);
      out += listing(id, t, len, title, k);
      t += len + gap;
    }
  });
  if (SPORTS) out += sportsGuide(now);
  return out + '</tv>\n';
}

/**
 * --sports: the sports channels' guide. Events at fixed offsets from the current hour (so screenshots always find
 * something live, later today, tomorrow and finished), magazines in between. All names are fictional ("Mock").
 */
function sportsGuide(now) {
  const H = 3600_000, M = 60_000, h0 = now - (now % H);
  const img = (n) => `http://localhost:${PORT}/art/sport/${n}.svg`;
  // [channel index, start offset (min from the hour), length (min), title, category, extra]
  const E = [
    // Football — live now on three channels, three spellings (one event).
    [0, -45, 120, 'Liga Mock: Mock FC Aurora vs Mock United', 'Futebol', { live: true, icon: img(1), desc: 'Jornada 12 da Liga Mock: a Mock FC Aurora recebe a Mock United no Estádio Mock. Transmissão fictícia.' }],
    [1, -43, 118, 'Mock FC Aurora x Mock United', 'Desporto', { desc: 'Liga Mock, jornada 12. Transmissão fictícia.' }],
    [3, -45, 120, 'Liga Mock - Mock Aurora FC v Mock United', 'Sports', { desc: 'Live coverage of the Mock League. Fictional listing.' }],
    // Finished a moment ago, on the channel with a 3-day archive.
    [0, -200, 110, 'Liga Mock: Mock Cobalt vs Mock Ember', 'Futebol', { desc: 'Jornada 12 da Liga Mock. Transmissão fictícia.' }],
    [1, 90, 30, 'Resumo: Mock Cobalt vs Mock Ember', 'Desporto', { desc: 'Os melhores momentos do jogo. Programa fictício.' }],
    // Later today.
    [0, 180, 115, 'Liga Mock: Mock Atlético Meridian vs Mock Harbour City', 'Futebol', { icon: img(2), desc: 'Jornada 12 da Liga Mock. Transmissão fictícia.' }],
    [2, 182, 113, 'Liga Mock: Mock Atlético Meridian vs Mock Harbour City', 'Futebol', {}],
    [7, 300, 120, 'Taça Mock das Nações: Mock Portugal vs Mock Espanha', 'Desporto', { icon: img(3), desc: 'Jogo entre seleções fictícias da Taça Mock das Nações. Transmissão fictícia.' }],
    [1, 300, 120, 'Taça Mock das Nações: Mock Portugal vs Mock Espanha', 'Futebol', {}],
    [2, 480, 110, 'Liga Mock: Mock FC Aurora vs Mock United (R)', 'Futebol', { rerun: true, desc: 'Repetição do jogo da jornada 12. Programa fictício.' }],
    [0, 120, 50, 'Antevisão: Mock Atlético Meridian vs Mock Harbour City', 'Desporto', { desc: 'Programa de antevisão. Fictício.' }],
    // Tomorrow and the next days.
    [0, 24 * 60 + 90, 115, 'Liga Mock: Mock Riverside vs Mock FC Aurora', 'Futebol', {}],
    [3, 24 * 60 + 90, 115, 'Liga Mock: Mock Riverside vs Mock FC Aurora', 'Sports', {}],
    [2, 48 * 60 + 120, 120, 'Taça Mock: Mock Vertex SC vs Mock Lumen FC - Meia-final', 'Futebol', { desc: 'Meia-final da Taça Mock. Transmissão fictícia.' }],
    [0, 72 * 60 - 60, 115, 'Liga Mock: Mock United vs Mock Cobalt', 'Futebol', {}],
    // Basketball — live now on two channels; later; tomorrow.
    [6, -30, 120, 'Liga Mock de Basquetebol: Mock City Hoopers vs Mock Bay Dunkers', 'Basquetebol', { live: true, icon: img(4), desc: 'Jogo da Liga Mock de Basquetebol. Transmissão fictícia.' }],
    [2, -30, 120, 'Liga Mock de Basquetebol: Mock City Hoopers vs Mock Bay Dunkers', 'Basquetebol', {}],
    [6, 540, 120, 'Liga Mock de Basquetebol: Mock Harbor Giants @ Mock Summit Kings', 'Basquetebol', {}],
    [6, 24 * 60 + 300, 120, 'Liga Mock de Basquetebol: Mock Bay Dunkers vs Mock Summit Kings', 'Basquetebol', {}],
    // Formula 1 weekend (fictional Grand Prix).
    [4, -240, 60, 'Fórmula 1: Grande Prémio Mock — Treinos Livres 3', 'Motorsport', { desc: 'Última sessão de treinos do Grande Prémio Mock. Transmissão fictícia.' }],
    [4, 120, 60, 'Fórmula 1: Grande Prémio Mock — Qualificação', 'Motorsport', { icon: img(5), desc: 'Qualificação do Grande Prémio Mock. Transmissão fictícia.' }],
    [4, 24 * 60 + 60, 120, 'Fórmula 1: Grande Prémio Mock — Corrida', 'Motorsport', { desc: 'A corrida do Grande Prémio Mock. Transmissão fictícia.' }],
    [1, 24 * 60 + 60, 120, 'Fórmula 1: Grande Prémio Mock — Corrida', 'Desporto', {}],
    // UFC (fictional card).
    [5, 240, 120, 'UFC Mock 999: Prelims', 'MMA', { desc: 'Combates preliminares do UFC Mock 999. Transmissão fictícia.' }],
    [5, 360, 150, 'UFC Mock 999: Mock Fighter Silva vs Mock Fighter Novak', 'MMA', { icon: img(6), desc: 'Combate principal do UFC Mock 999. Transmissão fictícia.' }],
    [5, 24 * 60 + 420, 150, 'UFC Fight Night Mock: Mock Fighter Costa vs Mock Fighter Reyes', 'MMA', {}],
    // Tennis.
    [3, 150, 120, 'Ténis: M. Mockova vs J. Mockson', 'Ténis', { desc: 'Fictional tennis match. Fictional listing.' }],
    // Volleyball (named by the competition), futsal and handball (named by the sport), and a match whose listing names
    // no sport at all (the hub keeps it under "other" rather than guessing football).
    [7, 60, 120, 'Superliga Mock de Voleibol: Mock Minas vs Mock Praia', 'Desporto', { desc: 'Jogo da Superliga Mock de Voleibol. Transmissão fictícia.' }],
    [6, 120, 90, 'Futsal: Liga Mock - Mock Leões vs Mock Águias', 'Desporto', { desc: 'Jogo da Liga Mock de futsal. Transmissão fictícia.' }],
    [5, 60, 100, 'Andebol: Taça Mock - Mock Norte vs Mock Sul', 'Desporto', { desc: 'Jogo da Taça Mock de andebol. Transmissão fictícia.' }],
    [1, 150, 100, 'Mock Serra x Mock Litoral', 'Desporto', { desc: 'Transmissão fictícia.' }],
    // On now without a live mark (the hub says "on air", never the red live badge).
    [5, -30, 90, 'MMA Mock: Mock Fighter Lima vs Mock Fighter Duarte', 'MMA', { desc: 'Combate de MMA fictício.' }],
    // The sports with their own section: US leagues (one game live each), other motorsport and combat, rugby, golf,
    // cycling.
    [3, -20, 180, 'NFL Mock: Mock Harbor Hawks @ Mock Desert Rams', 'Futebol Americano', { live: true, desc: 'Jogo fictício da NFL Mock. Transmissão fictícia.' }],
    [3, 330, 180, 'NFL Mock: Mock Lake Bears vs Mock Bay Pirates', 'Futebol Americano', { desc: 'Jogo fictício da NFL Mock.' }],
    [7, -40, 150, 'NHL Mock: Mock North Wolves vs Mock Bay Sharks', 'Hóquei no gelo', { live: true, desc: 'Jogo fictício da NHL Mock. Transmissão fictícia.' }],
    [7, 420, 150, 'NHL Mock: Mock River Kings vs Mock Lake Stars', 'Hóquei no gelo', { desc: 'Jogo fictício da NHL Mock.' }],
    [2, -60, 180, 'MLB Mock: Mock City Clippers vs Mock Valley Miners', 'Beisebol', { live: true, desc: 'Jogo fictício da MLB Mock. Transmissão fictícia.' }],
    [2, 200, 180, 'MLB Mock: Mock Harbor Pilots vs Mock Desert Suns', 'Beisebol', { desc: 'Jogo fictício da MLB Mock.' }],
    [4, 360, 120, 'MotoGP: Grande Prémio Mock — Corrida', 'Motorsport', { desc: 'Corrida fictícia de MotoGP.' }],
    [5, 480, 120, 'Boxe: Mock Boxer Ramos vs Mock Boxer Kane', 'Boxe', { desc: 'Combate de boxe fictício.' }],
    [7, 600, 100, 'Râguebi: Taça Mock - Mock Leões XV vs Mock Lobos XV', 'Desporto', { desc: 'Jogo fictício de râguebi.' }],
    [6, 720, 240, 'Golfe: Mock Open — 3.ª volta', 'Golfe', { desc: 'Torneio de golfe fictício.' }],
    [4, 24 * 60 + 600, 240, 'Ciclismo: Volta Mock — Etapa 5', 'Ciclismo', { desc: 'Etapa fictícia de ciclismo.' }],
  ];
  const FILLERS = [
    ['Mock Futebol Total', 'Desporto', 'Magazine de futebol com os golos da semana. Programa fictício.'],
    ['Mock Desporto Notícias', 'Sports talk', 'As notícias do dia no desporto. Programa fictício.'],
    ['Mock Arena Magazine', 'Desporto', 'Reportagens e entrevistas. Programa fictício.'],
    ['Mock Sports Tonight', 'Sports', 'The day in sport. Fictional listing.'],
    ['Mock Paddock', 'Motorsport', 'Magazine dos desportos motorizados. Programa fictício.'],
    ['Mock UFC Embedded', 'MMA', 'Nos bastidores do UFC Mock 999. Programa fictício.'],
    ['Mock Basket Magazine', 'Basquetebol', 'O melhor da semana no basquetebol. Programa fictício.'],
    ['Mock Manhã Geral', 'Entretenimento', 'Programa da manhã com convidados. Programa fictício.'],
  ];
  const from = now - GUIDE_PAST * H, to = now + GUIDE_HOURS * H;
  let out = '';
  SPORT_CHANNELS.forEach((c, k) => {
    const id = c.epg_channel_id;
    const list = E.filter((e) => e[0] === k).map(([, off, len, title, category, extra]) => ({ start: h0 + off * M, stop: h0 + (off + len) * M, title, category, extra }))
      .sort((a, b) => a.start - b.start);
    const [fTitle, fCat, fDesc] = FILLERS[k];
    let t = from - (from % H);
    const emit = (p) => {
      const x = p.extra ?? {};
      out += `  <programme start="${xmlTime(p.start)}" stop="${xmlTime(p.stop)}" channel="${id}"><title>[Mock] ${esc(p.title)}</title><desc>${esc(x.desc ?? p.desc ?? 'Fictional listing.')}</desc><category>${esc(p.category)}</category>${x.icon ? `<icon src="${x.icon}"/>` : ''}${x.live ? '<live/>' : ''}${x.rerun ? '<previously-shown/>' : ''}</programme>\n`;
    };
    for (const e of list) {
      while (t < e.start) { const stop = Math.min(e.start, t + H); emit({ start: t, stop, title: fTitle, category: fCat, desc: fDesc }); t = stop; }
      emit(e); t = Math.max(t, e.stop);
    }
    while (t < to) { emit({ start: t, stop: t + H, title: fTitle, category: fCat, desc: fDesc }); t += H; }
  });
  return out;
}

/** --sports: a fictional programme image (16:9): a floodlit pitch / court / track at night, no text, no brands. */
function sportArt(n) {
  const W = 1280, H = 720;
  const p = PALETTES[n % PALETTES.length];
  const kind = n === 6 ? 3 : n % 3; // 0 pitch, 1 court, 2 track, 3 ring (the fight card)
  const ground = kind === 0 ? '#1f4a2c' : kind === 1 ? '#5a3a1e' : kind === 3 ? '#1d2233' : '#2a2a30';
  let g = `<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#05070c"/><stop offset="1" stop-color="${p.sky[0]}"/></linearGradient>`
    + `<radialGradient id="glow" cx=".5" cy=".1" r=".7"><stop offset="0" stop-color="#fff6dc" stop-opacity=".5"/><stop offset="1" stop-color="#fff6dc" stop-opacity="0"/></radialGradient></defs>`
    + `<rect width="${W}" height="${H}" fill="url(#sky)"/><rect width="${W}" height="${H}" fill="url(#glow)"/>`
    + `<path d="M0 ${H} L${W * 0.18} ${H * 0.46} L${W * 0.82} ${H * 0.46} L${W} ${H}Z" fill="${ground}"/>`;
  const line = (d) => `<path d="${d}" fill="none" stroke="#e9f2ea" stroke-opacity=".55" stroke-width="3"/>`;
  if (kind === 0) g += line(`M${W * 0.5} ${H * 0.46} L${W * 0.5} ${H}`) + `<ellipse cx="${W / 2}" cy="${H * 0.66}" rx="${W * 0.12}" ry="${H * 0.06}" fill="none" stroke="#e9f2ea" stroke-opacity=".5" stroke-width="3"/>`;
  else if (kind === 1) g += line(`M${W * 0.3} ${H} L${W * 0.42} ${H * 0.46} M${W * 0.7} ${H} L${W * 0.58} ${H * 0.46}`) + line(`M${W * 0.36} ${H * 0.72} L${W * 0.64} ${H * 0.72}`);
  else if (kind === 3) for (const y of [0.58, 0.66, 0.74]) g += line(`M${W * 0.3} ${H * y} L${W * 0.7} ${H * y}`) + line(`M${W * 0.3} ${H * 0.52} L${W * 0.3} ${H * 0.8} M${W * 0.7} ${H * 0.52} L${W * 0.7} ${H * 0.8}`);
  else for (let k = 1; k < 6; k++) g += line(`M${W * (0.18 + k * 0.11)} ${H} L${W * (0.32 + k * 0.06)} ${H * 0.46}`);
  for (const x of [0.12, 0.88]) g += `<rect x="${W * x - 4}" y="${H * 0.08}" width="8" height="${H * 0.4}" fill="#0b0b0d"/><circle cx="${W * x}" cy="${H * 0.08}" r="26" fill="#fff8e6" opacity=".9"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">${g}<rect width="${W}" height="${H}" fill="#000" opacity=".12"/></svg>`;
}

function playlist(base) {
  let out = `#EXTM3U url-tvg="${base}/guide.xml.gz"\n`;
  for (const c of channels) {
    const group = cats.find((x) => x.category_id === c.category_id).category_name;
    out += `#EXTINF:-1 tvg-id="${c.epg_channel_id}" tvg-chno="${c.num}" group-title="${group}",${c.name}\n${base}/live/${USER}/${PASS}/${c.stream_id}.m3u8\n`;
  }
  return out;
}

// Generated PNG artwork (CRC + zlib, no dependencies): a gradient tinted by the id, cached per tint.
const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); };
const pngCache = new Map();
function png(w, h, tint) {
  const key = `${w}x${h}:${tint}`;
  if (pngCache.has(key)) return pngCache.get(key);
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const o = y * (w * 3 + 1) + 1 + x * 3;
      raw[o] = (40 + tint * 13 + (x * 90) / w) & 255; raw[o + 1] = (30 + (y * 120) / h) & 255; raw[o + 2] = (60 + tint * 7 + ((x ^ y) & 31)) & 255;
    }
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const out = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflate(raw)), chunk('IEND', Buffer.alloc(0))]);
  pngCache.set(key, out);
  return out;
}

const server = createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const base = `http://${req.headers.host}`;
  const send = (status, body, type = 'application/json') => {
    res.writeHead(status, { 'content-type': type, 'access-control-allow-origin': '*', 'cache-control': 'no-store' });
    res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
  };
  if (req.method === 'OPTIONS') return send(204, '');
  const authed = url.searchParams.get('username') === USER && url.searchParams.get('password') === PASS;
  const statKey = url.pathname === '/player_api.php' ? (url.searchParams.get('action') ?? 'login') : url.pathname.replace(/\/\d+\.\w+$/, '');
  stats[statKey] = (stats[statKey] ?? 0) + 1;
  if (url.pathname === '/__stats') { const body = { ...stats }; if (url.searchParams.has('reset')) for (const k of Object.keys(stats)) delete stats[k]; return send(200, body); }
  if (url.pathname.startsWith('/hang/')) return; // never answers (dead logo host)
  const img = url.pathname.match(/^\/img\/(poster|logo)\/(\d+)\.png$/);
  if (img && IMG_DELAY > 0 && !req.__delayed) { req.__delayed = true; return void setTimeout(() => server.emit('request', req, res), IMG_DELAY); }
  // Test fixture only (screenshot scripts): a fictional crest, labelled MOCK. The app never asks the mock for crests.
  const crest = url.pathname.match(/^\/art\/crest\/(\d+)\.svg$/);
  if (crest) {
    const p = PALETTES[Number(crest[1]) % PALETTES.length];
    res.writeHead(200, { 'content-type': 'image/svg+xml', 'access-control-allow-origin': '*', 'cache-control': 'max-age=3600' });
    return res.end(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="200" height="200"><path d="M100 10 176 38 168 120Q160 164 100 192 40 164 32 120L24 38Z" fill="${p.sky[1]}" stroke="#0b0b0b" stroke-width="6"/>`
      + `<path d="M100 30 156 52 150 118Q144 150 100 172 56 150 50 118L44 52Z" fill="none" stroke="#fff" stroke-opacity=".7" stroke-width="4"/>`
      + `<text x="100" y="112" text-anchor="middle" font-family="DejaVu Sans, Arial, sans-serif" font-size="32" font-weight="700" fill="#fff">MOCK</text></svg>`);
  }
  const sport = url.pathname.match(/^\/art\/sport\/(\d+)\.svg$/);
  if (sport) {
    res.writeHead(200, { 'content-type': 'image/svg+xml', 'access-control-allow-origin': '*', 'cache-control': 'max-age=3600' });
    return res.end(sportArt(Number(sport[1])));
  }
  const art = url.pathname.match(/^\/art\/(poster|logo|backdrop|still)\/(\d+)\.svg$/);
  if (art) {
    res.writeHead(200, { 'content-type': 'image/svg+xml', 'access-control-allow-origin': '*', 'cache-control': 'max-age=3600' });
    return res.end(artSvg(art[1], Number(art[2])));
  }
  if (img) {
    const body = img[1] === 'poster' ? png(600, 900, Number(img[2]) % 16) : png(400, 400, Number(img[2]) % 16);
    res.writeHead(200, { 'content-type': 'image/png', 'access-control-allow-origin': '*', 'cache-control': 'max-age=3600' });
    return res.end(body);
  }
  if (!process.env.QUIET) console.log(new Date().toISOString().slice(11, 19), req.method, url.pathname, url.searchParams.get('action') ?? '');

  if (url.pathname === '/player_api.php') {
    if (!authed) return send(200, { user_info: { auth: 0 } });
    const action = url.searchParams.get('action');
    if (!action) {
      return send(200, {
        user_info: { username: USER, auth: 1, message: 'SIMULATED ACCOUNT: NEXUS mock provider for development. Not a real provider or subscription.', status: 'Active', exp_date: String(Math.floor(Date.now() / 1000) + 30 * 86400), is_trial: '1', active_cons: '0', max_connections: '1', allowed_output_formats: ['m3u8', 'ts'] },
        server_info: { url: req.headers.host, server_name: 'NEXUS mock provider (simulated)', server_protocol: 'http', timezone: 'UTC' },
      });
    }
    if (action === 'get_live_categories') return send(200, cats);
    if (action === 'get_live_streams') return send(200, channels.map(({ url: _u, ...c }) => c));
    if (action === 'get_vod_categories' || action === 'get_series_categories') return send(200, vodCats);
    if (action === 'get_vod_streams') return send(200, movies);
    if (action === 'get_series') return send(200, seriesList);
    if (action === 'get_series_info') return void setTimeout(() => send(200, seriesInfo(url.searchParams.get('series_id'))), INFO_DELAY);
    if (action === 'get_vod_info') {
      const vid = Number(url.searchParams.get('vod_id'));
      const m = movies.find((x) => x.stream_id === vid);
      if (m && bareMovie(vid - 50000)) return void setTimeout(() => send(200, { info: [], movie_data: { name: m.name } }), INFO_DELAY);
      const art = ART && m ? { movie_image: m.stream_icon, ...artDetails(vid - 50000, m), duration_secs: 5400 + (vid % 7) * 600 } : {};
      return void setTimeout(() => send(200, { info: { plot: m?.plot ?? 'Fictional title generated by the NEXUS mock provider.', director: 'Mock Director', cast: 'Mock Actor A, Mock Actor B, Mock Actor C, Mock Actor D, Mock Actor E, Mock Actor F', ...art } }), INFO_DELAY);
    }
    return send(200, []);
  }
  if (url.pathname === '/get.php') return authed ? send(200, playlist(base), 'audio/x-mpegurl') : send(401, 'unauthorised', 'text/plain');
  if (url.pathname === '/xmltv.php') return authed ? send(200, guide(), 'application/xml') : send(401, 'unauthorised', 'text/plain');
  if (url.pathname === '/guide.xml.gz') return send(200, gzipSync(guide()), 'application/gzip');

  // Stream URLs redirect to public test streams (or to an unreachable host for the offline channel).
  const vod = url.pathname.match(/^\/(movie|series)\/[^/]+\/[^/]+\/\d+\.\w+$/);
  if (vod) { res.writeHead(302, { location: STREAMS[2], 'access-control-allow-origin': '*' }); return res.end(); }
  const live = url.pathname.match(/^\/live\/([^/]+)\/([^/]+)\/(\d+)\.(m3u8|ts)$/);
  if (live) {
    if (live[1] !== USER || live[2] !== PASS) return send(403, 'forbidden', 'text/plain');
    const c = channels.find((x) => String(x.stream_id) === live[3]);
    if (!c) return send(404, 'not found', 'text/plain');
    res.writeHead(302, { location: c.url, 'access-control-allow-origin': '*' });
    return res.end();
  }
  send(404, { error: 'not found' });
});

server.listen(PORT, () => {
  console.log(`NEXUS MOCK provider (simulated, fictional data) on http://localhost:${PORT} — ${channels.length} fictional channels, ${movies.length} movies, ${seriesList.length} series`);
  console.log(`  Xtream: server http://localhost:${PORT}  user ${USER}  pass ${PASS}`);
  console.log(`  M3U:    http://localhost:${PORT}/get.php?username=${USER}&password=${PASS}&type=m3u_plus`);
});
