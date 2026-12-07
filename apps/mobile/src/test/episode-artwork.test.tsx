import { fireEvent, screen, within } from '@testing-library/react';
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
  it('gives all 44 rows an image (own still or the series cover) and the same layout', async () => {
    // Only episodes 1–12 have their own still (the reported device case).
    const episodes: Episode[] = Array.from({ length: 44 }, (_, k) => ({
      id: `xtep:${k + 1}`, season: 1, episode: k + 1, title: `Ep ${k + 1}`, durationSec: 2400, url: `http://p/${k + 1}.mp4`,
      ...(k < 12 ? { thumbnail: `https://img.example/still${k + 1}.jpg` } : {}),
    }));
    renderApp('/series?item=xtseries%3A9', repoWith(episodes));
    const sheet = await screen.findByRole('dialog', { name: 'Hercai' });
    const rows = await within(sheet).findAllByRole('button', { name: /^\d+\. Ep \d+/ });
    expect(rows).toHaveLength(44);
    rows.forEach((row, i) => {
      const img = row.querySelector('.episode__media img.nx-art__img') as HTMLImageElement | null;
      expect(img, `row ${i + 1}`).not.toBeNull();
      expect(img!.getAttribute('src')).toBe(i < 12 ? `https://img.example/still${i + 1}.jpg` : POSTER);
      expect(row.querySelector('.episode__badge')?.textContent).toBe(String(i + 1));
      expect(row.querySelector('.episode__num')).toBeNull();
      expect([...row.children].map((c) => c.tagName.toLowerCase() + '.' + (c.getAttribute('class') ?? '').split(' ')[0])).toEqual(['span.episode__media', 'span.episode__text', expect.stringMatching(/^svg/)]);
    });
  });

  it('falls back to the series cover (dimmed) when an own still fails', async () => {
    const episodes: Episode[] = [{ id: 'xtep:1', season: 1, episode: 1, title: 'Broken', durationSec: 0, url: 'http://p/1.mp4', thumbnail: 'https://img.example/404.jpg' }];
    renderApp('/series?item=xtseries%3A9', repoWith(episodes));
    const sheet = await screen.findByRole('dialog', { name: 'Hercai' });
    const row = await within(sheet).findByRole('button', { name: /^1\. Broken/ });
    fireEvent.error(row.querySelector('img.nx-art__img')!);
    const img = row.querySelector('img.nx-art__img') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe(POSTER);
    expect(img.hidden).toBe(false);
    expect(row.querySelector('.nx-art--fallback')).not.toBeNull();
  });
});
