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
      const lazy = useLazySrc<HTMLDivElement>(`https://img${n % 3}.example/${n}.jpg`);
      return <div ref={lazy.ref} data-n={n}>{lazy.src && <img src={lazy.src} alt="" />}</div>;
    }
    const { container } = render(<div style={{ overflowY: 'auto', height: 300 }}>{Array.from({ length: 20 }, (_, i) => <Thumb key={i} n={i} />)}</div>);
    const near = (els: Element[]) => act(() => { callback(els.map((target) => ({ target, isIntersecting: true }) as IntersectionObserverEntry), {} as IntersectionObserver); });
    near(observed.slice(0, 12));
    await act(async () => { await Promise.resolve(); });
    expect(container.querySelectorAll('img')).toHaveLength(6); // MAX_ACTIVE, none fires load
    // The viewer scrolls the sheet down: episodes 13–20 come near. The hanging requests give their slots back.
    // (After a timeout its host is "slow": one request at a time outside the shared slots, so all 20 take a few rounds.)
    near(observed.slice(12));
    await act(async () => { await Promise.resolve(); });
    await act(async () => { vi.advanceTimersByTime(SLOT_TIMEOUT_MS); await Promise.resolve(); });
    expect(container.querySelector('[data-n="19"] img')).not.toBeNull();
    await act(async () => { vi.advanceTimersByTime(SLOT_TIMEOUT_MS * 4); await Promise.resolve(); });
    expect(container.querySelectorAll('img')).toHaveLength(20);
  });
  type Mod = typeof import('../../../../packages/ui/src/components/lazyImage');
  async function setup() {
    vi.useFakeTimers();
    const mod: Mod = await import('../../../../packages/ui/src/components/lazyImage');
    const handles = new Map<string, ReturnType<Mod['useLazySrc']>>();
    function Logo({ url }: { url: string }) {
      const lazy = mod.useLazySrc<HTMLSpanElement>(url, { small: true });
      handles.set(url, lazy);
      return <span ref={lazy.ref} data-url={url}>{lazy.failed ? 'failed' : lazy.src ? <img src={lazy.src} alt="" /> : 'AB'}</span>;
    }
    const near = (els: Element[]) => act(() => { callback(els.map((target) => ({ target, isIntersecting: true, boundingClientRect: { top: 0, bottom: 10, left: 0, right: 10 } }) as unknown as IntersectionObserverEntry), {} as IntersectionObserver); });
    const flush = () => act(async () => { await Promise.resolve(); });
    return { mod, handles, Logo, near, flush };
  }

  it('a dead logo host takes at most MAX_PER_HOST slots: logos from other hosts load at once', async () => {
    const { mod, Logo, near, flush } = await setup();
    // Dead-host logos are the newest requests (they would go first).
    const urls = [...Array.from({ length: 4 }, (_, i) => `https://cdn${i}.example/${i}.png`), ...Array.from({ length: 8 }, (_, i) => `http://dead.example/${i}.png`)];
    const { container } = render(<div>{urls.map((u) => <Logo key={u} url={u} />)}</div>);
    near(observed);
    await flush();
    const started = [...container.querySelectorAll('img')].map((i) => i.getAttribute('src')!);
    expect(started.filter((u) => u.includes('dead.example'))).toHaveLength(mod.MAX_PER_HOST);
    expect(started.filter((u) => u.includes('cdn'))).toHaveLength(2); // the rest of the 6 shared slots
    // The dead host times out after the short logo timeout (not 6 s) and is then held to one request
    // outside the shared slots: every other logo starts.
    await act(async () => { vi.advanceTimersByTime(mod.SMALL_SLOT_TIMEOUT_MS); await Promise.resolve(); });
    expect(mod.SMALL_SLOT_TIMEOUT_MS).toBeLessThan(mod.SLOT_TIMEOUT_MS);
    const after = [...container.querySelectorAll('img')].map((i) => i.getAttribute('src')!);
    expect(after.filter((u) => u.includes('cdn'))).toHaveLength(4);
  });

  it('a failed URL is remembered: on remount it shows the placeholder and is not requested again', async () => {
    const { handles, Logo, near, flush } = await setup();
    const url = 'http://gone.example/x.png';
    const first = render(<Logo url={url} />);
    near(observed);
    await flush();
    expect(first.container.querySelector('img')).not.toBeNull();
    act(() => handles.get(url)!.fail());
    first.unmount();
    const again = render(<Logo url={url} />);
    expect(again.container.textContent).toBe('failed');
    expect(again.container.querySelector('img')).toBeNull();
  });

  it('a URL that loaded renders at once on remount (cache), without waiting for a slot or the observer', async () => {
    const { handles, Logo, near, flush } = await setup();
    // Six hanging images hold every shared slot.
    const hang = Array.from({ length: 6 }, (_, i) => `https://h${i}.example/${i}.png`);
    const ok = 'https://ok.example/a.png';
    const first = render(<Logo url={ok} />);
    near(observed);
    await flush();
    act(() => handles.get(ok)!.done());
    first.unmount();
    observed = [];
    render(<div>{hang.map((u) => <Logo key={u} url={u} />)}</div>);
    near(observed);
    await flush();
    const again = render(<Logo url={ok} />);
    expect(again.container.querySelector('img')?.getAttribute('src')).toBe(ok);
  });

  it('done and fail give the slot back exactly once (no slot leak, no double release)', async () => {
    const { handles, Logo, near, flush } = await setup();
    const urls = Array.from({ length: 8 }, (_, i) => `https://s${i}.example/${i}.png`);
    const { container } = render(<div>{urls.map((u) => <Logo key={u} url={u} />)}</div>);
    near(observed);
    await flush();
    expect(container.querySelectorAll('img')).toHaveLength(6);
    const first = handles.get(urls[7]!)!; // newest first
    act(() => { first.fail(); first.fail(); });
    await flush();
    expect(container.querySelectorAll('img')).toHaveLength(7); // exactly one more started
    act(() => handles.get(urls[6]!)!.done());
    await flush();
    expect(container.querySelectorAll('img')).toHaveLength(8);
  });
});
