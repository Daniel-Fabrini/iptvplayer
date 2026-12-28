import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EpgIndex, type Channel, type MediaItem, type SourceRecord } from '@nexus/core';
import { renderApp } from './renderApp';
import type { ContentRepository } from '../data/repository';
import type { SourceManager } from '../sources/SourceManager';
import { buildIndex, searchIndex } from '../layout/tvSearchIndex';

const source = { id: 'src1', name: 'src1', type: 'xtream', enabled: true, status: 'ok', authorization: { level: 'declared' }, createdAt: 0, channelCount: 0 } as unknown as SourceRecord;
const ch = (key: string, name: string, extra: Partial<Channel> = {}): Channel => ({ key, name, epgId: '', group: 'G', url: `https://x/${key}`, sourceId: 'src1', ...extra });
const mv = (id: string, title: string, kind: MediaItem['kind'] = 'movie'): MediaItem =>
  ({ id, kind, title, year: 2020, genres: ['Drama'], synopsis: '', url: kind === 'movie' ? `https://x/${id}.mp4` : undefined, episodes: kind === 'series' ? [] : undefined, sourceId: 'src1' });
const repo = (): ContentRepository => ({
  channels: async () => [ch('c1', 'Star Channel'), ch('c2', 'Notícias 24'), ch('c3', 'Star Hot', { category: 'adult' }), ch('c4', 'Sport TV')],
  epg: async () => EpgIndex.EMPTY,
  media: async () => [mv('m1', 'Star Wars'), mv('m2', 'Alien'), mv('s1', 'Stargate', 'series')],
  sources: { list: async () => [source], subscribe: () => () => {} } as unknown as SourceManager,
});
const focusedKb = () => (document.activeElement as HTMLElement | null)?.dataset.kb;
const focusedRes = () => (document.activeElement as HTMLElement | null)?.dataset.res;

describe('TV search: in-app keyboard on the left, live results on the right', () => {
  const mm = window.matchMedia;
  /** The TV layout, where the search screen (Module 7) shows its on-screen keyboard. */
  const tvLayout = () => {
    window.matchMedia = ((q: string) => ({ matches: /min-width: 760px|pointer: none/.test(q), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as typeof window.matchMedia;
  };
  beforeEach(() => { window.NexusAndroid = { play: () => true, version: () => 'test' }; });
  afterEach(() => { delete window.NexusAndroid; window.matchMedia = mm; });

  async function openSearch(path: string) {
    const user = userEvent.setup();
    const r = renderApp(path, repo());
    // Home has no search of its own: the header's (global) search; the other screens' own search button.
    const button = await screen.findByRole('button', { name: path === '/home' ? 'Open search' : 'Search' });
    button.focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(focusedKb()).toBe('a'));
    return { user, button, ...r };
  }
  const type = async (user: ReturnType<typeof userEvent.setup>, text: string) => {
    for (const c of text) { (document.querySelector<HTMLElement>(`[data-kb="${c}"]`))!.focus(); await user.keyboard('{Enter}'); }
  };

  it('Home (header → search screen, Module 7): typing on the keys updates mixed results; the field is locked until OK', async () => {
    tvLayout();
    const { user } = await openSearch('/home');
    const field = screen.getByRole('searchbox', { name: 'Search' });
    await type(user, 'star');
    expect(field).toHaveValue('star');
    const results = await screen.findByRole('region', { name: 'Channels' }, { timeout: 3000 });
    expect(within(results).getByRole('button', { name: /Star Channel/ })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Films' })).toHaveTextContent('Star Wars');
    expect(screen.getByRole('region', { name: 'Series' })).toHaveTextContent('Stargate');
    // Parental: the adult channel never appears.
    expect(screen.queryByText('Star Hot')).toBeNull();
    // Accent-insensitive, and physical keys type too.
    await user.click(document.querySelector<HTMLElement>('[data-kb="clear"]')!);
    await user.keyboard('noticias');
    expect(await screen.findByRole('button', { name: /Notícias 24/ }, { timeout: 3000 })).toBeInTheDocument();
    await user.keyboard('zzz');
    expect(await screen.findByText(/Nothing found/, {}, { timeout: 3000 })).toBeInTheDocument();
    // Reached with the remote, the field stays read-only (no system keyboard) until OK.
    document.querySelector<HTMLElement>('[data-kb="c"]')!.focus();
    await user.keyboard('{ArrowUp}');
    expect(document.activeElement).toBe(field);
    expect(field).toHaveAttribute('readonly');
  });

  it('Right from the last key column enters the results; Left from the first column returns to that key; OK opens', async () => {
    const { user, router } = await openSearch('/cinema');
    await user.keyboard('star');
    await screen.findByRole('button', { name: 'Star Wars' });
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Alien' })).toBeNull()); // debounced results settled
    document.querySelector<HTMLElement>('[data-kb="a"]')!.focus();
    for (let i = 0; i < 5; i++) await user.keyboard('{ArrowRight}');
    expect(focusedKb()).toBe('f');
    await user.keyboard('{ArrowRight}');
    expect(focusedRes()).toBe('0:0');
    await user.keyboard('{ArrowLeft}');
    expect(focusedKb()).toBe('f');
    await user.keyboard('{ArrowDown}');
    expect(focusedKb()).toBe('l');
    await user.keyboard('{ArrowRight}{Enter}');
    await waitFor(() => expect(router.state.location.search).toBe('?item=m1'));
  });

  it('Back closes it, focus returns to the Search button, and it starts empty next time', async () => {
    const { user, button } = await openSearch('/live');
    await user.keyboard('sport');
    const dlg = screen.getByRole('dialog', { name: 'Search channels' });
    expect(await within(dlg).findByRole('button', { name: /Sport TV/ })).toBeInTheDocument();
    expect(within(dlg).queryByRole('region', { name: 'Films' })).toBeNull(); // Live TV: channels only
    dlg.dispatchEvent(new Event('cancel', { cancelable: true }));
    await waitFor(() => expect(document.activeElement).toBe(button));
    button.focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(focusedKb()).toBe('a'));
    expect(screen.getByTestId('tvs-query')).not.toHaveTextContent('sport');
    expect(localStorage.getItem('nexus.search') ?? '').not.toContain('sport');
  });

  it('the header search is global on every screen: on Live it finds channels, films and series, grouped', async () => {
    tvLayout();
    const user = userEvent.setup();
    renderApp('/live', repo());
    const header = await screen.findByRole('button', { name: 'Open search' });
    header.focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(focusedKb()).toBe('a'));
    await user.keyboard('star');
    const groups = await screen.findAllByRole('region', { name: /^(Channels|Films|Series)$/ }, { timeout: 3000 });
    expect(groups.map((g) => g.getAttribute('aria-label'))).toEqual(['Channels', 'Films', 'Series']);
    expect(within(groups[0]!).getByRole('button', { name: /Star Channel/ })).toBeInTheDocument();
    expect(within(groups[1]!).getByRole('button', { name: /^Star Wars/ })).toBeInTheDocument();
    expect(within(groups[2]!).getByRole('button', { name: /^Stargate/ })).toBeInTheDocument();
    expect(screen.queryByText('Star Hot')).toBeNull(); // parental rules apply
  });
});

describe('TV search index', () => {
  it('folds accents/case once and ranks prefix matches first, fast on 50k items', () => {
    const items = Array.from({ length: 50_000 }, (_, i) => `Canal ${i}`).concat(['Ação Total', 'Mais Ação']);
    const idx = buildIndex(items, (x) => x);
    expect(searchIndex(idx, 'acao', 10).items).toEqual(['Ação Total', 'Mais Ação']);
    const t0 = performance.now();
    for (let i = 0; i < 10; i++) searchIndex(idx, 'canal 4', 60);
    expect((performance.now() - t0) / 10).toBeLessThan(50);
  });
});
