import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { EpgIndex, type Programme } from '@nexus/core';
import { LiveRow, type RowActions } from './LiveRow';
import { Selection, type LiveChannel } from './liveModel';

const H = 3600_000;
const now = Date.now();
const ch = (over: Partial<LiveChannel> = {}) => ({ key: 'k1', name: 'PT: RTP 1 HD', url: 'http://x', epgId: 'rtp1', number: 1, group: 'G', cat: 'news', country: 'PT', ...over }) as LiveChannel;
const epg = new EpgIndex([
  { channelId: 'rtp1', start: now - H / 2, stop: now + H / 2, title: 'Telejornal' },
  { channelId: 'rtp1', start: now + H / 2, stop: now + H, title: 'Prós e Contras' },
  { channelId: 'gap', start: now + H, stop: now + 2 * H, title: 'Later Show' },
] as Programme[]);
const actions = (): RowActions => ({ activate: vi.fn(), focus: vi.fn(), options: vi.fn(), toggleFavourite: vi.fn(), guide: vi.fn() });
function row(over: Partial<Parameters<typeof LiveRow>[0]> = {}) {
  const props = { channel: ch(), epg, now, variant: 'tv' as const, favorite: false, recent: false, unavailable: false, locked: false, guideLoading: false, primary: false, selection: new Selection<LiveChannel>(), actions: actions(), ...over };
  return { ...render(<LiveRow {...props} />), props };
}

describe('LiveRow', () => {
  it('a channel with a guide: programme on air, its time range, live progress and what follows; initials skip the country prefix', () => {
    const { container } = row();
    expect(screen.getByRole('button', { name: /^PT: RTP 1 HD, now: Telejornal/ })).toBeTruthy();
    expect(container.querySelector('.live-row__time')?.textContent).toMatch(/–/);
    expect(screen.getByRole('progressbar')).toBeTruthy();
    expect(container.querySelector('.live-row__next')?.textContent).toMatch(/Prós e Contras/);
    expect(container.querySelector('.nx-logo__mono')?.textContent).toBe('R1');
  });

  it('a channel without guide data: category · country and a quiet "No guide" — no progress bar, no next line', () => {
    const { container } = row({ channel: ch({ epgId: '' }) });
    expect(container.querySelector('.live-row__meta')?.textContent).toMatch(/^News · Portugal/);
    expect(container.querySelector('.live-row__noguide')?.textContent).toBe('No guide');
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(container.querySelector('.live-row__next')).toBeNull();
  });

  it('a gap in the guide shows what comes next; while the guide loads, a skeleton line (not "No guide")', () => {
    const gap = row({ channel: ch({ epgId: 'gap' }) });
    expect(gap.container.querySelector('.live-row__meta')?.textContent).toMatch(/Later Show/);
    expect(gap.container.querySelector('.live-row__noguide')).toBeNull();
    gap.unmount();
    const loading = row({ epg: undefined, guideLoading: true });
    expect(loading.container.querySelector('.live-row__skeleton')).toBeTruthy();
    expect(loading.container.querySelector('.live-row__noguide')).toBeNull();
  });

  it('TV: one focus stop (favourite as a mark), focus selects, OK activates; the Menu key opens the options', () => {
    const { container, props } = row({ favorite: true, primary: true });
    expect(container.querySelectorAll('button')).toHaveLength(1);
    expect(container.querySelector('.live-row__fav')).toBeTruthy();
    const main = screen.getByRole('button');
    expect(main.hasAttribute('data-nav-primary')).toBe(true);
    fireEvent.focus(main);
    expect(props.actions.focus).toHaveBeenCalledWith(props.channel);
    fireEvent.click(main);
    expect(props.actions.activate).toHaveBeenCalledWith(props.channel);
    fireEvent.keyDown(main, { key: 'ContextMenu' });
    expect(props.actions.options).toHaveBeenCalledWith(props.channel);
  });

  it('phone card: star and guide buttons; a keyboard click after a long-press is never swallowed', () => {
    const { container, props } = row({ variant: 'card' });
    fireEvent.click(screen.getByRole('button', { name: 'Add PT: RTP 1 HD to favorites' }));
    expect(props.actions.toggleFavourite).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Guide for PT: RTP 1 HD' }));
    expect(props.actions.guide).toHaveBeenCalled();
    fireEvent.contextMenu(container.querySelector('.live-row')!);
    expect(props.actions.options).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: /now: Telejornal/ }), { detail: 0 });
    expect(props.actions.activate).toHaveBeenCalledTimes(1);
  });

  it('the selected row is marked without re-rendering the list', () => {
    const selection = new Selection<LiveChannel>();
    const { container, props } = row({ selection });
    expect(container.querySelector('.live-row')!.className).not.toContain('is-selected');
    act(() => selection.set(props.channel));
    expect(container.querySelector('.live-row')!.className).toContain('is-selected');
  });
});
