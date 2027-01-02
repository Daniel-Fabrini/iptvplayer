import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EpgIndex, type MediaItem } from '@nexus/core';
import { renderApp } from '../test/renderApp';
import type { ContentRepository } from '../data/repository';
import type { NexusAndroidBridge } from '../native/bridge';
import { onlineSubtitleChoices } from '../state/onlineSubtitles';

/**
 * Online subtitles in the web player: the bridge (the shell, which holds the OpenSubtitles key) is mocked here; the
 * page's protocol code (native/subtitles.ts) runs for real against it.
 */
const fake = vi.hoisted(() => ({
  available: false,
  searches: [] as { params: Record<string, string>; languages: string[] }[],
  downloads: [] as number[],
  results: [
    { fileId: 11, language: 'en', release: 'Matrix.1999.EN', downloads: 900, hearingImpaired: false, machineTranslated: false },
    { fileId: 22, language: 'pt-br', release: 'Matrix.1999.1080p', downloads: 50, hearingImpaired: false, machineTranslated: false },
  ],
  srt: '1\n00:00:01,000 --> 00:00:02,500\nOlá\n',
}));

vi.mock('../native/subtitles', async (importOriginal) => {
  const real = await importOriginal<typeof import('../native/subtitles')>();
  const answer = (o: unknown) => setTimeout(() => real.receiveSubtitlesResult(JSON.stringify(o)), 0);
  const bridge: NexusAndroidBridge = {
    play: () => false, version: () => 'test',
    subtitlesAvailable: () => true,
    subtitlesSearch: (json) => {
      const { id, params, languages } = JSON.parse(json);
      fake.searches.push({ params, languages });
      answer({ id, ok: true, results: fake.results });
      return true;
    },
    subtitlesDownload: (json) => {
      const { id, fileId } = JSON.parse(json);
      fake.downloads.push(fileId);
      answer({ id, ok: true, file: { text: fake.srt, format: 'srt' } });
      return true;
    },
  };
  return {
    ...real,
    // With an explicit bridge (the native request): the real check. Without one (the web player): the fake shell.
    onlineSubtitlesAvailable: (b?: NexusAndroidBridge) => (b ? real.onlineSubtitlesAvailable(b) : fake.available && real.onlineSubtitlesAvailable(bridge)),
    searchOnlineSubtitles: (s: Parameters<typeof real.searchOnlineSubtitles>[0]) => real.searchOnlineSubtitles(s, bridge),
    downloadOnlineSubtitle: (fileId: number, o?: { incognito?: boolean }) => real.downloadOnlineSubtitle(fileId, o, bridge),
  };
});

const MOVIE: MediaItem = {
  id: 'xtvod:1', kind: 'movie', title: 'Matrix (Legendado)', year: 1999, genres: ['Action'], synopsis: '', url: 'https://example.test/m.mp4', tmdbId: '603',
};
const SERIES: MediaItem = {
  id: 'xtseries:1', kind: 'series', title: 'Série X [DUB]', year: 2020, genres: ['Drama'], synopsis: '',
  episodes: [
    { id: 'xtep:1', season: 1, episode: 1, title: 'S01E01', durationSec: 0, url: 'https://example.test/e1.mp4' },
    { id: 'xtep:2', season: 1, episode: 2, title: 'The second one', durationSec: 0, url: 'https://example.test/e2.mp4' },
  ],
};
const repo = (): ContentRepository => ({ channels: async () => [], epg: async () => new EpgIndex([]), media: async () => [MOVIE, SERIES] });

let created: Blob[] = [];
beforeEach(() => {
  fake.available = false; fake.searches = []; fake.downloads = []; created = [];
  URL.createObjectURL = vi.fn((b: Blob | MediaSource) => { created.push(b as Blob); return `blob:mock/${created.length}`; });
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => { delete window.NexusAndroid; onlineSubtitleChoices.clear(); });

/** jsdom's Blob has no text(). */
const readBlob = (b: Blob) => new Promise<string>((resolve) => { const r = new FileReader(); r.onload = () => resolve(String(r.result)); r.readAsText(b); });

async function openMovie() {
  renderApp(`/player/movie/${encodeURIComponent(MOVIE.id)}`, repo());
  await screen.findByLabelText('Matrix video');
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

describe('player title of a language version', () => {
  it('shows the clean title with the version label under it', async () => {
    await openMovie();
    expect(document.querySelector('.player__title')).toHaveTextContent(/^Matrix$/);
    expect(document.querySelector('.player__subtitle')).toHaveTextContent('Subtitled · 1999 · Action');
  });
});

describe('web player: online subtitles', () => {
  it('offers no online search without the capability', async () => {
    const user = userEvent.setup();
    await openMovie();
    await user.click(screen.getByRole('button', { name: 'Playback settings' }));
    const sheet = await screen.findByRole('dialog', { name: 'Playback settings' });
    expect(within(sheet).getByText('Subtitles')).toBeInTheDocument();
    expect(within(sheet).queryByRole('button', { name: 'Search subtitles online' })).toBeNull();
  });

  it('with the capability, searches through the bridge and adds the picked subtitle as a WebVTT <track>', async () => {
    fake.available = true;
    const user = userEvent.setup();
    await openMovie();
    await user.click(screen.getByRole('button', { name: 'Playback settings' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Playback settings' })).getByRole('button', { name: 'Search subtitles online' }));

    const sheet = await screen.findByRole('dialog', { name: 'Online subtitles' });
    expect(within(sheet).getByText('via OpenSubtitles.com')).toBeInTheDocument();
    // Ranked in the viewer's language order (app in English: en first), each row "language · release" and downloads.
    const options = await within(sheet).findAllByRole('radio');
    expect(options.map((o) => o.textContent)).toEqual(['English · Matrix.1999.EN900 downloads', 'Portuguese (BR) · Matrix.1999.1080p50 downloads']);
    expect(fake.searches).toEqual([{ params: { tmdb_id: '603', type: 'movie' }, languages: ['en', 'pt-br', 'pt-pt', 'es'] }]);

    await user.click(options[1]!);
    await waitFor(() => expect(document.querySelector('video track')).not.toBeNull());
    const track = document.querySelector('video track')!;
    expect(track.getAttribute('src')).toBe('blob:mock/1');
    expect(track.getAttribute('srclang')).toBe('pt-br');
    expect(track.getAttribute('label')).toBe('Portuguese (BR) · OpenSubtitles.com');
    expect(fake.downloads).toEqual([22]);
    expect(await readBlob(created[0]!)).toBe('WEBVTT\n\n00:00:01.000 --> 00:00:02.500\nOlá\n');
    expect(await screen.findByRole('alert')).toHaveTextContent('Subtitle added: Portuguese (BR)');
  });
});

describe('native player request', () => {
  it('carries the clean title, the version label and, with the capability, the subtitle search per episode', async () => {
    onlineSubtitleChoices.remember('xtep:2', { fileId: 77, language: 'pt-br', release: 'X.S01E02', format: 'srt' });
    const play = vi.fn((_request: string) => true);
    window.NexusAndroid = { play, version: () => 'test', subtitlesAvailable: () => true };
    renderApp(`/player/episode/${encodeURIComponent('xtep:1')}`, repo());
    await waitFor(() => expect(play).toHaveBeenCalledTimes(1));
    const req = JSON.parse(play.mock.calls[0]![0]);
    expect(req.items.map((i: { title: string }) => i.title)).toEqual(['Série X · S1 · E1', 'Série X · S1 · E2 — The second one']);
    expect(req.items[0].detail).toBe('Dubbed');
    expect(req.items[0].subtitleSearch).toEqual({
      params: { query: 'série x', season_number: '1', episode_number: '1', type: 'episode' }, languages: ['en', 'pt-br', 'pt-pt', 'es'],
    });
    expect(req.items[1].subtitleSearch.chosen).toEqual({ fileId: 77, language: 'pt-br', release: 'X.S01E02', format: 'srt' });
  });

  it('sends no subtitle search when the shell has no OpenSubtitles key', async () => {
    const play = vi.fn((_request: string) => true);
    window.NexusAndroid = { play, version: () => 'test', subtitlesAvailable: () => false };
    renderApp(`/player/movie/${encodeURIComponent(MOVIE.id)}`, repo());
    await waitFor(() => expect(play).toHaveBeenCalledTimes(1));
    const item = JSON.parse(play.mock.calls[0]![0]).items[0];
    expect(item).toMatchObject({ title: 'Matrix', detail: 'Subtitled' });
    expect(item.subtitleSearch).toBeUndefined();
  });
});
