import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { Channel, Programme } from '@nexus/core';
import { LivePreview, type LivePreviewChannel } from './LivePreview';
import type { PreviewController } from './preview';

const channel = { key: 'c1', name: 'ESPN', url: 'http://x/1', epgId: 'espn', number: 7 } as unknown as Channel;
const snap = { channel: { key: 'c1', name: 'ESPN', url: 'http://x/1', channel }, status: 'playing', muted: false };
const ctl = {
  subscribe: () => () => {}, hasNative: false,
  get: () => snap,
  open() {}, select() {}, stop() {}, toggleMute() {},
} as unknown as PreviewController<LivePreviewChannel>;
const H = 3600_000;
const now = Date.now();
const p = (i: number, title: string, description?: string): Programme =>
  ({ channelId: 'espn', start: now - H / 2 + i * H, stop: now + H / 2 + i * H, title, description }) as Programme;
const progs = [p(0, 'SportsCenter', 'Os destaques do dia.'), p(1, 'NBA'), p(2, 'NFL'), p(3, 'Tennis'), p(4, 'Golf'), p(5, 'Extra')];

describe('LivePreview (TV pane)', () => {
  it('shows a mini guide: now (badge, progress, synopsis) + next items, without instructional hints', () => {
    const { container } = render(<LivePreview ctl={ctl} layout="split" guideLoading={false}
      guide={() => ({ now: progs[0], next: progs[1], progress: 0.5 })} upcoming={() => progs} />);
    const items = container.querySelectorAll('.live-schedule__item');
    expect(items).toHaveLength(5);
    expect(items[0]!.classList.contains('is-now')).toBe(true);
    expect(items[0]!.querySelector('.live-schedule__badge')).toBeTruthy();
    expect(items[0]!.querySelector('.live-preview__progress')).toBeTruthy();
    expect(screen.getByText('Os destaques do dia.')).toBeTruthy();
    expect(screen.getByText('Golf')).toBeTruthy();
    expect(screen.queryByText('Extra')).toBeNull();
    expect(container.querySelector('.live-preview__hint')).toBeNull();
    expect(container.textContent).not.toMatch(/OK|Menu|full screen|tela cheia/i);
  });
  it('shows the no-guide state when the channel has no EPG', () => {
    const { container } = render(<LivePreview ctl={ctl} layout="split" guideLoading={false}
      guide={() => ({ progress: 0 })} upcoming={() => []} />);
    expect(container.querySelector('.live-schedule')).toBeNull();
    expect(container.querySelector('.live-preview__muted')?.textContent).toBeTruthy();
  });
  it('phone controls carry no instructional text', () => {
    const { container } = render(<LivePreview ctl={ctl} layout="phone" guideLoading={false} guide={() => undefined} />);
    expect(container.querySelector('.live-preview__bar')?.textContent).toBe('');
  });
});
