import { MASK, maskCredentials } from './maskCredentials';

describe('maskCredentials (Module 9: no credentials on screen)', () => {
  it('masks credential parameters of an M3U / Xtream address and keeps the rest readable', () => {
    expect(maskCredentials('http://tv.example:8080/get.php?username=ana&password=s3cret&type=m3u_plus&output=ts'))
      .toBe(`http://tv.example:8080/get.php?username=${MASK}&password=${MASK}&type=m3u_plus&output=ts`);
    expect(maskCredentials('https://p.test/player_api.php?user=ana&pass=x1&action=get_live_streams'))
      .toBe(`https://p.test/player_api.php?user=${MASK}&pass=${MASK}&action=get_live_streams`);
    expect(maskCredentials('https://epg.test/guide.xml?token=abc123&lang=pt')).toBe(`https://epg.test/guide.xml?token=${MASK}&lang=pt`);
  });

  it('masks user-info, with or without a scheme', () => {
    expect(maskCredentials('http://ana:s3cret@tv.example:8080/list.m3u')).toBe(`http://${MASK}@tv.example:8080/list.m3u`);
    expect(maskCredentials('http://ana@tv.example/list.m3u')).toBe(`http://${MASK}@tv.example/list.m3u`);
    expect(maskCredentials('Could not reach ana:s3cret@tv.example:8080.')).toBe(`Could not reach ${MASK}@tv.example:8080.`);
  });

  it('masks the user and password segments of Xtream stream addresses', () => {
    expect(maskCredentials('http://tv.example:8080/live/ana/s3cret/1001.ts')).toBe(`http://tv.example:8080/live/${MASK}/${MASK}/1001.ts`);
    expect(maskCredentials('http://tv.example/movie/ana/s3cret/5.mkv and http://tv.example/series/ana/s3cret/7.mp4'))
      .toBe(`http://tv.example/movie/${MASK}/${MASK}/5.mkv and http://tv.example/series/${MASK}/${MASK}/7.mp4`);
    // Not a stream address: left alone.
    expect(maskCredentials('http://tv.example/live/index.html')).toBe('http://tv.example/live/index.html');
  });

  it('masks parameters in free text and literal secrets (plain and URL-encoded)', () => {
    expect(maskCredentials('get.php?username=ana&password=p@ss word')).toBe(`get.php?username=${MASK}&password=${MASK} word`);
    expect(maskCredentials('Login failed for ana (password p@ss word)', ['ana', 'p@ss word'])).toBe(`Login failed for ${MASK} (password ${MASK})`);
    expect(maskCredentials('http://h/x?q=p%40ss%20word', ['p@ss word'])).toBe(`http://h/x?q=${MASK}`);
  });

  it('leaves ordinary text, hosts and names untouched; empty input gives an empty string', () => {
    for (const s of ['localhost:8815', 'PIPO Demo (fictional)', 'Conta ativa · expira a 27/01/2027 · 0 de 1 ecrãs em uso', 'http://provider.example:8080', 'Updated: 2 channels.']) {
      expect(maskCredentials(s)).toBe(s);
    }
    expect(maskCredentials(undefined)).toBe('');
    expect(maskCredentials('', ['x'])).toBe('');
    expect(maskCredentials('a', ['a'])).toBe('a'); // one-character "secrets" would mask everything: ignored
  });
});
