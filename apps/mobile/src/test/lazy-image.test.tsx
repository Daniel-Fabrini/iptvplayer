import { act, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sizedArtwork } from '@nexus/ui';

describe('sizedArtwork', () => {
  it('asks TMDB-style URLs for a card-sized image and leaves every other URL alone', () => {
    expect(sizedArtwork('https://image.tmdb.org/t/p/original/abc.jpg')).toBe('https://image.tmdb.org/t/p/w342/abc.jpg');
    expect(sizedArtwork('https://image.tmdb.org/t/p/w600_and_h900_bestv2/abc.jpg')).toBe('https://image.tmdb.org/t/p/w600_and_h900_bestv2/abc.jpg');
    expect(sizedArtwork('https://image.tmdb.org/t/p/w780/abc.jpg')).toBe('https://image.tmdb.org/t/p/w342/abc.jpg');
    expect(sizedArtwork('https://image.tmdb.org/t/p/w185/abc.jpg')).toBe('https://image.tmdb.org/t/p/w185/abc.jpg');
    expect(sizedArtwork('https://image.tmdb.org/t/p/original/logo.png', 'logo')).toBe('https://image.tmdb.org/t/p/w185/logo.png');
    expect(sizedArtwork('http://provider.example/images/abc.jpg')).toBe('http://provider.example/images/abc.jpg');
    expect(sizedArtwork(undefined)).toBeUndefined();
  });

  it('the Home hero backdrop asks for 1280 px (sharp on a 1080p TV, never a 4K original)', () => {
    expect(sizedArtwork('https://image.tmdb.org/t/p/original/bd.jpg', 'hero')).toBe('https://image.tmdb.org/t/p/w1280/bd.jpg');
    expect(sizedArtwork('https://image.tmdb.org/t/p/w780/bd.jpg', 'hero')).toBe('https://image.tmdb.org/t/p/w780/bd.jpg');
  });
});

describe('lazy artwork loading', () => {
  const OriginalIO = globalThis.IntersectionObserver;
  afterEach(() => { globalThis.IntersectionObserver = OriginalIO; vi.resetModules(); });

  it('loads only cards near the viewport, at most six at a time, newest first', async () => {
    const targets: Element[] = [];
    let callback: IntersectionObserverCallback = () => {};
    globalThis.IntersectionObserver = class {
      constructor(cb: IntersectionObserverCallback) { callback = cb; }
      observe(el: Element) { targets.push(el); }
      unobserve() {}
      disconnect() {}
      takeRecords() { return []; }
    } as unknown as typeof IntersectionObserver;
    vi.resetModules();
    const { PosterCard } = await import('@nexus/ui');
    const { container } = render(<div>{Array.from({ length: 10 }, (_, i) => <PosterCard key={i} id={`m${i}`} title={`M${i}`} image={`https://img.example/${i}.jpg`} />)}</div>);
    const srcs = () => [...container.querySelectorAll('img')].map((i) => i.getAttribute('src'));
    expect(srcs()).toEqual([]); // nothing until the observer reports
    const report = (els: Element[], isIntersecting = true) => act(async () => {
      callback(els.map((target) => ({ target, isIntersecting }) as IntersectionObserverEntry), {} as IntersectionObserver);
    });
    const loaded = (n: number) => act(async () => { container.querySelector(`img[src$="/${n}.jpg"]`)!.dispatchEvent(new Event('load')); });
    await report(targets.slice(0, 8));
    // Six slots; the newest cards (the ones the viewer just reached) first.
    expect(srcs()).toEqual([2, 3, 4, 5, 6, 7].map((i) => `https://img.example/${i}.jpg`));
    // A finished image frees its slot for the next waiting card.
    await loaded(7);
    expect(srcs()).toContain('https://img.example/1.jpg');
    // Cards that scrolled away before their turn are dropped.
    await report([targets[0]!], false);
    await loaded(6);
    expect(srcs()).toHaveLength(7);
    expect(srcs()).not.toContain('https://img.example/0.jpg');
  });
});
