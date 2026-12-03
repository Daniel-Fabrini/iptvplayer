import { nowNext, parseXmltv, parseXmltvTime } from '../src';

describe('XMLTV', () => {
  it('parses timestamps with offsets', () => {
    expect(parseXmltvTime('20261202193000 +0100')).toBe(Date.UTC(2026, 11, 2, 18, 30));
    expect(parseXmltvTime('20261202193000 -0230')).toBe(Date.UTC(2026, 11, 2, 22, 0));
    expect(parseXmltvTime('202612021930')).toBe(Date.UTC(2026, 11, 2, 19, 30));
    expect(parseXmltvTime('garbage')).toBeNaN();
  });

  const xml = `<?xml version="1.0"?><tv>
    <channel id="aurora.news"><display-name>Aurora</display-name></channel>
    <programme start="20261202180000 +0000" stop="20261202190000 +0000" channel="aurora.news">
      <title lang="en">Evening &amp; Night</title><desc><![CDATA[Headlines <live>]]></desc><category>News</category>
    </programme>
    <programme start="20261202190000 +0000" stop="20261202200000 +0000" channel="aurora.news"><title>Late Edition</title></programme>
    <programme start="bad" stop="20261202200000 +0000" channel="aurora.news"><title>Broken</title></programme>
  </tv>`;

  it('parses programmes, entities and CDATA, skipping invalid entries', () => {
    const list = parseXmltv(xml);
    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({ channelId: 'aurora.news', title: 'Evening & Night', description: 'Headlines <live>', category: 'News' });
  });

  it('computes now/next and progress', () => {
    const list = parseXmltv(xml);
    const r = nowNext(list, 'aurora.news', Date.UTC(2026, 11, 2, 18, 30));
    expect(r.now?.title).toBe('Evening & Night');
    expect(r.next?.title).toBe('Late Edition');
    expect(r.progress).toBeCloseTo(0.5);
    expect(nowNext(list, 'aurora.news', Date.UTC(2026, 11, 2, 17, 0))).toMatchObject({ now: undefined, progress: 0 });
    expect(nowNext(list, 'aurora.news', Date.UTC(2026, 11, 2, 17, 0)).next?.title).toBe('Evening & Night');
  });
});

describe('XMLTV conformance (cases from the XMLTV project test data)', () => {
  it('infers a missing stop from the next programme on the same channel', () => {
    const xml = `<tv>
      <programme start="20030216000000" channel="0"><title>A</title></programme>
      <programme start="20030216003000" stop="20030216003000" channel="0"><title>B (zero length)</title></programme>
      <programme start="20030216010000" channel="0"><title>Last, no stop</title></programme>
      <programme start="20030216000000" stop="20030216001000" channel="1"><title>Other channel</title></programme>
    </tv>`;
    const p = parseXmltv(xml);
    expect(p.map((x) => x.title).sort()).toEqual(['A', 'Other channel']);
    const a = p.find((x) => x.title === 'A')!;
    expect(a.stop - a.start).toBe(30 * 60_000);
  });

  it('accepts time-zone names allowed by XMLTV', () => {
    expect(parseXmltvTime('20010829000500 BST')).toBe(Date.UTC(2001, 7, 28, 23, 5));
    expect(parseXmltvTime('20010829000500 UTC')).toBe(Date.UTC(2001, 7, 29, 0, 5));
    expect(Number.isNaN(parseXmltvTime('20010829000500 XYZ'))).toBe(true);
  });

  it('applies the time window after inferring stops', () => {
    const xml = `<tv><programme start="20030216000000" channel="0"><title>A</title></programme>
      <programme start="20030216020000" stop="20030216030000" channel="0"><title>B</title></programme></tv>`;
    const p = parseXmltv(xml, { from: Date.UTC(2003, 1, 16, 1), to: Date.UTC(2003, 1, 16, 1, 30) });
    expect(p.map((x) => x.title)).toEqual(['A']);
  });
});
