import {
  EpgIndex, createEpgMatcher, guideIdAlias, normalizeChannelName, parseXmltv, parseXmltvChunked, parseXmltvTime, shiftProgrammes, type Programme,
} from '../src';

describe('XMLTV time offsets and daylight saving', () => {
  it('accepts +HHMM, +HH:MM and +HH', () => {
    const utc = Date.UTC(2026, 6, 1, 18, 0);
    expect(parseXmltvTime('20260701200000 +0200')).toBe(utc);
    expect(parseXmltvTime('20260701200000 +02:00')).toBe(utc);
    expect(parseXmltvTime('20260701200000 +02')).toBe(utc);
    expect(parseXmltvTime('20260701133000 -0430')).toBe(utc);
    expect(parseXmltvTime('20260701180000Z')).toBe(utc);
  });

  it('parses a guide across the spring-forward change (Lisbon: +0000 → +0100 at 01:00 UTC on 29 March 2026)', () => {
    const xml = `<tv>
      <programme start="20260329000000 +0000" stop="20260329010000 +0000" channel="c"><title>Before</title></programme>
      <programme start="20260329020000 +0100" stop="20260329030000 +0100" channel="c"><title>After</title></programme>
    </tv>`;
    const [before, after] = parseXmltv(xml);
    expect(before!.stop).toBe(Date.UTC(2026, 2, 29, 1, 0));
    // 02:00 local summer time is 01:00 UTC: contiguous with the previous programme, no gap or overlap.
    expect(after!.start).toBe(before!.stop);
    expect(after!.stop - after!.start).toBe(3600_000);
  });

  it('parses a guide across the autumn change (repeated local hour, distinguished by the offset)', () => {
    const xml = `<tv>
      <programme start="20261025010000 +0100" stop="20261025013000 +0100" channel="c"><title>First 01:00</title></programme>
      <programme start="20261025013000 +0100" stop="20261025010000 +0000" channel="c"><title>Spans the change</title></programme>
      <programme start="20261025010000 +0000" stop="20261025020000 +0000" channel="c"><title>Second 01:00</title></programme>
    </tv>`;
    const p = parseXmltv(xml);
    expect(p.map((x) => x.title)).toEqual(['First 01:00', 'Spans the change', 'Second 01:00']);
    expect(p[1]!.stop - p[1]!.start).toBe(30 * 60_000); // 00:30Z → 01:00Z
    expect(p[2]!.start).toBe(p[1]!.stop);
  });
});

describe('EPG matching (automatic)', () => {
  it('normalises country prefixes, quality suffixes, punctuation, case and accents', () => {
    expect(normalizeChannelName('PT: RTP 1 HD')).toBe('rtp1');
    expect(normalizeChannelName('PT - RTP 1 FHD')).toBe('rtp1');
    expect(normalizeChannelName('|PT| SIC Notícias 4K')).toBe('sicnoticias');
    expect(normalizeChannelName('TVI [PT]')).toBe('tvi');
    expect(normalizeChannelName('Canal+ Sport 1080p')).toBe('canalplussport');
    expect(guideIdAlias('RTP1.pt')).toBe('rtp1');
  });

  it('matches by tvg-id, display name, alias and guide id without domain', () => {
    const match = createEpgMatcher([
      { id: 'RTP1.pt', names: ['RTP 1'] },
      { id: 'SIC.pt', names: ['SIC'] },
      { id: 'CNN.us', names: [] },
    ]);
    expect(match({ epgId: 'rtp1.PT', name: 'zzz' })).toBe('RTP1.pt');
    expect(match({ name: 'PT: SIC HD' })).toBe('SIC.pt');
    expect(match({ name: 'Unknown', aliases: ['RTP 1'] })).toBe('RTP1.pt');
    expect(match({ name: 'CNN International', epgId: 'cnn.uk' })).toBe('CNN.us');
    expect(match({ name: 'US: CNN HD' })).toBe('CNN.us');
    expect(match({ name: 'Nothing like it' })).toBeUndefined();
  });
});

describe('Chunked XMLTV parse (main-thread fallback)', () => {
  it('yields to the event loop and returns the same programmes as the synchronous parser', async () => {
    const rows = Array.from({ length: 50 }, (_, i) => {
      const h = String(i % 24).padStart(2, '0');
      return `<programme start="202612${String(1 + Math.floor(i / 24)).padStart(2, '0')}${h}0000 +0000" stop="202612${String(1 + Math.floor(i / 24)).padStart(2, '0')}${h}3000 +0000" channel="c${i % 3}"><title>P${i}</title><sub-title>Ep ${i}</sub-title><episode-num system="xmltv_ns">1.4.</episode-num></programme>`;
    });
    const xml = `<tv>${rows.join('')}</tv>`;
    let yields = 0;
    const chunked = await parseXmltvChunked(xml, {}, { chunk: 10, yieldFn: async () => { yields++; } });
    expect(yields).toBe(5);
    expect(chunked).toEqual(parseXmltv(xml));
    expect(chunked[0]).toMatchObject({ subtitle: 'Ep 0', episode: 'S2 E5' });
  });

  it('stops when aborted', async () => {
    const ctrl = new AbortController();
    const xml = `<tv>${'<programme start="20261201000000" stop="20261201010000" channel="c"><title>x</title></programme>'.repeat(20)}</tv>`;
    await expect(parseXmltvChunked(xml, {}, { chunk: 5, yieldFn: async () => ctrl.abort() , signal: ctrl.signal })).rejects.toThrow();
  });
});

describe('Programme search and details', () => {
  const T = Date.UTC(2026, 11, 3, 20, 0);
  const H = 3600_000;
  const list: Programme[] = [
    { channelId: 'a', title: 'Telejornal', description: 'News', category: 'News', start: T - H, stop: T + 0.5 * H },
    { channelId: 'a', title: 'Futebol: Benfica x Porto', start: T + 0.5 * H, stop: T + 2.5 * H },
    { channelId: 'b', title: 'Jornal da Noite', start: T - 0.5 * H, stop: T + 0.5 * H },
    { channelId: 'b', title: 'Old news', start: T - 3 * H, stop: T - 2 * H },
    { channelId: 'c', title: 'Série', subtitle: 'O jornal perdido', start: T + 3 * H, stop: T + 4 * H },
  ];
  const idx = new EpgIndex(list);

  it('finds titles containing the query, ignoring accents and case, never ended programmes', () => {
    expect(idx.search('JORNAL', { now: T }).map((p) => p.title)).toEqual(['Telejornal', 'Jornal da Noite', 'Série']);
    expect(idx.search('serie', { now: T }).map((p) => p.channelId)).toEqual(['c']);
    expect(idx.search('old', { now: T })).toEqual([]);
  });

  it('filters now / upcoming and by channel', () => {
    expect(idx.search('jornal', { now: T, when: 'now' }).map((p) => p.title)).toEqual(['Telejornal', 'Jornal da Noite']);
    expect(idx.search('jornal', { now: T, when: 'upcoming' }).map((p) => p.title)).toEqual(['Série']);
    expect(idx.search('jornal', { now: T, channelIds: ['b'] }).map((p) => p.title)).toEqual(['Jornal da Noite']);
    expect(idx.search('', { now: T })).toEqual([]);
  });

  it('returns programme details at a time', () => {
    expect(idx.programmeAt('a', T)).toMatchObject({ title: 'Telejornal', description: 'News', category: 'News' });
    expect(idx.programmeAt('a', T + 3 * H)).toBeUndefined();
    expect(idx.channelIds().sort()).toEqual(['a', 'b', 'c']);
  });

  it('shifts programme times by a manual correction', () => {
    const shifted = shiftProgrammes(list.slice(0, 1), -90);
    expect(shifted[0]!.start).toBe(T - H - 90 * 60_000);
    expect(shiftProgrammes(list, 0)).toBe(list);
  });
});
