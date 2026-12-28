import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EpgIndex, type Episode, type MediaItem } from '@nexus/core';
import { renderApp } from './renderApp';
import type { ContentRepository } from '../data/repository';
import type { SourceManager } from '../sources/SourceManager';

const POSTER = 'https://img.example/hercai-cover.jpg';

function repoWith(episodes: Episode[]): ContentRepository {
  const media: MediaItem[] = [{ id: 'xtseries:9', kind: 'series', title: 'Hercai', year: 2019, genres: ['Drama'], synopsis: '', poster: POSTER, episodes }];
  return {
    channels: async () => [], epg: async () => EpgIndex.EMPTY, media: async () => media,
    sources: { loadEpisodes: async () => episodes, list: async () => [], subscribe: () => () => {} } as unknown as SourceManager,
    subscribe: () => () => {},
  };
}

describe('Series episode rows — artwork', () => {
  it('gives all 44 rows an image (own still or the series cover) and the same layout, revealed in steps', async () => {
    // Only episodes 1–12 have their own still (the reported device case).
    const episodes: Episode[] = Array.from({ length: 44 }, (_, k) => ({
      id: `xtep:${k + 1}`, season: 1, episode: k + 1, title: `Part ${k + 1}`, durationSec: 2400, url: `http://p/${k + 1}.mp4`,
      ...(k < 12 ? { thumbnail: `https://img.example/still${k + 1}.jpg` } : {}),
    }));
    const user = userEvent.setup();
    renderApp('/series?item=xtseries%3A9', repoWith(episodes));
    const page = await screen.findByRole('article', { name: 'Hercai' });
    // A long season starts with one step of rows; the rest comes on demand (D-pad focus near the end, or the button).
    expect(await within(page).findAllByRole('button', { name: /^S1 E\d+ · Part \d+/ })).toHaveLength(24);
    await user.click(within(page).getByRole('button', { name: 'Show 20 more episodes' }));
    const rows = within(page).getAllByRole('button', { name: /^S1 E\d+ · Part \d+/ });
    expect(rows).toHaveLength(44);
    rows.forEach((row, i) => {
      const img = row.querySelector('.series-ep__media img.nx-art__img') as HTMLImageElement | null;
      expect(img, `row ${i + 1}`).not.toBeNull();
      expect(img!.getAttribute('src')).toBe(i < 12 ? `https://img.example/still${i + 1}.jpg` : POSTER);
      expect(row.querySelector('.series-ep__title')?.textContent).toBe(`E${i + 1} · Part ${i + 1}`);
      expect([...row.children].map((c) => c.tagName.toLowerCase() + '.' + (c.getAttribute('class') ?? '').split(' ')[0])).toEqual(['span.series-ep__media', 'span.series-ep__text']);
    });
  });

  it('falls back to the series cover (dimmed) when an own still fails', async () => {
    const episodes: Episode[] = [{ id: 'xtep:1', season: 1, episode: 1, title: 'Broken', durationSec: 0, url: 'http://p/1.mp4', thumbnail: 'https://img.example/404.jpg' }];
    renderApp('/series?item=xtseries%3A9', repoWith(episodes));
    const page = await screen.findByRole('article', { name: 'Hercai' });
    const row = await within(page).findByRole('button', { name: /^S1 E1 · Broken/ });
    fireEvent.error(row.querySelector('img.nx-art__img')!);
    const img = row.querySelector('img.nx-art__img') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe(POSTER);
    expect(img.hidden).toBe(false);
    expect(row.querySelector('.nx-art--fallback')).not.toBeNull();
  });
});
