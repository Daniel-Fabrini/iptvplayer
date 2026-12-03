import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { FetchLike } from '@nexus/core';
import { renderApp } from './renderApp';
import { DemoRepository, SourcesRepository } from '../data/repository';
import { SourceManager } from '../sources/SourceManager';
import { runGuideJob } from '../sources/guide';

const PLAYLIST = '#EXTM3U\n#EXTINF:-1 group-title="News",One\nhttps://cdn.test/one.m3u8\n#EXTINF:-1 group-title="News",Two\nhttps://cdn.test/two.m3u8\n';
const fetch: FetchLike = async (url) => {
  if (url.includes('list.m3u')) return new Response(PLAYLIST);
  if (url.includes('two.m3u8')) return new Response('', { status: 503 });
  if (url.includes('one.m3u8')) return new Response('#EXTM3U\n#EXT-X-TARGETDURATION:6\n', { headers: { 'content-type': 'application/vnd.apple.mpegurl' } });
  return new Response('ok');
};

describe('Test my list (/sources/:id/diagnostics)', () => {
  it('runs a live checklist from the source page, explains the result and shares a redacted report', async () => {
    const user = userEvent.setup();
    const manager = new SourceManager({ fetch, parseGuide: async (j) => runGuideJob(j) });
    const s = await manager.add({ type: 'm3u-url', name: 'Mine', url: 'https://p.test/list.m3u?username=alice&password=s3cret', declaredAuthorized: true });
    const { router } = renderApp(`/sources/${s.id}`, new SourcesRepository(manager, new DemoRepository({ latency: 0, fail: false })));
    await user.click(await screen.findByRole('button', { name: 'Test my list' }));
    expect(router.state.location.pathname).toBe(`/sources/${s.id}/diagnostics`);

    await user.click(await screen.findByRole('button', { name: 'Start test' }));
    const result = await screen.findByRole('heading', { name: 'Result' }, { timeout: 5000 });
    const section = result.parentElement!;
    expect(within(section).getByText('Provider or server problem')).toBeInTheDocument();
    expect(within(section).getByText(/1 of 2 tested channels returned a server error/)).toBeInTheDocument();
    expect(screen.getByText('1 of 2 answered with a playable stream')).toBeInTheDocument();

    const preview = screen.getByLabelText('Report', { selector: 'pre' });
    expect(preview.textContent).toContain('NEXUS diagnostic report');
    expect(preview.textContent).toContain('p.test');
    expect(preview.textContent).not.toMatch(/alice|s3cret/);
    await user.click(screen.getByRole('switch', { name: 'Hide server address in the report' }));
    expect(screen.getByLabelText('Report', { selector: 'pre' }).textContent).not.toContain('p.test');

    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await user.click(screen.getByRole('button', { name: 'Share report' })); // no navigator.share in jsdom: copies
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('[OK] Server reachable'));
    expect(await screen.findByText('Report copied.')).toBeInTheDocument();
  });

  it('is linked from Settings through a source picker', async () => {
    const user = userEvent.setup();
    const manager = new SourceManager({ fetch, parseGuide: async (j) => runGuideJob(j) });
    const s = await manager.add({ type: 'm3u-url', name: 'Mine', url: 'https://p.test/list.m3u', declaredAuthorized: true });
    const { router } = renderApp('/settings', new SourcesRepository(manager, new DemoRepository({ latency: 0, fail: false })));
    await user.click(await screen.findByRole('button', { name: /Test my list/ }));
    expect(screen.queryByRole('button', { name: /NEXUS Demo/ })).not.toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: /^Mine/ }));
    expect(router.state.location.pathname).toBe(`/sources/${s.id}/diagnostics`);
  });
});
