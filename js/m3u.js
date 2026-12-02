// M3U / M3U8 playlist parser.
// Handles #EXTM3U headers, #EXTINF attributes (tvg-id, tvg-name, tvg-logo,
// group-title, ...), #EXTGRP groups and #EXTVLCOPT user-agent/referrer hints.

const ATTR_RE = /([\w-]+)="([^"]*)"/g;

export function parseM3U(text) {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  const channels = [];
  let current = null;
  let header = {};

  for (let raw of lines) {
    const line = raw.trim();
    if (!line) continue;

    if (line.startsWith('#EXTM3U')) {
      header = parseAttrs(line);
      continue;
    }

    if (line.startsWith('#EXTINF:')) {
      const attrs = parseAttrs(line);
      // The display name is everything after the last comma that is not inside quotes.
      const name = extractName(line);
      current = {
        id: attrs['tvg-id'] || '',
        name: name || attrs['tvg-name'] || 'Unnamed',
        logo: attrs['tvg-logo'] || '',
        group: attrs['group-title'] || '',
        attrs,
        opts: {},
      };
      continue;
    }

    if (line.startsWith('#EXTGRP:')) {
      if (current && !current.group) current.group = line.slice(8).trim();
      continue;
    }

    if (line.startsWith('#EXTVLCOPT:')) {
      if (current) {
        const [k, ...v] = line.slice(11).split('=');
        current.opts[k.trim()] = v.join('=').trim();
      }
      continue;
    }

    if (line.startsWith('#')) continue;

    // A URL line closes the current entry.
    const entry = current || { id: '', name: line, logo: '', group: '', attrs: {}, opts: {} };
    entry.url = line;
    entry.group = entry.group || 'Uncategorized';
    entry.key = entry.url + '|' + entry.name;
    channels.push(entry);
    current = null;
  }

  return { header, channels };
}

function parseAttrs(line) {
  const out = {};
  let m;
  ATTR_RE.lastIndex = 0;
  while ((m = ATTR_RE.exec(line))) out[m[1].toLowerCase()] = m[2];
  return out;
}

function extractName(line) {
  // Name = text after the first comma that follows the last key="value" attribute.
  let from = 8; // after "#EXTINF:"
  let m;
  ATTR_RE.lastIndex = 0;
  while ((m = ATTR_RE.exec(line))) from = m.index + m[0].length;
  const comma = line.indexOf(',', from);
  return comma >= 0 ? line.slice(comma + 1).trim() : '';
}

export function xtreamToM3UUrl(server, username, password, output = 'm3u8') {
  let base = server.trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(base)) base = 'http://' + base;
  const q = new URLSearchParams({ username, password, type: 'm3u_plus', output });
  return `${base}/get.php?${q}`;
}
