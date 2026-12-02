import { decodeXtreamEpgField, xtreamApiUrl, xtreamEpisodeUrl, xtreamLiveUrl, xtreamM3UUrl, xtreamXmltvUrl } from '../src';

const c = { server: 'provider.example:8080/', username: 'user', password: 'p&ss/word' };

describe('xtream helpers', () => {
  it('normalises server and encodes credentials in query URLs', () => {
    expect(xtreamM3UUrl(c)).toBe('http://provider.example:8080/get.php?username=user&password=p%26ss%2Fword&type=m3u_plus&output=m3u8');
    expect(xtreamXmltvUrl(c)).toBe('http://provider.example:8080/xmltv.php?username=user&password=p%26ss%2Fword');
  });

  it('builds player_api URLs with actions and params', () => {
    expect(xtreamApiUrl({ ...c, server: 'https://x.example' }, 'get_short_epg', { stream_id: 42, limit: 4 }))
      .toBe('https://x.example/player_api.php?username=user&password=p%26ss%2Fword&action=get_short_epg&stream_id=42&limit=4');
  });

  it('builds path-style stream URLs with encoded segments', () => {
    expect(xtreamLiveUrl(c, 7)).toBe('http://provider.example:8080/live/user/p%26ss%2Fword/7.m3u8');
    expect(xtreamEpisodeUrl(c, 9, 'mkv')).toBe('http://provider.example:8080/series/user/p%26ss%2Fword/9.mkv');
  });

  it('decodes base64 UTF-8 EPG fields and tolerates plain text', () => {
    expect(decodeXtreamEpgField(btoa(String.fromCharCode(...new TextEncoder().encode('Notícias às 20h'))))).toBe('Notícias às 20h');
    expect(decodeXtreamEpgField('not base64!')).toBe('not base64!');
  });
});
