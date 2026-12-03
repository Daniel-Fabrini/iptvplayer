#!/usr/bin/env node
/**
 * Runs the NEXUS XMLTV parser over the XMLTV project's public test data (real-world format
 * edge cases) and compares with an independent count. Needs Node 22.6+ (type stripping) and
 * internet access. Not part of CI.
 *   node --experimental-strip-types scripts/validation/xmltv-conformance.mjs
 */
import { parseXmltv, parseXmltvChannels } from '../../packages/core/src/epg.ts';

const BASE = 'https://raw.githubusercontent.com/XMLTV/xmltv/master/t/data/';
const FILES = ['simple.xml', 'attrs.xml', 'amp.xml', 'clump.xml', 'dups.xml', 'intervals.xml', 'overlap.xml', 'test.xml',
  'test_livre.xml', 'whitespace.xml', 'empty.xml', 'length.xml', 'sort.xml', 'sort1.xml', 'sort2.xml', 'test_empty.xml', 'test_sort_by_channel.xml'];

let failures = 0;
for (const f of FILES) {
  const xml = await (await fetch(BASE + f)).text();
  const declared = (xml.match(/<programme\b/g) ?? []).length;
  const declaredCh = (xml.match(/<channel\b[^>]*\bid=/g) ?? []).length;
  const progs = parseXmltv(xml);
  const chans = parseXmltvChannels(xml);
  // Independent expectation: every programme is kept except zero-length ones (start == stop)
  // and, per channel, a stop-less programme with no later programme to end it.
  const tags = [...xml.matchAll(/<programme\b([^>]*)>/g)].map((m) => ({
    ch: m[1].match(/channel="([^"]*)"/)?.[1], start: m[1].match(/start="(\d{12,14})/)?.[1], stop: m[1].match(/stop="(\d{12,14})/)?.[1],
  }));
  const expected = tags.filter((t) => {
    if (t.stop) return t.stop > t.start;
    return tags.some((o) => o.ch === t.ch && o.start > t.start);
  }).length;
  const ok = progs.length === expected && chans.length === declaredCh && progs.every((p) => p.title && p.start < p.stop);
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${f.padEnd(26)} programmes ${progs.length} (expected ${expected} of ${declared})  channels ${chans.length}/${declaredCh}`);
}
process.exit(failures ? 1 : 0);
