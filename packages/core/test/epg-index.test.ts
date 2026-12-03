import { createEpgMatcher, decodePayload, EpgIndex, isGzip, normalizeChannelName, parseXmltv, parseXmltvChannels, type Programme } from '../src';
import { gzipSync } from 'node:zlib';
import { fixture } from './fixtures';

const xml = fixture('guide.xml');
const at = Date.UTC(2026, 11, 3, 18, 30);

describe('XMLTV channels and matching', () => {
  it('parses channel declarations with all display names and icons', () => {
    const ch = parseXmltvChannels(xml);
    expect(ch).toHaveLength(5);
    expect(ch[0]).toEqual({ id: 'RTP1.pt', names: ['RTP 1', 'RTP UM'], icon: 'https://logos.example.com/rtp1.png' });
  });

  it.each([
    ['PT: RTP 1 HD', 'rtp1'],
    ['Canal+ Sport (FR)', 'canalplussport'],
    ['[UK] BBC News FHD', 'bbcnews'],
    ['Odisseia HEVC', 'odisseia'],
    ['SPORT TV 1 FHD', 'sporttv1'],
  ])('normalises %s → %s', (name, key) => {
    expect(normalizeChannelName(name)).toBe(key);
  });

  it('matches playlist channels by tvg-id first, then by name', () => {
    const match = createEpgMatcher(parseXmltvChannels(xml));
    expect(match({ epgId: 'bbcnews.uk', name: 'anything' })).toBe('bbcnews.uk');
    expect(match({ epgId: 'rtp1.PT', name: 'x' })).toBe('RTP1.pt');
    expect(match({ epgId: 'rtpum.pt', name: 'PT: RTP UM HD' })).toBe('RTP1.pt');
    expect(match({ name: 'PT: SPORT TV 1 FHD' })).toBe('SportTV1.pt');
    expect(match({ name: 'Canal+ Sport HD' })).toBe('canalplus.fr');
    expect(match({ name: 'Unknown channel' })).toBeUndefined();
  });
});

describe('windowed parsing', () => {
  it('drops programmes outside the window and outside the channel set', () => {
    const all = parseXmltv(xml);
    expect(all).toHaveLength(5);
    const win = parseXmltv(xml, { from: Date.UTC(2026, 11, 3, 0), to: Date.UTC(2026, 11, 4, 0) });
    expect(win.map((p) => p.title)).not.toContain('Old programme');
    const only = parseXmltv(xml, { channels: new Set(['RTP1.pt']) });
    expect(only.map((p) => p.title)).toEqual(['Telejornal', 'Prós & Contras']);
    expect(only[0]!.description).toBe('Notícias & análise');
  });
});

describe('EpgIndex', () => {
  const index = new EpgIndex(parseXmltv(xml));

  it('answers now/next per channel', () => {
    const r = index.nowNext('RTP1.pt', at);
    expect(r.now?.title).toBe('Telejornal');
    expect(r.next?.title).toBe('Prós & Contras');
    expect(r.progress).toBeCloseTo(0.5);
    expect(index.nowNext('SportTV1.pt', at).now?.title).toBe('Liga Portugal: Benfica — Porto');
    expect(index.nowNext('bbcnews.uk', at).now?.title).toBe('BBC News at Six'); // 19:00 +0100 = 18:00 UTC
    expect(index.nowNext('nope', at)).toEqual({ progress: 0 });
    expect(index.nowNext(undefined, at)).toEqual({ progress: 0 });
  });

  it('handles gaps: no current programme but a next one', () => {
    const r = index.nowNext('RTP1.pt', Date.UTC(2026, 11, 3, 17, 0));
    expect(r.now).toBeUndefined();
    expect(r.next?.title).toBe('Telejornal');
  });

  it('returns ranges and merges indexes', () => {
    expect(index.range('RTP1.pt', at, at + 3600_000).map((p) => p.title)).toEqual(['Telejornal', 'Prós & Contras']);
    const extra = new EpgIndex([{ channelId: 'x', title: 'X', start: 0, stop: 1 }]);
    const merged = EpgIndex.merge([index, extra]);
    expect(merged.size).toBe(index.size + 1);
    expect(merged.has('x') && merged.has('RTP1.pt')).toBe(true);
  });

  it('stays fast for large guides (5k channels × 40 programmes)', () => {
    const programmes: Programme[] = [];
    for (let c = 0; c < 5000; c++) for (let i = 0; i < 40; i++) programmes.push({ channelId: `c${c}`, title: 't', start: i * 1800_000, stop: (i + 1) * 1800_000 });
    const big = new EpgIndex(programmes);
    const t0 = performance.now();
    for (let c = 0; c < 5000; c++) big.nowNext(`c${c}`, 15 * 1800_000 + 5);
    expect(performance.now() - t0).toBeLessThan(100);
    expect(big.nowNext('c42', 15 * 1800_000 + 5).now?.start).toBe(15 * 1800_000);
  });
});

describe('payload decoding', () => {
  it('gunzips .gz guides transparently', async () => {
    const gz = gzipSync(Buffer.from(xml));
    expect(isGzip(gz)).toBe(true);
    expect(await decodePayload(gz)).toBe(xml);
    expect(await decodePayload(new TextEncoder().encode('plain'))).toBe('plain');
  });
});
