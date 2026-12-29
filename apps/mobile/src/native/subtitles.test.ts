import type { NexusAndroidBridge } from './bridge';
import { downloadOnlineSubtitle, onlineSubtitlesAvailable, receiveSubtitlesResult, searchOnlineSubtitles, subtitleLanguageLabel } from './subtitles';
import { t } from '../i18n';

/** The page ↔ shell protocol for online subtitles: requests by id, answers through window.__nexusSubtitles. */
function shell(reply: (method: 'search' | 'download', req: Record<string, unknown>) => unknown, extra: Partial<NexusAndroidBridge> = {}): NexusAndroidBridge & { sent: string[] } {
  const sent: string[] = [];
  const respond = (method: 'search' | 'download') => (json: string) => {
    sent.push(json);
    const req = JSON.parse(json) as Record<string, unknown>;
    setTimeout(() => receiveSubtitlesResult(JSON.stringify({ id: req.id, ...(reply(method, req) as object) })), 0);
    return true;
  };
  return { play: () => true, version: () => 't', subtitlesAvailable: () => true, subtitlesSearch: respond('search'), subtitlesDownload: respond('download'), sent, ...extra };
}

describe('online subtitles through the shell', () => {
  it('is available only when the shell says so', () => {
    expect(onlineSubtitlesAvailable(undefined)).toBe(false);
    expect(onlineSubtitlesAvailable({ play: () => true, version: () => 't' })).toBe(false);
    expect(onlineSubtitlesAvailable({ play: () => true, version: () => 't', subtitlesAvailable: () => false })).toBe(false);
    expect(onlineSubtitlesAvailable({ play: () => true, version: () => 't', subtitlesAvailable: () => { throw new Error('old shell'); } })).toBe(false);
    expect(onlineSubtitlesAvailable(shell(() => ({})))).toBe(true);
  });

  it('sends the search, validates the answer and ranks it in the viewer order', async () => {
    const bridge = shell(() => ({
      ok: true, results: [
        { fileId: 1, language: 'en', release: 'A', downloads: 10, hearingImpaired: false, machineTranslated: false },
        { fileId: 2, language: 'pt-BR', release: 'B', downloads: 5, hearingImpaired: true, machineTranslated: false },
        { fileId: -3, language: 'es' }, // invalid: dropped
      ],
    }));
    const out = await searchOnlineSubtitles({ params: { tmdb_id: '603', type: 'movie' }, languages: ['pt-br', 'en'] }, bridge);
    expect(out.ok && out.results.map((r) => [r.fileId, r.language])).toEqual([[2, 'pt-br'], [1, 'en']]);
    expect(JSON.parse(bridge.sent[0]!)).toMatchObject({ params: { tmdb_id: '603', type: 'movie' }, languages: ['pt-br', 'en'] });
  });

  it('reports the shell errors, with when the daily quota resets', async () => {
    expect(await searchOnlineSubtitles({ params: { query: 'x' }, languages: ['en'] }, shell(() => ({ ok: true, results: [] })))).toEqual({ ok: false, error: 'no-results' });
    expect(await downloadOnlineSubtitle(5, {}, shell(() => ({ ok: false, error: 'quota', resetAt: 1_700_000_000_000 }))))
      .toEqual({ ok: false, error: 'quota', resetAt: 1_700_000_000_000 });
    expect(await downloadOnlineSubtitle(5, {}, shell(() => ({ ok: false, error: 'weird' })))).toEqual({ ok: false, error: 'server' });
    expect(await downloadOnlineSubtitle(5, {}, shell(() => ({ ok: true, file: { text: '  ' } })))).toEqual({ ok: false, error: 'bad-file' });
    expect(await searchOnlineSubtitles({ params: {}, languages: [] }, { play: () => true, version: () => 't' })).toEqual({ ok: false, error: 'unavailable' });
  });

  it('downloads the text and tells the shell when it must keep no copy (incognito)', async () => {
    const bridge = shell(() => ({ ok: true, file: { text: 'WEBVTT\n', format: 'vtt' } }));
    expect(await downloadOnlineSubtitle(42, { incognito: true }, bridge)).toEqual({ ok: true, text: 'WEBVTT\n', format: 'vtt' });
    expect(JSON.parse(bridge.sent[0]!)).toMatchObject({ fileId: 42, incognito: true });
  });

  it('ignores answers that match no request', () => {
    expect(receiveSubtitlesResult('{"id":"nope","ok":true}')).toBe(false);
    expect(receiveSubtitlesResult('not json')).toBe(false);
  });

  it('names the languages', () => {
    expect(subtitleLanguageLabel('pt-br', t)).toBe('Portuguese (BR)');
    expect(subtitleLanguageLabel('pt-PT', t)).toBe('Portuguese (PT)');
    expect(subtitleLanguageLabel('fr', t)).toBe('French');
  });
});
