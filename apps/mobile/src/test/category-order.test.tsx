import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { renderApp } from './renderApp';
import { resetVodViewMemory } from '../screens/VodLibrary';
import { moviesView } from '../screens/movies/moviesView';
import { applyCategoryOrder, HOLD_MS, readCategoryOrder } from '../layout/categoryOrder';
import { handleSystemBack } from '../native/bridge';

describe('applyCategoryOrder', () => {
  it('puts saved ids first, keeps new ones after in provider order, ignores vanished ids', () => {
    expect(applyCategoryOrder(['a', 'b', 'c', 'd'], [])).toEqual(['a', 'b', 'c', 'd']);
    expect(applyCategoryOrder(['a', 'b', 'c', 'd'], ['c', 'gone', 'a'])).toEqual(['c', 'a', 'b', 'd']);
  });
});

const railItems = (rail: HTMLElement) => [...rail.querySelectorAll<HTMLElement>('.nx-rail-item')];
const labels = (rail: HTMLElement) => railItems(rail).map((b) => b.querySelector('.nx-rail-item__label')!.textContent);
/** Movies: the genres follow All, Favourites, the viewer's lists and "New list". */
const genreLabels = (rail: HTMLElement) => labels(rail).slice(labels(rail).indexOf('New list') + 1);
const press = (el: Element, key: string, init: KeyboardEventInit = {}) => fireEvent.keyDown(el, { key, ...init });

describe('Category order (TV rail)', () => {
  beforeEach(() => { localStorage.clear(); resetVodViewMemory(); vi.useFakeTimers({ shouldAdvanceTime: true }); });
  afterEach(() => { vi.useRealTimers(); });

  it('Live: hold OK lifts a category, Up moves it with focus kept, OK puts it down; persisted', async () => {
    renderApp('/live');
    const rail = await screen.findByRole('complementary', { name: 'Categories' });
    await waitFor(() => expect(railItems(rail).length).toBeGreaterThan(6));
    const before = labels(rail);
    const pinned = before.slice(0, 3);
    const lastCat = railItems(rail).filter((b) => b.querySelector('.nx-rail-item__count') && !/Groups/.test(b.textContent!)).at(-1)!;
    const name = lastCat.querySelector('.nx-rail-item__label')!.textContent!;
    lastCat.focus();
    press(lastCat, 'Enter');
    act(() => { vi.advanceTimersByTime(HOLD_MS + 10); });
    fireEvent.keyUp(lastCat, { key: 'Enter' });
    expect(lastCat.classList.contains('is-reordering')).toBe(true);
    expect(lastCat.querySelector('.nx-rail-item__grip')).not.toBeNull();
    // The filter did not change (holding is not a click).
    expect(lastCat.getAttribute('aria-pressed')).toBe('false');
    press(document.activeElement!, 'ArrowUp');
    press(document.activeElement!, 'ArrowUp');
    expect(document.activeElement?.querySelector('.nx-rail-item__label')?.textContent).toBe(name);
    const after = labels(rail);
    expect(after.slice(0, 3)).toEqual(pinned);
    expect(after.indexOf(name)).toBe(before.indexOf(name) - 2);
    press(document.activeElement!, 'Enter'); fireEvent.keyUp(document.activeElement!, { key: 'Enter' });
    expect(rail.querySelector('.is-reordering')).toBeNull();
    expect(readCategoryOrder('live:all')[0]).toBeDefined();
    expect(document.activeElement?.getAttribute('aria-pressed')).toBe('false');
  });

  it('Live: a short OK still selects; Android Back puts a lifted item down', async () => {
    renderApp('/live');
    const rail = await screen.findByRole('complementary', { name: 'Categories' });
    await waitFor(() => expect(railItems(rail).length).toBeGreaterThan(6));
    const item = railItems(rail)[4]!;
    item.focus(); press(item, 'Enter'); fireEvent.keyUp(item, { key: 'Enter' });
    await waitFor(() => expect(item.getAttribute('aria-pressed')).toBe('true'));
    press(item, 'Enter'); act(() => { vi.advanceTimersByTime(HOLD_MS + 10); }); fireEvent.keyUp(item, { key: 'Enter' });
    expect(item.classList.contains('is-reordering')).toBe(true);
    let handled = false;
    act(() => { handled = handleSystemBack(); });
    expect(handled).toBe(true);
    expect(rail.querySelector('.is-reordering')).toBeNull();
  });

  it('Cinema: options sheet moves a genre to the top, survives a remount, and "Restore" brings back the original order', async () => {
    moviesView.set({ browseAll: true }); // the category column is beside the poster grid
    const { unmount } = renderApp('/cinema');
    const rail = await screen.findByRole('complementary');
    await waitFor(() => expect(railItems(rail).length).toBeGreaterThan(4));
    const before = labels(rail);
    const target = railItems(rail).at(-1)!;
    const name = target.querySelector('.nx-rail-item__label')!.textContent!;
    target.focus(); press(target, 'ContextMenu');
    const dialog = await screen.findByRole('dialog', { name: 'Organise categories' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Move to top' }));
    expect(genreLabels(rail)[0]).toBe(name); // first genre, after All, Favourites and the lists
    // Phone chips follow the same order.
    const chips = [...document.querySelectorAll('.movies-chips .nx-chip')].map((c) => c.textContent);
    expect(chips[2]).toBe(name);
    unmount();
    renderApp('/cinema');
    const rail2 = await screen.findByRole('complementary');
    await waitFor(() => expect(genreLabels(rail2)[0]).toBe(name));
    // Series keeps its own order.
    expect(readCategoryOrder('series:all')).toEqual([]);
    const moved = railItems(rail2)[labels(rail2).indexOf(name)]!;
    moved.focus(); press(moved, 'ContextMenu');
    const dialog2 = await screen.findByRole('dialog', { name: 'Organise categories' });
    fireEvent.click(within(dialog2).getByRole('button', { name: 'Restore original order' }));
    expect(labels(rail2)).toEqual(before);
  });

  it('Phone: long-press on a chip opens the sheet (no selection)', async () => {
    renderApp('/series');
    await waitFor(() => expect(document.querySelectorAll('.vod-mobile-genres .nx-chip').length).toBeGreaterThan(3));
    const chip = document.querySelectorAll<HTMLElement>('.vod-mobile-genres .nx-chip')[3]!;
    fireEvent.contextMenu(chip);
    const dialog = await screen.findByRole('dialog', { name: 'Organise categories' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Move up' }));
    expect(document.querySelectorAll('.vod-mobile-genres .nx-chip')[2]!.textContent).toBe(chip.textContent);
    expect(chip.getAttribute('aria-pressed')).toBe('false');
  });
});
