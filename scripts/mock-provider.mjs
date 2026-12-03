#!/usr/bin/env node
/**
 * Local mock IPTV provider for development and end-to-end tests. NOT a content source.
 *
 * Serves a fictional line-up (generated names) whose streams point at PUBLIC TEST STREAMS
 * published for player testing (Unified Streaming, Apple, Mux). Implements the subset of the
 * Xtream Codes API, M3U and XMLTV endpoints NEXUS uses, with CORS enabled.
 *
 *   node scripts/mock-provider.mjs [--port 8787] [--channels 120]
 *
 *   Xtream:  server http://localhost:8787   username demo   password demo
 *   M3U:     http://localhost:8787/get.php?username=demo&password=demo&type=m3u_plus
 *   XMLTV:   http://localhost:8787/xmltv.php?username=demo&password=demo  (gzip: /guide.xml.gz)
 */
import { createServer } from 'node:http';
import { gzipSync } from 'node:zlib';

const arg = (name, def) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? Number(process.argv[i + 1]) : def; };
const PORT = arg('port', 8787);
const COUNT = arg('channels', 120);
const USER = 'demo', PASS = 'demo';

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
  const name = `${code}: ${WORDS[i % WORDS.length]} ${kind} ${Math.floor(i / WORDS.length) + 1}${i % 5 === 0 ? ' HD' : ''}`;
  return {
    num: i + 1, name, stream_type: 'live', stream_id: 1000 + i, stream_icon: '',
    epg_channel_id: i % 4 === 3 ? '' : `mock${i}.${code.toLowerCase()}`, // some without ids: matched by name
    category_id: cat.category_id, tv_archive: 0, url: STREAMS[i % STREAMS.length],
  };
});
// One deliberately broken channel to exercise reconnect + "Unavailable".
channels.push({ num: COUNT + 1, name: 'PT: Mock Offline', stream_type: 'live', stream_id: 9999, stream_icon: '', epg_channel_id: '', category_id: '1', tv_archive: 0, url: 'https://offline.nexus-mock.invalid/live.m3u8' });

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
    for (let t = start, k = i; t < now + 48 * 3600_000; k++) {
      const len = (30 + ((k * 37) % 4) * 30) * 60_000;
      out += `  <programme start="${xmlTime(t)}" stop="${xmlTime(t + len)}" channel="${id}"><title>${TITLES[k % TITLES.length]}</title><desc>Fictional programme for testing.</desc></programme>\n`;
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

const server = createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const base = `http://${req.headers.host}`;
  const send = (status, body, type = 'application/json') => {
    res.writeHead(status, { 'content-type': type, 'access-control-allow-origin': '*', 'cache-control': 'no-store' });
    res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
  };
  if (req.method === 'OPTIONS') return send(204, '');
  const authed = url.searchParams.get('username') === USER && url.searchParams.get('password') === PASS;
  console.log(new Date().toISOString().slice(11, 19), req.method, url.pathname, url.searchParams.get('action') ?? '');

  if (url.pathname === '/player_api.php') {
    if (!authed) return send(200, { user_info: { auth: 0 } });
    const action = url.searchParams.get('action');
    if (!action) {
      return send(200, {
        user_info: { username: USER, auth: 1, status: 'Active', exp_date: String(Math.floor(Date.now() / 1000) + 30 * 86400), is_trial: '1', active_cons: '0', max_connections: '1', allowed_output_formats: ['m3u8', 'ts'] },
        server_info: { url: req.headers.host, server_protocol: 'http', timezone: 'UTC' },
      });
    }
    if (action === 'get_live_categories') return send(200, cats);
    if (action === 'get_live_streams') return send(200, channels.map(({ url: _u, ...c }) => c));
    return send(200, []);
  }
  if (url.pathname === '/get.php') return authed ? send(200, playlist(base), 'audio/x-mpegurl') : send(401, 'unauthorised', 'text/plain');
  if (url.pathname === '/xmltv.php') return authed ? send(200, guide(), 'application/xml') : send(401, 'unauthorised', 'text/plain');
  if (url.pathname === '/guide.xml.gz') return send(200, gzipSync(guide()), 'application/gzip');

  // Stream URLs redirect to public test streams (or to an unreachable host for the offline channel).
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
  console.log(`NEXUS mock provider on http://localhost:${PORT} — ${channels.length} fictional channels`);
  console.log(`  Xtream: server http://localhost:${PORT}  user ${USER}  pass ${PASS}`);
  console.log(`  M3U:    http://localhost:${PORT}/get.php?username=${USER}&password=${PASS}&type=m3u_plus`);
});
