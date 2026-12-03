// Measures the core pipeline on synthetic playlists/guides. Run: npx vite-node scripts/perf/catalog-perf.ts
import { performance } from 'node:perf_hooks';
import { parseM3U, normalizeChannels, collapseDuplicates, parseXmltv, EpgIndex, recommend } from '../../packages/core/src/index';

const COUNTRIES = ['PT', 'GB', 'FR', 'ES', 'DE'];
function playlist(n: number): string {
  const lines = ['#EXTM3U'];
  for (let i = 0; i < n; i++) {
    const cc = COUNTRIES[i % COUNTRIES.length];
    lines.push(`#EXTINF:-1 tvg-id="ch${i}.${cc.toLowerCase()}" tvg-name="Channel ${i}" group-title="${cc} | ${['News', 'Sports', 'Movies', 'Kids'][i % 4]}",${cc}: Channel ${i % (n * 0.9) | 0} HD`);
    lines.push(`http://example.invalid/live/${i}.ts`);
  }
  return lines.join('\n');
}
function guide(channels: number, perChannel: number, start: number): string {
  const p = (t: number) => new Date(t).toISOString().replace(/[-:T]/g, '').slice(0, 14) + ' +0000';
  const out = ['<tv>'];
  for (let c = 0; c < channels; c++) {
    const cc = COUNTRIES[c % COUNTRIES.length].toLowerCase();
    for (let k = 0; k < perChannel; k++) {
      const s = start + k * 30 * 60_000;
      out.push(`<programme start="${p(s)}" stop="${p(s + 30 * 60_000)}" channel="ch${c}.${cc}"><title>Show ${k}</title><desc>Description ${k}</desc><category>News</category></programme>`);
    }
  }
  out.push('</tv>');
  return out.join('\n');
}
const time = <T>(fn: () => T): [T, number] => { const t = performance.now(); const r = fn(); return [r, Math.round((performance.now() - t) * 10) / 10]; };

const now = Date.now();
const rows: Record<string, unknown>[] = [];
for (const n of [100, 1000, 3000, 10000]) {
  const text = playlist(n);
  const [raw, tParse] = time(() => parseM3U(text).channels);
  const [norm, tNorm] = time(() => normalizeChannels(raw, { sourceId: 's' }));
  const [dedup, tDedup] = time(() => collapseDuplicates(norm));
  const xml = guide(n, 48, now - 2 * 3_600_000); // 24 h of half-hour slots per channel
  const [progs, tXml] = time(() => parseXmltv(xml));
  const [idx, tIdx] = time(() => new EpgIndex(progs));
  const [, tNowNext] = time(() => { for (const c of norm) idx.nowNext(c.epgId, now); });
  const history = norm.slice(0, 50).map((c, i) => ({ itemId: c.key, kind: 'channel' as const, tags: [c.category ?? 'general'], at: now - i * 3_600_000, watchedSec: 1200 }));
  const [, tRec] = time(() => recommend(history, norm.map((c) => ({ id: c.key, kind: 'channel' as const, title: c.name, tags: [c.category ?? 'general'] })), { now }));
  rows.push({ channels: n, programmes: progs.length, guideMB: +(xml.length / 1e6).toFixed(1), parseM3U_ms: tParse, normalize_ms: tNorm, dedupe_ms: tDedup, duplicatesRemoved: norm.length - dedup.length, parseXmltv_ms: tXml, epgIndex_ms: tIdx, nowNextAll_ms: tNowNext, recommend_ms: tRec });
}
console.table(rows);
console.log(JSON.stringify({ node: process.version, measuredAt: new Date().toISOString(), rows }, null, 2));
