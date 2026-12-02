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
