import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { compactRowsFor, remoteRowKeys } from './LiveTv';
import { genreCountsOf } from './vodModel';

describe('Live TV compact rows', () => {
  it('is on for narrow touch phones, even in the Android app WebView reporting pointer:none', () => {
    expect(compactRowsFor(true, false, 5)).toBe(true);
    expect(compactRowsFor(true, true, 5)).toBe(true);
  });
  it('stays off on TV (pointer:none, no touch) and on wide screens', () => {
    expect(compactRowsFor(true, true, 0)).toBe(false);
    expect(compactRowsFor(false, true, 0)).toBe(false);
    expect(compactRowsFor(false, false, 5)).toBe(false);
  });
  it('toolbar tools and the row-actions sheet do not share a class (toolbar icons stay in one row)', () => {
    const src = readFileSync(resolve(__dirname, 'LiveTv.tsx'), 'utf8');
    const css = readFileSync(resolve(__dirname, 'live/live.css'), 'utf8') + readFileSync(resolve(__dirname, '../app.css'), 'utf8');
    expect(src).toContain('className="live-toolbar__tools"');
    expect(src).toContain('className="live-row-actions"');
    expect(css).not.toMatch(/\.live-toolbar__tools\s*\{[^}]*display:\s*grid/);
  });
});

describe('Live TV rows: one row component on phone and TV', () => {
  const src = () => readFileSync(resolve(__dirname, 'LiveTv.tsx'), 'utf8');
  const row = () => readFileSync(resolve(__dirname, 'live/LiveRow.tsx'), 'utf8');
  it('renders LiveRow everywhere: no inline lock / versions / add-to-list buttons on the row', () => {
    const s = src() + row();
    expect(src()).toContain("variant={split ? 'tv' : 'card'}");
    expect(row()).toContain('live-channel-with-guide');
    expect(s).not.toContain('onToggleLock=');
    expect(s).not.toContain('live-variants-trigger');
    expect(s).not.toContain('live-group-trigger');
  });
  it('keeps versions, add-to-list and lock reachable in the row options sheet', () => {
    const s = src();
    const sheet = s.slice(s.indexOf('className="live-row-actions"'));
    expect(sheet).toContain('setVariantsFor(c)');
    expect(sheet).toContain('setGroupsFor(c)');
    expect(sheet).toContain("kind: 'lock'");
  });
});

describe('remoteRowKeys', () => {
  const target = () => { const el = document.createElement('button'); el.className = 'nx-channel__main'; el.click = vi.fn(); return el; };
  const ev = (key: string, el: HTMLElement, repeat = false) => ({ key, target: el, repeat, ctrlKey: false, metaKey: false, altKey: false, preventDefault: vi.fn(), stopPropagation: vi.fn() }) as never;
  it('a short OK plays (clicks the row), holding OK opens the options', () => {
    vi.useFakeTimers();
    const open = vi.fn(); const h = remoteRowKeys(open); const el = target();
    h.onKeyDown(ev('Enter', el)); h.onKeyUp(ev('Enter', el));
    expect(el.click).toHaveBeenCalledTimes(1); expect(open).not.toHaveBeenCalled();
    h.onKeyDown(ev('Enter', el)); h.onKeyDown(ev('Enter', el, true)); vi.advanceTimersByTime(600); h.onKeyUp(ev('Enter', el));
    expect(open).toHaveBeenCalledTimes(1); expect(el.click).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
  it('the Menu / ContextMenu key opens the options at once', () => {
    const open = vi.fn(); const h = remoteRowKeys(open); const el = target();
    h.onKeyDown(ev('ContextMenu', el));
    expect(open).toHaveBeenCalledTimes(1);
  });
});

describe('genreCountsOf', () => {
  it('counts real titles per genre', () => {
    const m = (id: string, genres: string[]) => ({ id, genres }) as never;
    const c = genreCountsOf([m('a', ['Drama', 'Crime']), m('b', ['Drama']), m('c', ['Drama', 'Drama'])]);
    expect(c.get('Drama')).toBe(3); expect(c.get('Crime')).toBe(1);
  });
});
