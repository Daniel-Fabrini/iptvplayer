import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp } from '../test/renderApp';
import { SERIES_TRACKS_KEY, ZAP_TIMES_KEY, receiveTrackChoice, receiveZapTime, seriesTracks, zapTimes } from './playbackMemory';
import { backupParts } from './backup';
import { buildPlayRequest, installNativeHooks } from '../native/bridge';
import { seriesRequest } from '../player/PlayerScreen';
import { playerPrefs } from './playerPrefs';

beforeEach(() => { seriesTracks.clear(); zapTimes.clear(); playerPrefs.reset(); });
afterEach(() => { delete window.NexusAndroid; });

describe('series track memory', () => {
  it('remembers audio and subtitles per series and persists them', () => {
    expect(seriesTracks.remember('s1', 'audio', { language: 'pt-BR', label: 'Português' }, 10)).toBe(true);
    expect(seriesTracks.remember('s1', 'subtitle', { off: true }, 11)).toBe(true);
    expect(seriesTracks.remember('s1', 'audio', { language: 'bad code!' })).toBe(false);
    expect(seriesTracks.get('s1')).toEqual({ audio: { language: 'pt-BR', label: 'Português' }, subtitle: { off: true }, updatedAt: 11 });
    expect(JSON.parse(localStorage.getItem(SERIES_TRACKS_KEY)!).s1.subtitle).toEqual({ off: true });
    seriesTracks.reload();
    expect(seriesTracks.get('s1')?.audio?.language).toBe('pt-BR');
  });

  it('accepts choices reported by the native player and rejects junk', () => {
    installNativeHooks();
    window.__nexusTrackChoice!(JSON.stringify({ seriesId: 'show', audio: { language: 'en' }, subtitle: { off: true } }));
    expect(seriesTracks.get('show')).toMatchObject({ audio: { language: 'en' }, subtitle: { off: true } });
    expect(receiveTrackChoice('nope')).toBe(false);
    expect(receiveTrackChoice(JSON.stringify({ seriesId: '', audio: { language: 'en' } }))).toBe(false);
    expect(receiveTrackChoice(JSON.stringify({ seriesId: 'x', audio: { language: '!!' } }))).toBe(false);
  });

  it('is sent with episode play requests', () => {
    seriesTracks.remember('show', 'audio', { language: 'es' });
    const req = buildPlayRequest([{ key: 'e1', title: 'E1', url: 'https://h/e1.mp4' }], 'e1', { live: false, series: seriesRequest('show') });
    expect(req.series).toEqual({ id: 'show', audio: { language: 'es' } });
    expect(buildPlayRequest([{ key: 'c', title: 'C', url: 'https://h/c.m3u8' }], 'c', { live: true }).series).toBeUndefined();
    expect(seriesRequest('unknown')).toEqual({ id: 'unknown' });
  });

  it('is a validated backup part', () => {
    seriesTracks.remember('a', 'audio', { language: 'en' });
    const part = backupParts().find((p) => p.id === 'seriesTracks')!;
    const data = part.export({ includeSecrets: false });
    seriesTracks.clear();
    void part.import({ ...(data as object), junk: { audio: { language: '??' } } }, { idMap: {}, mode: 'merge', parentalAuthorised: false } as never);
    expect(Object.keys(seriesTracks.all())).toEqual(['a']);
  });
});

describe('zap times', () => {
  it('records valid measurements only, bounded', () => {
    expect(zapTimes.record({ ms: 850, engine: 'web', kind: 'zap' })).toBe(true);
    expect(zapTimes.record({ ms: -5, engine: 'web', kind: 'zap' })).toBe(false);
    expect(receiveZapTime(JSON.stringify({ ms: 1200, kind: 'start' }))).toBe(true);
    expect(receiveZapTime('{}')).toBe(false);
    expect(zapTimes.get().map((z) => [z.ms, z.engine, z.kind])).toEqual([[850, 'web', 'zap'], [1200, 'native', 'start']]);
    for (let i = 0; i < 30; i++) zapTimes.record({ ms: i, engine: 'web', kind: 'zap' });
    expect(zapTimes.get()).toHaveLength(20);
    expect(JSON.parse(localStorage.getItem(ZAP_TIMES_KEY)!)).toHaveLength(20);
  });

  it('keeps how the native player opened the stream (TS / HLS) and whether the remembered address was used', () => {
    zapTimes.clear();
    expect(receiveZapTime(JSON.stringify({ ms: 900, kind: 'zap', format: 'ts', cached: true }))).toBe(true);
    expect(receiveZapTime(JSON.stringify({ ms: 2100, kind: 'start', format: 'rtmp', cached: 'yes' }))).toBe(true);
    expect(zapTimes.get().map((z) => [z.ms, z.format, z.cached])).toEqual([[900, 'ts', true], [2100, undefined, undefined]]);
  });

  it('are listed with their median in Settings → Player and can be cleared', async () => {
    zapTimes.record({ ms: 1000, engine: 'native', kind: 'zap' });
    zapTimes.record({ ms: 3000, engine: 'native', kind: 'zap' });
    zapTimes.record({ ms: 2000, engine: 'web', kind: 'start' });
    const user = userEvent.setup();
    renderApp('/settings/player');
    const section = (await screen.findByRole('heading', { name: 'Channel switching times' })).closest('section')!;
    expect(within(section).getByText(/Median channel change: 2,000 ms/)).toBeInTheDocument();
    expect(within(section).getByText(/Median first channel: 2,000 ms/)).toBeInTheDocument();
    expect(within(section).getAllByRole('listitem')).toHaveLength(3);
    await user.click(within(section).getByRole('button', { name: 'Clear measurements' }));
    expect(within(section).getByText(/No measurements yet/)).toBeInTheDocument();
  });
});

describe('auto frame rate setting', () => {
  it('is hidden unless the shell reports support', async () => {
    renderApp('/settings/player');
    await screen.findByRole('heading', { name: 'Channel switching times' });
    expect(screen.queryByRole('radiogroup', { name: 'Match frame rate' })).toBeNull();
  });

  it('is offered when supported, default off, and sent to the native player', async () => {
    window.NexusAndroid = { play: vi.fn(), version: () => 't', autoFrameRateSupported: () => true, autoFrameRateSeamless: () => true };
    const user = userEvent.setup();
    renderApp('/settings/player');
    const group = await screen.findByRole('radiogroup', { name: 'Match frame rate' });
    expect(within(group).getByRole('radio', { name: /^Off/ })).toBeChecked();
    await user.click(within(group).getByRole('radio', { name: /Only when seamless/ }));
    expect(playerPrefs.get().autoFrameRate).toBe('seamless');
  });

  it('offers only "always" before Android 11 (no seamless information)', async () => {
    window.NexusAndroid = { play: vi.fn(), version: () => 't', autoFrameRateSupported: () => true, autoFrameRateSeamless: () => false };
    renderApp('/settings/player');
    const group = await screen.findByRole('radiogroup', { name: 'Match frame rate' });
    expect(within(group).queryByRole('radio', { name: /Only when seamless/ })).toBeNull();
    expect(within(group).getByRole('radio', { name: /^Always/ })).toBeInTheDocument();
  });
});
