import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { renderApp } from './renderApp';
import { playerPrefs } from '../state/playerPrefs';

/** Live TV channel preview on a phone (narrow, touch): placeholder in a browser, native preview in the shell. */
describe('Live TV channel preview (phone)', () => {
  const original = window.matchMedia;
  const touch = Object.getOwnPropertyDescriptor(navigator, 'maxTouchPoints');
  beforeEach(() => {
    window.matchMedia = ((q: string) => ({ matches: q.includes('max-width: 599px'), media: q, addEventListener() {}, removeEventListener() {}, onchange: null, addListener() {}, removeListener() {}, dispatchEvent: () => false })) as typeof window.matchMedia;
    Object.defineProperty(navigator, 'maxTouchPoints', { value: 5, configurable: true });
  });
  afterEach(() => {
    window.matchMedia = original;
    if (touch) Object.defineProperty(navigator, 'maxTouchPoints', touch); else delete (navigator as { maxTouchPoints?: number }).maxTouchPoints;
    delete window.NexusAndroid;
    playerPrefs.update({ channelPreview: true });
  });

  const firstRow = async () => within(await screen.findByRole('list', { name: 'Channels' })).getAllByRole('button', { name: /, now: / })[0]!;

  it('browser: the first tap shows the logo + guide placeholder (no video); the second tap opens the player', async () => {
    const { router } = renderApp('/live');
    const row = await firstRow();
    fireEvent.click(row);
    const preview = await screen.findByRole('region', { name: 'Channel preview' });
    expect(within(preview).getByText('Video preview is available in the PIPO Android app.')).toBeInTheDocument();
    expect(preview.querySelector('video')).toBeNull();
    expect(within(preview).queryByRole('button', { name: 'Turn sound on' })).toBeNull(); // no sound to toggle
    expect(router.state.location.pathname).toBe('/live');
    fireEvent.click(row);
    await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/player\/live\//));
  });

  it('shell: starts a native preview with sound (default), reports its rect, toggles sound, and releases it before full screen', async () => {
    const calls: string[] = [];
    const bridge = {
      play: vi.fn(() => { calls.push('play'); return true; }), version: () => 't',
      previewSupported: () => true,
      previewStart: vi.fn((_j: string) => { calls.push('start'); return true; }),
      previewRect: vi.fn(() => true),
      previewMute: vi.fn(() => true),
      previewStop: vi.fn(() => { calls.push('stop'); return true; }),
    };
    window.NexusAndroid = bridge;
    renderApp('/live');
    const row = await firstRow();
    fireEvent.click(row);
    expect(bridge.previewStart).toHaveBeenCalledTimes(1);
    expect(JSON.parse(bridge.previewStart.mock.calls[0]![0])).toMatchObject({ muted: false });
    const key = JSON.parse(bridge.previewStart.mock.calls[0]![0]).key as string;
    await waitFor(() => expect(bridge.previewRect).toHaveBeenCalled());
    act(() => { window.__nexusPreview?.(JSON.stringify({ key, state: 'playing' })); });
    const preview = screen.getByRole('region', { name: 'Channel preview' });
    fireEvent.click(within(preview).getByRole('button', { name: 'Turn sound off' }));
    expect(bridge.previewMute).toHaveBeenCalledWith(true);
    // The long-press menu still opens and hides the native view (a dialog is open).
    fireEvent.contextMenu(row.closest('.live-channel-with-guide')!);
    await screen.findByRole('dialog');
    await waitFor(() => expect(bridge.previewRect).toHaveBeenLastCalledWith(expect.any(Number), expect.any(Number), expect.any(Number), expect.any(Number), false));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' }));
    fireEvent.click(row);
    await waitFor(() => expect(bridge.play).toHaveBeenCalledTimes(1));
    expect(calls.indexOf('stop')).toBeLessThan(calls.indexOf('play'));
  });

  it('setting off: a tap opens the player directly and no preview is shown', async () => {
    playerPrefs.update({ channelPreview: false });
    const { router } = renderApp('/live');
    fireEvent.click(await firstRow());
    await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/player\/live\//));
    expect(screen.queryByRole('region', { name: 'Channel preview' })).toBeNull();
  });
});

describe('Live TV preview keeps its size', () => {
  it('stays full size (never a thumbnail bar) and pinned while the list scrolls; header scrolls away', async () => {
    const original = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: q.includes('max-width: 599px'), media: q, addEventListener() {}, removeEventListener() {}, onchange: null, addListener() {}, removeListener() {}, dispatchEvent: () => false })) as typeof window.matchMedia;
    Object.defineProperty(navigator, 'maxTouchPoints', { value: 5, configurable: true });
    try {
      renderApp('/live');
      const row = within(await screen.findByRole('list', { name: 'Channels' })).getAllByRole('button', { name: /, now: / })[0]!;
      fireEvent.click(row);
      const preview = await screen.findByRole('region', { name: 'Channel preview' });
      const scroller = document.querySelector<HTMLElement>('.shell__content') ?? document.documentElement;
      scroller.scrollTop = 1200;
      fireEvent.scroll(scroller);
      expect(preview.className).not.toContain('collapsed');
      // Device tests: the list scrolled "under" a pinned preview, then a preview that scrolled away stopped. The YouTube
      // model: preview and chips stay put above the list, which scrolls in its own container (the toolbar steps aside).
      const screenEl = document.querySelector('.screen--live')!;
      expect(screenEl.className).toContain('has-phone-preview');
      expect(preview.closest('.live-preview-block')!.parentElement).toBe(screenEl);
      const groups = screen.getAllByRole('group', { name: 'Categories' });
      expect(groups).toHaveLength(1);
      expect(groups[0]!.closest('.live-chips')!.parentElement).toBe(screenEl);
      const list = screen.getByRole('list', { name: 'Channels' });
      expect(list.closest('.live-list')!.closest('.live-layout')!.parentElement).toBe(screenEl);
      expect(preview.contains(list)).toBe(false);
    } finally {
      window.matchMedia = original;
      delete (navigator as { maxTouchPoints?: number }).maxTouchPoints;
    }
  });
});

describe('Live TV preview on a phone, scrolled far down (device test: "sometimes the preview does not start")', () => {
  const original = window.matchMedia;
  const io = (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver;
  beforeEach(() => {
    window.matchMedia = ((q: string) => ({ matches: q.includes('max-width: 599px'), media: q, addEventListener() {}, removeEventListener() {}, onchange: null, addListener() {}, removeListener() {}, dispatchEvent: () => false })) as typeof window.matchMedia;
    Object.defineProperty(navigator, 'maxTouchPoints', { value: 5, configurable: true });
    // As on the device after the tap: an observer would see the preview's box out of view.
    (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = class {
      constructor(private readonly cb: (e: { isIntersecting: boolean }[]) => void) {}
      observe() { this.cb([{ isIntersecting: false }]); }
      disconnect() {}
      unobserve() {}
    };
  });
  afterEach(() => {
    window.matchMedia = original;
    delete (navigator as { maxTouchPoints?: number }).maxTouchPoints;
    (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = io;
    delete window.NexusAndroid;
    vi.useRealTimers();
  });

  it('a tap far down the list starts the preview, it keeps running, and the list scrolls without stopping it', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const bridge = {
      play: vi.fn(() => true), version: () => 't', previewSupported: () => true,
      previewStart: vi.fn((_j: string) => true), previewRect: vi.fn(() => true), previewMute: vi.fn(() => true), previewStop: vi.fn(() => true),
    };
    window.NexusAndroid = bridge;
    renderApp('/live');
    const rows = within(await screen.findByRole('list', { name: 'Channels' })).getAllByRole('button', { name: /, now: / });
    const page = document.querySelector<HTMLElement>('.shell__content')!;
    page.scrollTop = 2400;
    fireEvent.scroll(page);
    fireEvent.click(rows[rows.length - 1]!);
    expect(bridge.previewStart).toHaveBeenCalledTimes(1);
    const key = JSON.parse(bridge.previewStart.mock.calls[0]![0]).key as string;
    act(() => { window.__nexusPreview?.(JSON.stringify({ key, state: 'playing' })); });
    const list = document.querySelector<HTMLElement>('.has-phone-preview .live-list')!;
    expect(list).not.toBeNull();
    list.scrollTop = 600;
    fireEvent.scroll(list);
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(bridge.previewStop).not.toHaveBeenCalled();
    const preview = screen.getByRole('region', { name: 'Channel preview' });
    expect(preview.className).toContain('is-playing');
    expect(within(preview).queryByRole('button', { name: 'Resume' })).toBeNull();
    // Closing the preview brings the normal page back.
    fireEvent.click(within(preview).getByRole('button', { name: 'Close preview' }));
    await waitFor(() => expect(document.querySelector('.screen--live')!.className).not.toContain('has-phone-preview'));
  });
});

/** TV (wide landscape + remote): OK on a channel whose preview has not started yet starts it; OK again opens it. */
describe('Live TV preview on a TV: one OK previews, the next opens full screen (device test)', () => {
  const original = window.matchMedia;
  beforeEach(() => {
    window.matchMedia = ((q: string) => ({ matches: q.includes('min-width: 760px') || q.includes('pointer: none'), media: q, addEventListener() {}, removeEventListener() {}, onchange: null, addListener() {}, removeListener() {}, dispatchEvent: () => false })) as typeof window.matchMedia;
  });
  afterEach(() => { window.matchMedia = original; delete window.NexusAndroid; });

  it('the first OK starts the preview at once (no full screen); the second opens the player', async () => {
    const bridge = {
      play: vi.fn(() => true), version: () => 't',
      previewSupported: () => true,
      previewStart: vi.fn((_j: string) => true),
      previewRect: vi.fn(() => true), previewMute: vi.fn(() => true), previewStop: vi.fn(() => true), previewHandoff: vi.fn(() => true),
    };
    window.NexusAndroid = bridge;
    renderApp('/live');
    const row = within(await screen.findByRole('list', { name: 'Channels' })).getAllByRole('button', { name: /, now: / })[1]!;
    act(() => { row.focus(); });
    fireEvent.click(row); // OK before the focus delay: preview now, not full screen
    expect(bridge.previewStart).toHaveBeenCalledTimes(1);
    expect(bridge.play).not.toHaveBeenCalled();
    const key = JSON.parse(bridge.previewStart.mock.calls[0]![0]).key as string;
    act(() => { window.__nexusPreview?.(JSON.stringify({ key, state: 'playing' })); });
    fireEvent.click(row); // OK on the channel previewing: full screen, handing the native player over
    await waitFor(() => expect(bridge.play).toHaveBeenCalledTimes(1));
    expect(bridge.previewHandoff).toHaveBeenCalledTimes(1);
  });
});
