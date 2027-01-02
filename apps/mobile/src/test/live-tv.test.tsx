import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { renderApp } from './renderApp';
import { tvUnit } from '../screens/LiveTv';

/**
 * Live TV on a TV (Module 2): wide landscape + remote (`pointer: none`). jsdom applies no CSS, so this checks
 * what is rendered and wired: toolbar, categories with counts, one focus stop per row, the preview hero with
 * real guide data, and the sheets the hero / rows open.
 */
describe('Live TV on a TV (split layout)', () => {
  const original = window.matchMedia;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 5, 15, 12, 10, 0));
    window.matchMedia = ((q: string) => ({ matches: q.includes('min-width: 760px') || q.includes('pointer: none'), media: q, addEventListener() {}, removeEventListener() {}, onchange: null, addListener() {}, removeListener() {}, dispatchEvent: () => false })) as typeof window.matchMedia;
  });
  afterEach(() => { window.matchMedia = original; vi.useRealTimers(); });

  it('rows are one focus stop each (no star / guide buttons), the first row is the primary control, and the hero shows the first channel', async () => {
    renderApp('/live');
    const list = await screen.findByRole('list', { name: 'Channels' });
    const rows = within(list).getAllByRole('button', { name: /, now: / });
    expect(rows.length).toBeGreaterThan(5);
    expect(within(list).queryByRole('button', { name: /to favorites$/ })).toBeNull();
    expect(within(list).queryByRole('button', { name: /^Guide for/ })).toBeNull();
    expect(rows[0]!.hasAttribute('data-nav-primary')).toBe(true);
    const hero = screen.getByRole('region', { name: 'Channel preview' });
    expect(hero.closest('[data-nav-zone="aside"]')).not.toBeNull();
    expect(within(hero).getByText('Aurora News')).toBeInTheDocument();
    expect(within(hero).getByRole('heading', { level: 2 })).toBeInTheDocument();
    expect(within(hero).getByRole('button', { name: 'Watch now' })).toHaveAttribute('data-nav-entry-target');
    expect(within(hero).getAllByRole('button', { name: /^(Up next|Later), / })).toHaveLength(2);
  });

  it('focusing a row selects it: the hero follows and the row keeps a selected mark', async () => {
    renderApp('/live');
    const list = await screen.findByRole('list', { name: 'Channels' });
    const second = within(list).getAllByRole('button', { name: /, now: / })[1]!;
    act(() => { second.focus(); });
    const hero = screen.getByRole('region', { name: 'Channel preview' });
    await waitFor(() => expect(within(hero).getByText('Meridian 24')).toBeInTheDocument());
    expect(second.closest('.live-row')!.className).toContain('is-selected');
  });

  it('categories: fixed entries with counts, then categories; the toolbar has search, country, TV guide, reminders and filters', async () => {
    renderApp('/live');
    const rail = await screen.findByRole('complementary', { name: 'Categories' });
    const all = within(rail).getByRole('button', { name: 'All' });
    expect(all).toHaveAttribute('aria-pressed', 'true');
    expect(all.querySelector('.nx-rail-item__count')?.textContent).toMatch(/^\d+$/);
    expect(within(rail).getByRole('button', { name: 'Favorites' })).toBeInTheDocument();
    expect(within(rail).getByRole('button', { name: 'Recent' })).toBeInTheDocument();
    expect(within(rail).getByRole('button', { name: 'News' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Search' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'TV Guide' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reminders' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Filters' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Live TV' })).toBeInTheDocument();
  });

  it('the hero actions open the channel guide, the options sheet and a programme\'s details (with Remind me)', async () => {
    renderApp('/live');
    const hero = await screen.findByRole('region', { name: 'Channel preview' });
    fireEvent.click(within(hero).getByRole('button', { name: 'Guide for Aurora News' }));
    expect(await screen.findByRole('dialog', { name: /Guide · Aurora News/ })).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('dialog', { name: /Guide · Aurora News/ })).getByRole('button', { name: 'Close' }));
    fireEvent.click(within(hero).getByRole('button', { name: 'More options for Aurora News' }));
    const options = await screen.findByRole('dialog', { name: 'Aurora News' });
    expect(within(options).getByRole('button', { name: 'Watch now' })).toBeInTheDocument();
    expect(within(options).getByRole('button', { name: 'Add to favourites' })).toBeInTheDocument();
    expect(within(options).getByRole('button', { name: 'Channel guide' })).toBeInTheDocument();
    expect(within(options).getByRole('button', { name: 'Add to a group' })).toBeInTheDocument();
    expect(within(options).getByRole('button', { name: 'Protect channel' })).toBeInTheDocument();
    fireEvent.click(within(options).getByRole('button', { name: 'Add to favourites' }));
    expect(JSON.parse(localStorage.getItem('nexus.library.v1')!).favoriteChannels).toContain('demo:aurora-news');
    fireEvent.click(within(options).getByRole('button', { name: 'Close' }));
    fireEvent.click(within(hero).getAllByRole('button', { name: /^Up next, / })[0]!);
    const details = await screen.findByRole('dialog', { name: /./ });
    expect(within(details).getByRole('button', { name: /Remind me/ })).toBeInTheDocument();
  });

  it('the TV layout scales with the screen (960×540 design size, 2× at 1920×1080, clamped)', () => {
    expect(tvUnit(960, 540)).toBe(1);
    expect(tvUnit(1920, 1080)).toBe(2);
    expect(tvUnit(1280, 720)).toBeCloseTo(1.333, 2);
    expect(tvUnit(1600, 600)).toBeCloseTo(600 / 540, 3); // the shorter side decides
    expect(tvUnit(4000, 4000)).toBe(2.4);
    expect(tvUnit(320, 200)).toBe(0.8);
  });
});
