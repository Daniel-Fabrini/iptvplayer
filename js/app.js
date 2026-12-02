import { parseM3U, xtreamToM3UUrl } from './m3u.js';

// ---------- storage (always guarded: may be unavailable in private mode) ----------
const store = {
  get(key, fallback) {
    try { const v = localStorage.getItem('iptv.' + key); return v == null ? fallback : JSON.parse(v); }
    catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem('iptv.' + key, JSON.stringify(value)); return true; }
    catch { return false; }
  },
};

// ---------- state ----------
const ALL = '__all__', FAVS = '__favs__', RECENT = '__recent__';
const state = {
  sources: store.get('sources', []),
  activeSourceId: store.get('activeSource', null),
  channels: [],
  filtered: [],
  group: store.get('group', ALL),
  query: '',
  favorites: new Set(store.get('favorites', [])),
  recent: store.get('recent', []),
  current: null,   // channel object
  cursor: -1,      // keyboard cursor in filtered list
};

// ---------- DOM ----------
const $ = (id) => document.getElementById(id);
const els = {
  video: $('video'), overlay: $('overlay'), status: $('status'),
  list: $('list'), spacer: $('listSpacer'), count: $('count'),
  search: $('search'), groupSelect: $('groupSelect'), sidebar: $('sidebar'),
  npLogo: $('npLogo'), npName: $('npName'), npGroup: $('npGroup'),
  favBtn: $('favBtn'), prevBtn: $('prevBtn'), nextBtn: $('nextBtn'),
  dialog: $('sourcesDialog'), dialogError: $('dialogError'), savedList: $('savedList'),
};

// ---------- playlist loading ----------
async function loadSource(source) {
  showStatus(`Loading “${source.name}”…`);
  try {
    let text;
    if (source.type === 'file') {
      text = source.text ?? store.get('file.' + source.id, null);
      if (text == null) throw new Error('File contents are no longer stored. Re-add the file.');
    } else {
      const res = await fetch(source.url);
      if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
      text = await res.text();
    }
    const { channels } = parseM3U(text);
    if (!channels.length) throw new Error('No channels found in playlist.');

    state.channels = channels;
    state.activeSourceId = source.id;
    store.set('activeSource', source.id);
    buildGroups();
    applyFilter();
    hideStatus();
    els.overlay.hidden = true;

    const lastKey = store.get('lastChannel', null);
    const last = lastKey && channels.find((c) => c.key === lastKey);
    if (last) play(last, { autoplay: false });
    renderSaved();
  } catch (err) {
    const hint = err instanceof TypeError
      ? ' (network/CORS error — the server may not allow browser requests; see README)'
      : '';
    showStatus(`Could not load playlist: ${err.message}${hint}`, true);
  }
}

// ---------- groups & filtering ----------
function buildGroups() {
  const counts = new Map();
  for (const c of state.channels) counts.set(c.group, (counts.get(c.group) || 0) + 1);
  const groups = [...counts.keys()].sort((a, b) => a.localeCompare(b));

  const opts = [
    [ALL, `All channels (${state.channels.length})`],
    [FAVS, `★ Favorites`],
    [RECENT, `Recently watched`],
    ...groups.map((g) => [g, `${g} (${counts.get(g)})`]),
  ];
  els.groupSelect.replaceChildren(...opts.map(([v, label]) => new Option(label, v)));
  if (![ALL, FAVS, RECENT, ...groups].includes(state.group)) state.group = ALL;
  els.groupSelect.value = state.group;
}

function applyFilter() {
  const q = state.query.trim().toLowerCase();
  let list;
  if (state.group === FAVS) list = state.channels.filter((c) => state.favorites.has(c.key));
  else if (state.group === RECENT) {
    const byKey = new Map(state.channels.map((c) => [c.key, c]));
    list = state.recent.map((k) => byKey.get(k)).filter(Boolean);
  } else if (state.group === ALL) list = state.channels;
  else list = state.channels.filter((c) => c.group === state.group);

  if (q) list = list.filter((c) => c.name.toLowerCase().includes(q) || c.group.toLowerCase().includes(q));
  state.filtered = list;
  state.cursor = state.current ? list.indexOf(state.current) : -1;
  els.count.textContent = `${list.length} channel${list.length === 1 ? '' : 's'}`;
  els.list.scrollTop = 0;
  if (state.cursor >= 0) scrollToIndex(state.cursor);
  renderList(true);
}

// ---------- virtualized channel list ----------
const ROW_H = 48, OVERSCAN = 8;
const rowPool = new Map(); // index -> element

function renderList(force = false) {
  const total = state.filtered.length;
  els.spacer.style.height = total * ROW_H + 'px';
  const top = els.list.scrollTop, h = els.list.clientHeight;
  const start = Math.max(0, Math.floor(top / ROW_H) - OVERSCAN);
  const end = Math.min(total, Math.ceil((top + h) / ROW_H) + OVERSCAN);

  if (force) { for (const el of rowPool.values()) el.remove(); rowPool.clear(); }
  for (const [i, el] of rowPool) if (i < start || i >= end) { el.remove(); rowPool.delete(i); }

  for (let i = start; i < end; i++) {
    let el = rowPool.get(i);
    if (!el) { el = makeRow(state.filtered[i], i); rowPool.set(i, el); els.list.appendChild(el); }
    el.classList.toggle('active', state.filtered[i] === state.current);
    el.classList.toggle('cursor', i === state.cursor);
  }
}

function makeRow(ch, i) {
  const el = document.createElement('div');
  el.className = 'row';
  el.style.top = i * ROW_H + 'px';
  el.setAttribute('role', 'option');
  el.dataset.index = i;

  if (ch.logo) {
    const img = document.createElement('img');
    img.loading = 'lazy'; img.alt = ''; img.src = ch.logo; img.referrerPolicy = 'no-referrer';
    img.onerror = () => img.replaceWith(placeholder(ch.name));
    el.appendChild(img);
  } else el.appendChild(placeholder(ch.name));

  const meta = document.createElement('div');
  meta.className = 'meta';
  const name = document.createElement('div'); name.className = 'name'; name.textContent = ch.name;
  const grp = document.createElement('div'); grp.className = 'grp'; grp.textContent = ch.group;
  meta.append(name, grp);
  el.appendChild(meta);

  if (state.favorites.has(ch.key)) {
    const star = document.createElement('span'); star.className = 'star'; star.textContent = '★';
    el.appendChild(star);
  }
  return el;
}

function placeholder(name) {
  const ph = document.createElement('div');
  ph.className = 'ph';
  ph.textContent = name.replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').slice(0, 2).map((w) => w[0] || '').join('').toUpperCase();
  return ph;
}

function scrollToIndex(i) {
  const top = i * ROW_H, bottom = top + ROW_H;
  if (top < els.list.scrollTop) els.list.scrollTop = top;
  else if (bottom > els.list.scrollTop + els.list.clientHeight) els.list.scrollTop = bottom - els.list.clientHeight;
}

// ---------- playback ----------
let engine = null; // { destroy() }

function destroyEngine() {
  if (engine) { try { engine.destroy(); } catch {} engine = null; }
  els.video.removeAttribute('src');
  els.video.load();
}

function streamKind(url) {
  const path = url.split(/[?#]/)[0].toLowerCase();
  if (path.endsWith('.m3u8') || /[?&](output|type)=(m3u8|hls)/i.test(url)) return 'hls';
  if (path.endsWith('.ts') || /[?&]output=ts/i.test(url)) return 'mpegts';
  if (path.endsWith('.flv')) return 'flv';
  if (/\.(mp4|webm|mkv|mov|mp3|aac|ogg)$/.test(path)) return 'native';
  // Xtream-style "/live/user/pass/123" or bare stream ids: try HLS first, fall back to TS.
  return 'unknown';
}

function play(ch, { autoplay = true } = {}) {
  state.current = ch;
  destroyEngine();
  hideStatus();
  updateNowPlaying();
  store.set('lastChannel', ch.key);
  state.recent = [ch.key, ...state.recent.filter((k) => k !== ch.key)].slice(0, 50);
  store.set('recent', state.recent);

  const idx = state.filtered.indexOf(ch);
  if (idx >= 0) { state.cursor = idx; scrollToIndex(idx); }
  renderList();

  if (!autoplay) return;
  startEngine(ch, streamKind(ch.url));
}

function startEngine(ch, kind, triedFallback = false) {
  const video = els.video;
  const fail = (msg) => {
    if (!triedFallback && kind === 'hls' && streamKind(ch.url) === 'unknown') {
      return startEngine(ch, 'mpegts', true);
    }
    showStatus(`Playback error on “${ch.name}”: ${msg}`, true);
  };

  showStatus('Connecting…');
  const onPlaying = () => { hideStatus(); video.removeEventListener('playing', onPlaying); };
  video.addEventListener('playing', onPlaying);

  if (kind === 'hls' || kind === 'unknown') {
    if (window.Hls && Hls.isSupported()) {
      const hls = new Hls({ enableWorker: true, lowLatencyMode: true, backBufferLength: 30 });
      engine = { destroy: () => hls.destroy() };
      hls.on(Hls.Events.ERROR, (_, data) => {
        if (!data.fatal) return;
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR) { hls.recoverMediaError(); return; }
        hls.destroy(); engine = null;
        fail(data.details || data.type);
      });
      hls.loadSource(ch.url);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => safePlay());
      return;
    }
    if (video.canPlayType('application/vnd.apple.mpegurl')) { // Safari / iOS native HLS
      return playNative(ch, fail);
    }
    if (kind === 'unknown') return startEngine(ch, 'mpegts', true);
  }

  if (kind === 'mpegts' || kind === 'flv') {
    if (window.mpegts && mpegts.getFeatureList().mseLivePlayback) {
      const player = mpegts.createPlayer(
        { type: kind === 'flv' ? 'flv' : 'mpegts', isLive: true, url: ch.url },
        { enableWorker: true, liveBufferLatencyChasing: true, lazyLoad: false },
      );
      engine = { destroy: () => { player.pause(); player.unload(); player.detachMediaElement(); player.destroy(); } };
      player.on(mpegts.Events.ERROR, (type, detail) => fail(`${type}: ${detail}`));
      player.attachMediaElement(video);
      player.load();
      safePlay();
      return;
    }
  }

  playNative(ch, fail);
}

function playNative(ch, fail) {
  const video = els.video;
  const onError = () => { video.removeEventListener('error', onError); fail(video.error?.message || 'unsupported stream'); };
  video.addEventListener('error', onError);
  engine = { destroy: () => video.removeEventListener('error', onError) };
  video.src = ch.url;
  safePlay();
}

function safePlay() {
  const p = els.video.play();
  if (p && p.catch) p.catch((e) => { if (e.name === 'NotAllowedError') showStatus('Press play to start (autoplay blocked).'); });
}

function step(delta) {
  const list = state.filtered;
  if (!list.length) return;
  let i = state.current ? list.indexOf(state.current) : -1;
  i = (i + delta + list.length) % list.length;
  play(list[i]);
}

function updateNowPlaying() {
  const ch = state.current;
  els.npName.textContent = ch ? ch.name : 'Nothing playing';
  els.npGroup.textContent = ch ? ch.group : '';
  if (ch && ch.logo) { els.npLogo.src = ch.logo; els.npLogo.hidden = false; }
  else els.npLogo.hidden = true;
  els.favBtn.disabled = !ch;
  els.favBtn.textContent = ch && state.favorites.has(ch.key) ? '★' : '☆';
  document.title = ch ? `${ch.name} · IPTV Player` : 'IPTV Player';
}

function toggleFavorite() {
  const ch = state.current;
  if (!ch) return;
  if (state.favorites.has(ch.key)) state.favorites.delete(ch.key); else state.favorites.add(ch.key);
  store.set('favorites', [...state.favorites]);
  updateNowPlaying();
  if (state.group === FAVS) applyFilter(); else renderList(true);
}

// ---------- status ----------
function showStatus(msg, isError = false) {
  els.status.textContent = msg;
  els.status.classList.toggle('error', isError);
  els.status.hidden = false;
}
function hideStatus() { els.status.hidden = true; }

// ---------- sources dialog ----------
let activeTab = 'url';

function openDialog() {
  els.dialogError.textContent = '';
  renderSaved();
  els.dialog.showModal();
}

function renderSaved() {
  if (!state.sources.length) {
    const li = document.createElement('li'); li.className = 'empty'; li.textContent = 'No saved playlists yet.';
    els.savedList.replaceChildren(li);
    return;
  }
  els.savedList.replaceChildren(...state.sources.map((s) => {
    const li = document.createElement('li');
    if (s.id === state.activeSourceId) li.className = 'active';
    const name = document.createElement('span'); name.className = 's-name'; name.textContent = s.name;
    const type = document.createElement('span'); type.className = 's-type'; type.textContent = s.type;
    const load = document.createElement('button'); load.type = 'button'; load.className = 'btn'; load.textContent = 'Load';
    load.onclick = () => { els.dialog.close(); loadSource(s); };
    const del = document.createElement('button'); del.type = 'button'; del.className = 'btn'; del.textContent = 'Remove';
    del.onclick = () => removeSource(s.id);
    li.append(name, type, load, del);
    return li;
  }));
}

function removeSource(id) {
  state.sources = state.sources.filter((s) => s.id !== id);
  store.set('sources', state.sources);
  try { localStorage.removeItem('iptv.file.' + id); } catch {}
  renderSaved();
}

async function addSource() {
  els.dialogError.textContent = '';
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  let source;

  if (activeTab === 'url') {
    const url = $('urlInput').value.trim();
    if (!url) return (els.dialogError.textContent = 'Enter a playlist URL.');
    source = { id, type: 'url', name: $('urlName').value.trim() || new URL(url, location.href).hostname || 'Playlist', url };
  } else if (activeTab === 'xtream') {
    const server = $('xtServer').value.trim(), user = $('xtUser').value.trim(), pass = $('xtPass').value;
    if (!server || !user || !pass) return (els.dialogError.textContent = 'Server, username and password are required.');
    source = { id, type: 'xtream', name: $('xtName').value.trim() || server, url: xtreamToM3UUrl(server, user, pass) };
  } else {
    const file = $('fileInput').files[0];
    if (!file) return (els.dialogError.textContent = 'Choose a file.');
    const text = await file.text();
    source = { id, type: 'file', name: file.name };
    if (!store.set('file.' + id, text)) source.text = text; // too big to persist: keep in memory only
  }

  state.sources.push(source);
  // Never persist in-memory file text into the sources list.
  store.set('sources', state.sources.map(({ text, ...s }) => s));
  els.dialog.close();
  loadSource(source);
}

// ---------- events ----------
function bind() {
  $('openSources').onclick = openDialog;
  $('overlayLoad').onclick = openDialog;
  $('addSource').onclick = addSource;
  $('toggleSidebar').onclick = () => { els.sidebar.classList.toggle('collapsed'); renderList(); };

  document.querySelectorAll('.tab').forEach((t) => (t.onclick = () => {
    activeTab = t.dataset.tab;
    document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('active', x === t));
    document.querySelectorAll('.tab-panel').forEach((p) => (p.hidden = p.dataset.panel !== activeTab));
  }));

  let searchTimer;
  els.search.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => { state.query = els.search.value; applyFilter(); }, 120);
  });
  els.groupSelect.onchange = () => { state.group = els.groupSelect.value; store.set('group', state.group); applyFilter(); };

  els.list.addEventListener('scroll', () => renderList(), { passive: true });
  window.addEventListener('resize', () => renderList());
  els.list.addEventListener('click', (e) => {
    const row = e.target.closest('.row');
    if (row) play(state.filtered[+row.dataset.index]);
  });

  els.favBtn.onclick = toggleFavorite;
  els.prevBtn.onclick = () => step(-1);
  els.nextBtn.onclick = () => step(1);

  document.addEventListener('keydown', (e) => {
    if (els.dialog.open) return;
    const typing = e.target.matches('input, select, textarea');

    if (e.key === '/' && !typing) { e.preventDefault(); els.search.focus(); els.search.select(); return; }
    if (e.key === 'Escape' && typing) { e.target.blur(); els.list.focus(); return; }

    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (typing && e.target !== els.search) return;
      e.preventDefault();
      const n = state.filtered.length;
      if (!n) return;
      state.cursor = Math.max(0, Math.min(n - 1, state.cursor + (e.key === 'ArrowDown' ? 1 : -1)));
      scrollToIndex(state.cursor); renderList();
      return;
    }
    if (e.key === 'Enter' && (e.target === els.search || e.target === els.list || !typing)) {
      if (state.cursor >= 0 && state.filtered[state.cursor]) { e.preventDefault(); play(state.filtered[state.cursor]); }
      return;
    }
    if (typing) return;
    if (e.key === 'PageDown' || e.key === 'ChannelDown') { e.preventDefault(); step(1); }
    else if (e.key === 'PageUp' || e.key === 'ChannelUp') { e.preventDefault(); step(-1); }
    else if (e.key === 'f' || e.key === 'F') toggleFavorite();
    else if (e.key === 'v' || e.key === 'V') toggleFullscreen();
    else if (e.key === 'm') els.video.muted = !els.video.muted;
    else if (e.key === ' ') { e.preventDefault(); els.video.paused ? safePlay() : els.video.pause(); }
  });

  els.video.addEventListener('dblclick', toggleFullscreen);
}

function toggleFullscreen() {
  const wrap = els.video.parentElement;
  if (document.fullscreenElement) document.exitFullscreen();
  else (wrap.requestFullscreen || els.video.webkitEnterFullscreen)?.call(wrap.requestFullscreen ? wrap : els.video);
}

// ---------- boot ----------
bind();
// ?playlist=<url> deep links take priority over the last saved playlist.
const qp = new URLSearchParams(location.search).get('playlist');
const initial = qp
  ? { id: 'query', type: 'url', name: 'Linked playlist', url: qp }
  : state.sources.find((s) => s.id === state.activeSourceId) || state.sources[0];
if (initial) loadSource(initial);
else els.groupSelect.replaceChildren(new Option('All channels', ALL));
