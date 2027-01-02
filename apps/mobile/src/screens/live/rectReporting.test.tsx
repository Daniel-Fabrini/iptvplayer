import { useRef } from 'react';
import { render, waitFor } from '@testing-library/react';
import { useRectReporting } from './LivePreview';

/**
 * Device test (test APK 3, phone): scrolling Live TV while a channel previewed, the list scrolled "under" the native
 * video, left where the box had been (the box moves until it is pinned; nothing was reported while scrolling). Now the
 * video is hidden while the box moves and comes back at the box's new place once scrolling stops; a list that
 * scrolls while the box stays put (pinned, or the TV hero) changes nothing.
 */
describe('useRectReporting (native preview)', () => {
  let top = 120;
  const bridge = { previewRect: vi.fn((..._a: unknown[]) => true) };
  function Box() {
    const ref = useRef<HTMLDivElement>(null);
    useRectReporting(ref, true, false, []);
    return <div ref={(el) => {
      (ref as { current: HTMLDivElement | null }).current = el;
      if (el) el.getBoundingClientRect = () => ({ left: 16, top, width: 380, height: 214, right: 396, bottom: top + 214, x: 16, y: top, toJSON() {} }) as DOMRect;
    }} />;
  }
  beforeEach(() => { (window as { NexusAndroid?: unknown }).NexusAndroid = bridge; bridge.previewRect.mockClear(); top = 120; });
  afterEach(() => { delete (window as { NexusAndroid?: unknown }).NexusAndroid; });
  const last = () => bridge.previewRect.mock.calls.at(-1)!;

  it('hides the video while the box moves, then shows it at the new place; a scroll that does not move the box sends nothing', async () => {
    render(<Box />);
    await waitFor(() => expect(last()[4]).toBe(true));
    expect(last()[1]).toBe(120 * (window.devicePixelRatio || 1));

    const calls = bridge.previewRect.mock.calls.length;
    window.dispatchEvent(new Event('scroll')); // a list scrolled, the box stayed put
    expect(bridge.previewRect.mock.calls.length).toBe(calls);

    top = 70; // the toolbar above scrolled away: the box moved up
    window.dispatchEvent(new Event('scroll'));
    expect(last()[4]).toBe(false); // hidden at once, never trailing the box
    await waitFor(() => expect(last()[4]).toBe(true), { timeout: 1000 });
    expect(last()[1]).toBe(70 * (window.devicePixelRatio || 1)); // back where the box is now
  });
});
