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
const GUIDE_HOURS = arg('guide-hours', 48);
// --images 1: every channel / movie / series gets generated artwork (/img/<kind>/<id>.png), oversized like
// many real providers' posters (600×900, logos 400×400), to measure image loading and decoding.
const IMAGES = arg('images', 0) > 0;
// --long-series 1: the first series has 3 seasons (44/20/10 episodes) whose artwork field varies per episode like real
// panels (info.movie_image, cover_big, TMDB-relative still_path, stream_icon, "null", arrays, a 404, none).
const LONG_SERIES = arg('long-series', 0) > 0;
// --dead-logos N: like real playlists, some channel logos live on dead hosts. Of every N logos one points at a
// host that accepts the connection and never answers (127.0.0.1, a different host than the rest) and one is a
// 404. --img-delay (ms) slows every good image (a slow logo CDN).
const DEAD_LOGOS = arg('dead-logos', 0);
const IMG_DELAY = arg('img-delay', 0);
const MISSING_LOGOS = arg('missing-logos', DEAD_LOGOS); // one in N logos is a 404 (default: same N)
const IMG = (kind, id) => {
  if (!IMAGES) return '';
  if (kind === 'logo' && DEAD_LOGOS > 0 && id % DEAD_LOGOS === 0) return `http://127.0.0.1:${PORT}/hang/logo/${id}.png`;
  if (kind === 'logo' && MISSING_LOGOS > 1 && id % MISSING_LOGOS === 1) return `http://localhost:${PORT}/img/missing/${id}.png`;
  return `http://localhost:${PORT}/img/${kind}/${id}.png`;
};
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
    epg_channel_id: i % 4 === 3 ? '' : `mock${i}.${code.toLowerCase()}`, // some without ids: matched by name
    category_id: cat.category_id, tv_archive: 0, url: STREAMS[i % STREAMS.length],
  };
});
// One deliberately broken channel to exercise reconnect + "Unavailable".
channels.push({ num: COUNT + 1, name: 'PT: Mock Offline', stream_type: 'live', stream_id: 9999, stream_icon: '', epg_channel_id: '', category_id: '1', tv_archive: 0, url: 'https://offline.nexus-mock.invalid/live.m3u8' });

// Fictional VOD catalogue (generated names, no artwork, streams point at the same public test streams).
const VOD_GENRES = ['Drama', 'Thriller', 'Comedy', 'Documentary', 'Animation', 'Crime', 'Sci-Fi', 'Romance'];
const vodCats = VOD_GENRES.map((g, i) => ({ category_id: String(100 + i), category_name: g, parent_id: 0 }));
const movies = Array.from({ length: MOVIES }, (_, i) => ({
  num: i + 1, name: `Mock ${WORDS[i % WORDS.length]} ${VOD_GENRES[i % VOD_GENRES.length]} ${Math.floor(i / WORDS.length) + 1}`,
  stream_type: 'movie', stream_id: 50000 + i, stream_icon: IMG('poster', 50000 + i), rating: String((i * 7) % 10), added: String(1700000000 + i),
  category_id: vodCats[i % vodCats.length].category_id, container_extension: 'mp4', year: String(1990 + (i % 35)), genre: VOD_GENRES[i % VOD_GENRES.length],
  plot: 'Fictional title generated by the NEXUS mock provider.',
}));
const seriesList = Array.from({ length: SERIES }, (_, i) => ({
  num: i + 1, name: `Mock Series ${WORDS[i % WORDS.length]} ${Math.floor(i / WORDS.length) + 1}`, series_id: 80000 + i, cover: IMG('poster', 80000 + i),
  category_id: vodCats[i % vodCats.length].category_id, genre: VOD_GENRES[i % VOD_GENRES.length], releaseDate: `${1995 + (i % 30)}-01-01`, rating: '7',
  plot: 'Fictional series generated by the NEXUS mock provider.',
}));
function seriesInfo(id) {
  const i = Number(id) - 80000;
  const s = seriesList[i];
  if (!s) return { info: [], episodes: {} };
  if (LONG_SERIES && i === 0) return longSeriesInfo(s);
  const seasons = 1 + (i % 6), per = 6 + (i % 18);
  const episodes = {};
  for (let k = 1; k <= seasons; k++) {
    episodes[String(k)] = Array.from({ length: per }, (_, e) => ({
      id: String(9_000_000 + i * 1000 + k * 50 + e), episode_num: e + 1, season: k, title: `Mock Episode ${k}x${e + 1}`, container_extension: 'mp4',
      info: { duration_secs: 2400 + e * 60, plot: 'Fictional episode generated by the NEXUS mock provider.' },
    }));
  }
  return { info: { name: s.name, plot: s.plot, genre: s.genre, cast: 'Mock Actor A, Mock Actor B; Mock Actor C, Mock Actor D, Mock Actor E, Mock Actor F, Mock Actor G', director: 'Mock Director', releaseDate: s.releaseDate, rating: '7' }, episodes };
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

function guide() {
  const now = Date.now(), start = now - (now % 3600_000) - 6 * 3600_000;
  let out = '<?xml version="1.0" encoding="UTF-8"?>\n<tv generator-info-name="nexus-mock">\n';
  channels.forEach((c, i) => {
    const id = c.epg_channel_id || `byname${i}.mock`;
    out += `  <channel id="${id}"><display-name>${esc(c.name)}</display-name></channel>\n`;
  });
  channels.forEach((c, i) => {
    const id = c.epg_channel_id || `byname${i}.mock`;
    for (let t = start, k = i; t < now + GUIDE_HOURS * 3600_000; k++) {
      const len = (30 + ((k * 37) % 4) * 30) * 60_000;
      out += `  <programme start="${xmlTime(t)}" stop="${xmlTime(t + len)}" channel="${id}"><title>[Mock] ${TITLES[k % TITLES.length]}</title><desc>Fictional programme generated by the NEXUS mock provider.</desc></programme>\n`;
      t += len;
    }
  });
  return out + '</tv>\n';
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
    if (action === 'get_vod_info') return void setTimeout(() => send(200, { info: { plot: 'Fictional title generated by the NEXUS mock provider.', director: 'Mock Director', cast: 'Mock Actor A, Mock Actor B, Mock Actor C, Mock Actor D, Mock Actor E, Mock Actor F' } }), INFO_DELAY);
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
