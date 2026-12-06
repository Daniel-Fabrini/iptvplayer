import { act, render } from '@testing-library/react';

/** Shared lazy artwork loader (packages/ui lazyImage.ts): a fake IntersectionObserver drives "near the viewport". */
describe('lazy artwork loading', () => {
  let observed: Element[] = [];
  let callback: IntersectionObserverCallback = () => {};
  beforeEach(() => {
    vi.resetModules();
    observed = [];
    (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = class {
      constructor(cb: IntersectionObserverCallback) { callback = cb; }
      observe(el: Element) { observed.push(el); }
      unobserve() {}
      disconnect() {}
    };
  });
  afterEach(() => { delete (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver; vi.useRealTimers(); });

  it('images that never finish loading do not block the rest (episodes 13+ in a sheet loaded nothing)', async () => {
    vi.useFakeTimers();
    const { useLazySrc, SLOT_TIMEOUT_MS } = await import('../../../../packages/ui/src/components/lazyImage');
    function Thumb({ n }: { n: number }) {
      const lazy = useLazySrc<HTMLDivElement>(`https://img.example/${n}.jpg`);
      return <div ref={lazy.ref} data-n={n}>{lazy.src && <img src={lazy.src} alt="" />}</div>;
    }
    const { container } = render(<div style={{ overflowY: 'auto', height: 300 }}>{Array.from({ length: 20 }, (_, i) => <Thumb key={i} n={i} />)}</div>);
    const near = (els: Element[]) => act(() => { callback(els.map((target) => ({ target, isIntersecting: true }) as IntersectionObserverEntry), {} as IntersectionObserver); });
    near(observed.slice(0, 12));
    await act(async () => { await Promise.resolve(); });
    expect(container.querySelectorAll('img')).toHaveLength(6); // MAX_ACTIVE, none fires load
    // The viewer scrolls the sheet down: episodes 13–20 come near. The hanging requests give their slots back.
    near(observed.slice(12));
    await act(async () => { await Promise.resolve(); });
    await act(async () => { vi.advanceTimersByTime(SLOT_TIMEOUT_MS); await Promise.resolve(); });
    expect(container.querySelector('[data-n="19"] img')).not.toBeNull();
    await act(async () => { vi.advanceTimersByTime(SLOT_TIMEOUT_MS * 3); await Promise.resolve(); });
    expect(container.querySelectorAll('img')).toHaveLength(20);
  });
});
