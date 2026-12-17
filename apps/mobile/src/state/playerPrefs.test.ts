import {
  DEFAULT_PLAYER_PREFS, PLAYER_PREFS_KEY, clampBuffer, exportPlayerPrefs, importPlayerPrefs, nativePrefs, parseHeaderLines,
  playerPrefs, resolveBuffer, sanitizePlayerPrefs,
} from './playerPrefs';

describe('player prefs', () => {
  beforeEach(() => { localStorage.clear(); playerPrefs.reload(); });

  it('defaults, persists, validates and resets', () => {
    expect(playerPrefs.get()).toEqual(DEFAULT_PLAYER_PREFS);
    playerPrefs.update({ numberTimeoutMs: 3000, live: { bufferProfile: 'custom', custom: { minMs: 1000, maxMs: 999_999, playbackMs: 50_000 } } });
    const p = playerPrefs.get();
    expect(p.numberTimeoutMs).toBe(3000);
    expect(p.live.custom).toEqual({ minMs: 2000, maxMs: 120_000, playbackMs: 2000 }); // clamped, playback ≤ min
    expect(p.vod).toEqual(DEFAULT_PLAYER_PREFS.vod); // untouched
    expect(JSON.parse(localStorage.getItem(PLAYER_PREFS_KEY)!).numberTimeoutMs).toBe(3000);
    playerPrefs.reset();
    expect(playerPrefs.get()).toEqual(DEFAULT_PLAYER_PREFS);
  });

  it('survives corrupt storage', () => {
    localStorage.setItem(PLAYER_PREFS_KEY, '{not json');
    playerPrefs.reload();
    expect(playerPrefs.get()).toEqual(DEFAULT_PLAYER_PREFS);
  });

  it('rejects invalid values field by field', () => {
    const p = sanitizePlayerPrefs({
      decoder: 'turbo', audioLanguage: '<script>', subtitleLanguage: 'pt-BR', userAgent: 'evil\r\nX: 1', subtitles: 'yes',
      numberTimeoutMs: 99_999, externalPlayer: 'always', live: { aspect: 'zoom', bufferProfile: 'stable' },
      headers: { 'X-Token': 'abc', Host: 'x', 'Bad Name': 'v', 'X-Ok': 'a\nb' },
    });
    expect(p.decoder).toBe('auto');
    expect(p.audioLanguage).toBe('');
    expect(p.subtitleLanguage).toBe('pt-BR');
    expect(p.userAgent).toBe('');
    expect(p.subtitles).toBe(true);
    expect(p.numberTimeoutMs).toBe(5000);
    expect(p.externalPlayer).toBe('ask');
    expect(p.live.aspect).toBe('auto');
    expect(p.live.bufferProfile).toBe('stable');
    expect(p.headers).toEqual({ 'X-Token': 'abc' });
  });

  it('parses header lines with clear errors', () => {
    expect(parseHeaderLines('X-Token: abc\n\nReferer: https://p.example/\n')).toEqual({ headers: { 'X-Token': 'abc', Referer: 'https://p.example/' } });
    expect(parseHeaderLines('no colon').error).toEqual({ line: 1, reason: 'format' });
    expect(parseHeaderLines('ok: 1\nBad Name: 2').error).toEqual({ line: 2, reason: 'name' });
    expect(parseHeaderLines('Host: x').error?.reason).toBe('name');
    expect(parseHeaderLines(Array.from({ length: 11 }, (_, i) => `X-${i}: v`).join('\n')).error).toEqual({ line: 11, reason: 'tooMany' });
  });

  it('resolves buffer profiles per content type and builds the native prefs', () => {
    expect(resolveBuffer(DEFAULT_PLAYER_PREFS, true)).toBeUndefined();
    const p = sanitizePlayerPrefs({ live: { bufferProfile: 'unstable', aspect: 'fill' }, vod: { bufferProfile: 'custom', custom: { minMs: 8000, maxMs: 20_000, playbackMs: 1000 } }, userAgent: 'VLC/3' });
    expect(resolveBuffer(p, true)).toEqual({ minMs: 30_000, maxMs: 90_000, playbackMs: 3000 });
    expect(resolveBuffer(p, false)).toEqual({ minMs: 8000, maxMs: 20_000, playbackMs: 1000 });
    const n = nativePrefs(p, true);
    expect(n.aspect).toBe('fill');
    expect(n.userAgent).toBe('VLC/3');
    expect(n.audioLanguage).toBeUndefined();
    expect(clampBuffer({ minMs: 'x' })).toEqual({ minMs: 15_000, maxMs: 50_000, playbackMs: 1500 });
  });

  it('exports without the external-app consent and imports with the same validation', () => {
    playerPrefs.update({ externalPlayer: 'direct', autoNext: false });
    const exported = exportPlayerPrefs() as { externalPlayer: string; autoNext: boolean };
    expect(exported.externalPlayer).toBe('ask');
    expect(exported.autoNext).toBe(false);

    playerPrefs.reset();
    importPlayerPrefs({ externalPlayer: 'direct', numberTimeoutMs: -5, decoder: 42, headers: 'x', live: { custom: { minMs: 500_000 } }, autoNext: false });
    const p = playerPrefs.get();
    expect(p.externalPlayer).toBe('ask'); // a backup never grants "Don't ask again"
    expect(p.numberTimeoutMs).toBe(1000);
    expect(p.decoder).toBe('auto');
    expect(p.headers).toEqual({});
    expect(p.live.custom.minMs).toBe(60_000);
    expect(p.autoNext).toBe(false);

    importPlayerPrefs(null);
    importPlayerPrefs('garbage');
    expect(playerPrefs.get().autoNext).toBe(false); // nothing valid: unchanged
    importPlayerPrefs({ externalPlayer: 'off' });
    expect(playerPrefs.get().externalPlayer).toBe('off');
  });
});

describe('channel preview setting', () => {
  it('is on by default and only accepts a boolean', () => {
    expect(sanitizePlayerPrefs({}).channelPreview).toBe(true);
    expect(sanitizePlayerPrefs({ channelPreview: false }).channelPreview).toBe(false);
    expect(sanitizePlayerPrefs({ channelPreview: 'no' }).channelPreview).toBe(true);
  });
});
