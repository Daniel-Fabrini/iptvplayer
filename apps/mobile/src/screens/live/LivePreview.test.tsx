import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { EpgIndex, type Programme } from '@nexus/core';
import { LivePreview, type LivePreviewChannel } from './LivePreview';
import { LiveHero, type HeroActions } from './LiveHero';
import { Selection, type LiveChannel } from './liveModel';
import type { PreviewController } from './preview';

const H = 3600_000;
const now = Date.now();
const channel = { key: 'c1', name: 'PT: ESPN HD', url: 'http://x/1', epgId: 'espn', number: 7, group: 'Sports', cat: 'sports', country: 'PT' } as unknown as LiveChannel;
const bare = { key: 'c2', name: 'Canal Sem Guia', url: 'http://x/2', epgId: '', number: 8, group: 'News', cat: 'news', country: 'PT' } as unknown as LiveChannel;
const p = (i: number, title: string, description?: string): Programme =>
  ({ channelId: 'espn', start: now - H / 2 + i * H, stop: now + H / 2 + i * H, title, description }) as Programme;
const progs = [p(0, 'SportsCenter', 'Os destaques do dia.'), p(1, 'NBA'), p(2, 'NFL'), p(3, 'Tennis')];
const epg = new EpgIndex(progs);

function controller(snapChannel: LivePreviewChannel | null, status = 'fallback') {
  const snap = { channel: snapChannel, status, muted: false };
  return {
    subscribe: () => () => {}, hasNative: false,
    get: () => snap,
    open: vi.fn(), select: vi.fn(), stop: vi.fn(), toggleMute: vi.fn(),
  } as unknown as PreviewController<LivePreviewChannel>;
}
const actions = (): HeroActions => ({ watch: vi.fn(), toggleFavourite: vi.fn(), guide: vi.fn(), options: vi.fn(), programme: vi.fn(), retry: vi.fn() });

function hero(over: Partial<Parameters<typeof LiveHero>[0]> = {}) {
  const selection = new Selection<LiveChannel>();
  const visible = [channel, bare];
  const props = {
    ctl: controller(null), selection, visible, visibleKeys: new Set(visible.map((c) => c.key)), epg, now, guideLoading: false,
    favourites: [], reminderKeys: new Set<string>(), tagFor: () => undefined, actions: actions(), ...over,
  };
  return { ...render(<LiveHero {...props} />), props };
}

describe('LiveHero (TV preview hero)', () => {
  it('shows the first listed channel while nothing is selected: programme, time range, time left, synopsis, schedule', () => {
    const { container } = hero();
    expect(screen.getByRole('heading', { name: 'SportsCenter' })).toBeTruthy();
    expect(screen.getByText('Os destaques do dia.')).toBeTruthy();
    expect(container.querySelector('.live-hero__time')?.textContent).toMatch(/^\d{1,2}:\d{2}(\s?[AP]M)?–\d{1,2}:\d{2}(\s?[AP]M)?$/);
    expect(container.querySelector('.live-hero__meta')?.textContent).toMatch(/min/);
    expect(screen.getByRole('progressbar')).toBeTruthy();
    // Up next / Later: the two programmes after the one on air, nothing more.
    const slots = container.querySelectorAll('.live-hero__slot');
    expect(slots).toHaveLength(2);
    expect(slots[0]!.textContent).toContain('NBA');
    expect(slots[1]!.textContent).toContain('NFL');
    expect(container.textContent).not.toContain('Tennis');
    // The channel name and the programme title are each written once.
    expect(container.textContent!.split('SportsCenter')).toHaveLength(2);
    expect(container.textContent!.split('PT: ESPN HD')).toHaveLength(2);
    // No instructional hints, no grey "video unavailable" box in the browser.
    expect(container.textContent).not.toMatch(/OK|Menu|Android/i);
  });

  it('follows the selection; a channel without guide data says so once, with no schedule, guide button or progress', () => {
    const { container, props } = hero();
    act(() => props.selection.set(bare));
    expect(screen.queryByRole('heading')).toBeNull();
    expect(container.querySelector('.live-hero__noguide')?.textContent).toBeTruthy();
    expect(container.querySelector('.live-hero__schedule')).toBeNull();
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.queryByRole('button', { name: /Guide for/ })).toBeNull();
    expect(screen.getByRole('button', { name: /More options for Canal Sem Guia/ })).toBeTruthy();
  });

  it('a selected channel that is no longer listed gives way to the first listed one', () => {
    const { props } = hero({ visible: [bare], visibleKeys: new Set(['c2']) });
    act(() => props.selection.set(channel));
    expect(screen.getAllByText('Canal Sem Guia').length).toBeGreaterThan(0);
    expect(screen.queryByText('SportsCenter')).toBeNull();
  });

  it('actions: Watch now (entry target), favourite, channel guide, options; a schedule slot opens the programme', () => {
    const a = actions();
    const { container } = hero({ actions: a, favourites: ['c1'], reminderKeys: new Set([`c1@${progs[1]!.start}`]) });
    const watch = screen.getByRole('button', { name: 'Watch now' });
    expect(watch.hasAttribute('data-nav-entry-target')).toBe(true);
    fireEvent.click(watch);
    expect(a.watch).toHaveBeenCalledWith(channel);
    fireEvent.click(screen.getByRole('button', { name: 'Remove PT: ESPN HD from favorites' }));
    expect(a.toggleFavourite).toHaveBeenCalledWith(channel);
    fireEvent.click(screen.getByRole('button', { name: 'Guide for PT: ESPN HD' }));
    expect(a.guide).toHaveBeenCalledWith(channel);
    fireEvent.click(screen.getByRole('button', { name: 'More options for PT: ESPN HD' }));
    expect(a.options).toHaveBeenCalledWith(channel);
    const next = within(container.querySelector('.live-hero__schedule') as HTMLElement).getByRole('button', { name: /^Up next, .*NBA, reminder set$/ });
    fireEvent.click(next);
    expect(a.programme).toHaveBeenCalledWith(progs[1], channel, true);
  });

  it('shows guide skeletons (not "no guide") while the guide is still loading', () => {
    const { container } = hero({ epg: undefined, guideLoading: true });
    expect(container.querySelector('.live-hero__skeleton-title')).toBeTruthy();
    expect(container.querySelector('.live-hero__noguide')).toBeNull();
  });

  it('the stage shows the protected-channel state for the channel being previewed', () => {
    hero({ ctl: controller({ key: 'c1', name: channel.name, url: channel.url, locked: true, channel }, 'locked') });
    expect(screen.getByRole('status').textContent).toMatch(/Protected channel/);
  });
});

describe('LivePreview (phone)', () => {
  it('controls carry no instructional text; the browser note is a quiet caption, not a box over the picture', () => {
    const ctl = controller({ key: 'c1', name: channel.name, url: channel.url, locked: false, channel });
    const { container } = render(<LivePreview ctl={ctl} now={now} guide={() => epg.nowNext('espn', now)} />);
    expect(container.querySelector('.live-preview__bar')?.textContent).toBe('');
    expect(container.querySelector('.live-preview__note')?.textContent).toMatch(/Android/);
    expect(container.querySelector('.live-stage__status')).toBeNull();
    expect(container.querySelector('.live-stage__overlay')?.textContent).toContain('SportsCenter');
  });
  it('renders nothing until a channel is previewed', () => {
    const { container } = render(<LivePreview ctl={controller(null)} now={now} guide={() => undefined} />);
    expect(container.innerHTML).toBe('');
  });
});

describe('LiveHero: a gap in the guide', () => {
  it('nothing on air but programmes later: category · country and the schedule, never "no guide"', () => {
    const later = new EpgIndex([{ channelId: 'espn', start: now + H, stop: now + 2 * H, title: 'Late Show' } as Programme]);
    const selection = new Selection<LiveChannel>();
    const { container } = render(<LiveHero ctl={controller(null)} selection={selection} visible={[channel]} visibleKeys={new Set(['c1'])} epg={later} now={now}
      guideLoading={false} favourites={[]} reminderKeys={new Set()} tagFor={() => undefined} actions={actions()} />);
    expect(container.querySelector('.live-hero__noguide')).toBeNull();
    expect(container.querySelector('.live-hero__meta')?.textContent).toMatch(/Sports/);
    expect(container.querySelectorAll('.live-hero__slot')).toHaveLength(1);
  });
});
