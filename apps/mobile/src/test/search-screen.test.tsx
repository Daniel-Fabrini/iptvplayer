import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EpgIndex, type Channel, type MediaItem, type SourceRecord } from '@nexus/core';
import { renderApp } from './renderApp';
import type { ContentRepository } from '../data/repository';
import type { SourceManager } from '../sources/SourceManager';
import { RECENT_SEARCHES_KEY, recentSearches } from '../state/recentSearches';
import { _resetProfiles, parental, saveProfile, setChannelLocked, setParentalPin, switchProfile } from '../state/parentalPin';
import { setIncognito } from '../state/incognito';
import { handleSystemBack } from '../native/bridge';

/** Module 7 — "Pesquisa": the search screen (phone and TV), recent searches per profile, parental rules, incognito. */
const source = { id: 'src1', name: 'src1', type: 'xtream', enabled: true, status: 'ok', authorization: { level: 'declared' }, createdAt: 0, channelCount: 0 } as unknown as SourceRecord;
const ch = (key: string, name: string, extra: Partial<Channel> = {}): Channel => ({ key, name, epgId: key, group: 'Entertainment', url: `https://x/${key}`, sourceId: 'src1', ...extra });
const mv = (id: string, title: string, extra: Partial<MediaItem> = {}): MediaItem =>
  ({ id, kind: 'movie', title, year: 2020, genres: ['Drama'], synopsis: '', url: `https://x/${id}.mp4`, sourceId: 'src1', ...extra });
const sr = (id: string, title: string, extra: Partial<MediaItem> = {}): MediaItem => mv(id, title, { kind: 'series', url: undefined, episodes: [], ...extra });
const now = Date.now();
const repo = (): ContentRepository => ({
  channels: async () => [
    ch('c1', 'Star Channel'), ch('c2', 'Star News', { group: 'News', category: 'news' }), ch('c3', 'Star Hot', { category: 'adult' }), ch('c4', 'Star Locked'), ch('c5', 'Sport TV'),
  ],
  epg: async () => new EpgIndex([{ channelId: 'c1', title: 'Starlight Show', start: now - 600_000, stop: now + 1_800_000 }]),
  media: async () => [
    mv('m1', 'Star Wars'), mv('m2', 'Star Planet', { genres: ['Documentary'] }), mv('m3', 'Alien'),
    sr('s1', 'Stargate', { credits: 'Ana Ribeiro, Rui Mendes' }), sr('s2', 'Harbour Lights', { credits: 'Ana Ribeiro' }),
  ],
  sources: { list: async () => [source], subscribe: () => () => {} } as unknown as SourceManager,
});
const PIN = '482916';

async function openSearch(path = '/home') {
  const user = userEvent.setup();
  const r = renderApp(path, repo());
  await user.click(await screen.findByRole('button', { name: 'Open search' }));
  await waitFor(() => expect(r.router.state.location.pathname).toBe('/search'));
  return { user, ...r };
}

beforeEach(() => { _resetProfiles(); setChannelLocked('c4', true); });

describe('search screen (phone)', () => {
  it('the header opens it; results are grouped per kind with chips; parental rules apply; OK opens the title', async () => {
    const { user, router } = await openSearch();
    const box = screen.getByRole('searchbox', { name: 'Search' });
    await user.type(box, 'star');
    const channels = await screen.findByRole('region', { name: 'Channels' }, { timeout: 3000 });
    expect(within(channels).getByRole('button', { name: /Star Channel/ })).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Films' })).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([expect.stringMatching(/^Star Wars/), expect.stringMatching(/^Star Planet/)]);
    expect(within(screen.getByRole('region', { name: 'Series' })).getByRole('button', { name: /Stargate/ })).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Programmes' })).getByRole('button', { name: /Starlight Show/ })).toBeInTheDocument();
    // Adult channels (until unlocked) and channels locked with the PIN never appear, as on Home.
    expect(screen.queryByText('Star Hot')).toBeNull();
    expect(screen.queryByText('Star Locked')).toBeNull();
    const chips = screen.getByRole('group', { name: 'Result categories' });
    expect(within(chips).getAllByRole('button').map((b) => b.textContent)).toEqual(['All6', 'Channels2', 'Films2', 'Series1', 'Programmes1']);
    await user.click(within(screen.getByRole('region', { name: 'Films' })).getByRole('button', { name: /^Star Wars/ }));
    await waitFor(() => expect(router.state.location.pathname + router.state.location.search).toBe('/cinema?item=m1'));
    expect(recentSearches('main')).toEqual(['star']);
    // Back: the query is still there.
    await act(() => router.navigate(-1));
    await waitFor(() => expect(screen.getByRole('searchbox', { name: 'Search' })).toHaveValue('star'));
  });

  it('a category chip shows that kind only; nothing found explains what to try', async () => {
    const { user } = await openSearch();
    await user.type(screen.getByRole('searchbox', { name: 'Search' }), 'star');
    await user.click(within(await screen.findByRole('group', { name: 'Result categories' }, { timeout: 3000 })).getByRole('button', { name: /^Films/ }));
    expect(await screen.findByText('2 results')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Channels' })).toBeNull();
    await user.clear(screen.getByRole('searchbox', { name: 'Search' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search' }), 'zzqx');
    expect(await screen.findByText('Nothing found for “zzqx”', {}, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.getByText(/Check the spelling/)).toBeInTheDocument();
  });

  it('people: names the provider credits; a person opens their titles; Back returns to the results', async () => {
    const { user, router } = await openSearch();
    await user.type(screen.getByRole('searchbox', { name: 'Search' }), 'ribeiro');
    const people = await screen.findByRole('region', { name: 'People' }, { timeout: 3000 });
    await user.click(within(people).getByRole('button', { name: /Ana Ribeiro, 2 titles/ }));
    expect(await screen.findByRole('heading', { name: 'Titles with Ana Ribeiro' })).toBeInTheDocument();
    const series = screen.getByRole('region', { name: 'Series' });
    expect(within(series).getAllByRole('button').map((b) => b.getAttribute('aria-label')?.split(',')[0])).toEqual(['Stargate', 'Harbour Lights']);
    await act(() => router.navigate(-1));
    expect(await screen.findByRole('region', { name: 'People' })).toBeInTheDocument();
  });

  it('nothing typed: the profile\'s recent searches (newest first) and categories to browse; clearing asks first and clears this profile only', async () => {
    await setParentalPin(PIN);
    const kid = saveProfile({ name: 'Kids', kind: 'child', blockedGroups: [], blockedCategories: [], blockedChannels: [] });
    localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify({ version: 1, byProfile: { main: ['alien', 'star'], [kid.id]: ['cartoons'] } }));
    const { reloadRecentSearches } = await import('../state/recentSearches');
    reloadRecentSearches();
    const { user } = await openSearch();
    const chips = await screen.findAllByRole('button', { name: /^Search again:/ });
    expect(chips.map((b) => b.textContent)).toEqual(['alien', 'star']);
    expect(screen.queryByText('cartoons')).toBeNull(); // another profile's
    expect(await screen.findByRole('list', { name: 'Film genres' })).toBeInTheDocument();
    await user.click(chips[0]!);
    expect(await screen.findByRole('region', { name: 'Films' }, { timeout: 3000 })).toHaveTextContent('Alien');
    await user.clear(screen.getByRole('searchbox', { name: 'Search' }));
    await user.click(await screen.findByRole('button', { name: 'Clear recent searches' }));
    const dialog = await screen.findByRole('dialog', { name: 'Clear recent searches' });
    expect(dialog).toHaveTextContent('Clear the recent searches of Main (adult)? Other profiles keep theirs.');
    await user.click(within(dialog).getByRole('button', { name: 'Clear' }));
    await waitFor(() => expect(screen.queryAllByRole('button', { name: /^Search again:/ })).toHaveLength(0));
    expect(recentSearches(kid.id)).toEqual(['cartoons']);
  });

  it('a child profile only finds what it may see, right after switching from the adult profile; nothing typed carries over', async () => {
    await setParentalPin(PIN);
    const kid = saveProfile({ name: 'Kids', kind: 'child', blockedGroups: [], blockedCategories: ['news', 'documentary'], blockedChannels: [] });
    const { user } = await openSearch();
    await user.type(screen.getByRole('searchbox', { name: 'Search' }), 'star');
    expect(await screen.findByRole('region', { name: 'Films' }, { timeout: 3000 })).toHaveTextContent('Star Planet');
    await act(async () => { await switchProfile(kid.id); });
    await waitFor(() => expect(parental().profile.kind).toBe('child'));
    await waitFor(() => expect(screen.getByRole('searchbox', { name: 'Search' })).toHaveValue('')); // reset for the new profile
    await user.type(screen.getByRole('searchbox', { name: 'Search' }), 'star');
    const films = await screen.findByRole('region', { name: 'Films' }, { timeout: 3000 });
    expect(films).toHaveTextContent('Star Wars');
    expect(screen.queryByText('Star Planet')).toBeNull(); // documentary: blocked
    expect(screen.queryByText('Star News')).toBeNull(); // news channel: blocked
    expect(screen.queryByText('Star Hot')).toBeNull();
    expect(screen.getByText(/Results for Kids: titles and channels blocked in this profile never appear/)).toBeInTheDocument();
  });

  it('incognito: opening a result saves no recent search, and the screen says so', async () => {
    setIncognito(true);
    const { user, router } = await openSearch();
    expect(await screen.findByText('Incognito mode is on: searches are not saved.')).toBeInTheDocument();
    await user.type(screen.getByRole('searchbox', { name: 'Search' }), 'alien');
    await user.click(within(await screen.findByRole('region', { name: 'Films' }, { timeout: 3000 })).getByRole('button', { name: /^Alien/ }));
    await waitFor(() => expect(router.state.location.search).toBe('?item=m3'));
    expect(recentSearches('main')).toEqual([]);
    expect(localStorage.getItem(RECENT_SEARCHES_KEY)).toBeNull();
  });

  it('nothing to search yet (no list): says so and offers to add one', async () => {
    const empty = { channels: async () => [], epg: async () => EpgIndex.EMPTY, media: async () => [],
      sources: { list: async () => [], subscribe: () => () => {} } as unknown as SourceManager } as ContentRepository;
    const user = userEvent.setup();
    const { router } = renderApp('/search', empty);
    expect(await screen.findByText('Nothing to search yet')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add playlist' }));
    expect(router.state.location.pathname).toBe('/sources/new');
  });
});

describe('search screen (TV, remote)', () => {
  let mm: typeof window.matchMedia;
  beforeEach(() => {
    window.NexusAndroid = { play: () => true, version: () => 'test' };
    mm = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: /min-width: 760px|pointer: none/.test(q), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as typeof window.matchMedia;
  });
  afterEach(() => { delete window.NexusAndroid; window.matchMedia = mm; });
  const focusedKb = () => (document.activeElement as HTMLElement | null)?.dataset.kb;

  it('opens on the on-screen keyboard; OK types; the remote\'s digits / a keyboard type too; Back from the results returns to the key', async () => {
    const user = userEvent.setup();
    const { router } = renderApp('/home', repo());
    const button = await screen.findByRole('button', { name: 'Open search' });
    button.focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(focusedKb()).toBe('a'));
    expect(screen.getByRole('group', { name: 'On-screen keyboard' })).toBeInTheDocument();
    for (const c of 'sta') { document.querySelector<HTMLElement>(`[data-kb="${c}"]`)!.focus(); await user.keyboard('{Enter}'); }
    await user.keyboard('r'); // a hardware key while focus is on the keyboard
    expect(screen.getByRole('searchbox', { name: 'Search' })).toHaveValue('star');
    document.querySelector<HTMLElement>('[data-kb="del"]')!.focus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('searchbox', { name: 'Search' })).toHaveValue('sta');
    document.querySelector<HTMLElement>('[data-kb="r"]')!.focus();
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('region', { name: 'Channels' }, { timeout: 3000 })).toBeInTheDocument();
    // Up / Down keep the column; Right past the last column enters the results.
    await user.keyboard('{ArrowUp}');
    expect(focusedKb()).toBe('l');
    for (let i = 0; i < 2; i++) await user.keyboard('{ArrowRight}');
    expect(focusedKb()).toBeUndefined();
    expect(document.activeElement!.closest('.search-main')).toBeTruthy();
    // Back (Android): from the results to the key used last; Escape likewise.
    expect(handleSystemBack()).toBe(true);
    expect(focusedKb()).toBe('l');
    // Up from the keyboard's top row: the search field (OK there opens the system keyboard / voice).
    document.querySelector<HTMLElement>('[data-kb="c"]')!.focus();
    await user.keyboard('{ArrowUp}');
    expect(document.activeElement).toBe(screen.getByRole('searchbox', { name: 'Search' }));
    // Escape from the keyboard leaves; focus returns to the header's search button.
    document.querySelector<HTMLElement>('[data-kb="c"]')!.focus();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(router.state.location.pathname).toBe('/home'));
    await waitFor(() => expect(document.activeElement).toBe(button));
  });
});
