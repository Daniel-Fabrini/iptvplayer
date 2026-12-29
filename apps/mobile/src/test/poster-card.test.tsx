import { fireEvent, render, screen } from '@testing-library/react';
import { Artwork, Avatar, ChannelLogo, Hero, PosterCard, initials } from '@nexus/ui';
import { _resetLazyImages } from '../../../../packages/ui/src/components/lazyImage';

describe('PosterCard / Artwork', () => {
  it('draws the title once (under the art), with an initials placeholder instead of a fake poster', () => {
    const { container } = render(<PosterCard id="m1" title="The Gilded Hour" meta="2025 · Drama" />);
    expect(screen.getAllByText('The Gilded Hour')).toHaveLength(1);
    expect(container.querySelector('.nx-art__title')).toBeNull();
    expect(container.querySelector('.nx-art__mono')?.textContent).toBe('GH');
    expect(container.querySelector('img')).toBeNull();
  });

  it('uses real provider artwork when given, keeps the placeholder underneath as fallback', () => {
    const { container } = render(<PosterCard id="m1" title="Obsidian Coast" image="https://img.example/p.jpg" />);
    expect(container.querySelector('img')).toHaveAttribute('src', 'https://img.example/p.jpg');
    expect(container.querySelector('.nx-art__mono')?.textContent).toBe('OC');
  });

  it('labels the progress bar and the watched tick, and accepts a custom accessible name', () => {
    render(<PosterCard id="m1" title="X" progress={0.5} progressLabel="Progresso" watched watchedLabel="Visto" ariaLabel="X, visto" />);
    expect(screen.getByRole('progressbar', { name: 'Progresso' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'X, visto' })).toBeInTheDocument();
  });

  it('computes initials from letters and digits', () => {
    expect(initials('24')).toBe('2');
    expect(initials('Ação Total')).toBe('AT');
    expect(initials('')).toBe('');
  });

  it('IPTV names: initials skip country prefixes / suffixes and quality tags', () => {
    expect(initials('PT: Mock Aurora Generalistas 1 HD')).toBe('MA');
    expect(initials('PT | RTP 1 FHD')).toBe('R1');
    expect(initials('[PT] SIC Notícias HD')).toBe('SN');
    expect(initials('|UK| BBC One H.265')).toBe('BO');
    expect(initials('PT - Benfica TV 4K')).toBe('BT');
    expect(initials('FR ▎ TF1 UHD')).toBe('T');
    expect(initials('Canal+ Sport (FR)')).toBe('CS');
    expect(initials('ESPN² FHD 1080p')).toBe('E');
    expect(initials('Sport TV 1 Full HD')).toBe('ST');
    // Mixed-case words before a colon are titles, not country codes; a name made only of tags keeps them.
    expect(initials('Up: Altas Aventuras')).toBe('UA');
    expect(initials('HD')).toBe('H');
    expect(initials('PT:')).toBe('P');
  });

  it('Hero accepts provider artwork', () => {
    const { container } = render(<Hero id="h" title="Hero" image="https://img.example/h.jpg" />);
    expect(container.querySelector('img')).toHaveAttribute('src', 'https://img.example/h.jpg');
  });
});

/** Missing or broken artwork never leaves a broken image or an empty box: the initials placeholder shows. */
describe('initials fallback', () => {
  afterEach(() => _resetLazyImages());

  it('a poster whose image fails shows the initials on the Carbon placeholder (no broken image)', () => {
    const { container } = render(<PosterCard id="m9" title="Night Harbour" image="https://img.example/broken.jpg" />);
    const img = container.querySelector('img')!;
    fireEvent.error(img);
    expect(container.querySelector('img:not([hidden])')).toBeNull();
    expect(container.querySelector('.nx-art__mono')?.textContent).toBe('NH');
    // The placeholder is the design system's Carbon gradient, not a coloured fake poster.
    const bg = (container.querySelector('.nx-art') as HTMLElement).style.background;
    const [r, g, b] = (bg.match(/#([0-9A-F]{6})/i)![1]!.match(/../g)!).map((h) => parseInt(h, 16));
    expect(Math.max(r!, g!, b!)).toBeLessThanOrEqual(0x26); // Carbon: dark and neutral
    expect(Math.max(r!, g!, b!) - Math.min(r!, g!, b!)).toBeLessThanOrEqual(8);
  });

  it('artwork with a non-http or empty URL is the initials placeholder', () => {
    const { container } = render(<Artwork seed="x" title="Casa Azul" image="null" showTitle={false} monogram />);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('.nx-art__mono')?.textContent).toBe('CA');
  });

  it('the Hero without artwork (or with broken artwork) shows the title initials', () => {
    const { container } = render(<Hero id="h2" title="Golden Mile" image="https://img.example/broken-hero.jpg" />);
    fireEvent.error(container.querySelector('img')!);
    expect(container.querySelector('.nx-art__mono')?.textContent).toBe('GM');
  });

  it('a channel logo that fails shows the channel initials', () => {
    const { container } = render(<ChannelLogo name="Sport Prime" src="https://img.example/dead-logo.png" />);
    fireEvent.error(container.querySelector('img')!);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('.nx-logo__mono')?.textContent).toBe('SP');
  });

  it('a loaded channel logo hides the initials (never seen through a transparent logo); a failed one keeps them', () => {
    const { container } = render(<ChannelLogo name="Sport Prime" src="https://img.example/transparent-logo.png" />);
    const mono = () => container.querySelector('.nx-logo__mono')!;
    expect(mono()).not.toHaveClass('is-covered'); // while loading: the initials hold the tile
    fireEvent.load(container.querySelector('img')!);
    expect(container.querySelector('img')).toHaveClass('is-loaded');
    expect(mono()).toHaveClass('is-covered');
    expect(mono().textContent).toBe('SP');
  });

  it('channel logo initials ignore the country prefix and quality tag ("PT: Mock Aurora … HD" → MA, not PM)', () => {
    const { container } = render(<ChannelLogo name="PT: Mock Aurora Generalistas 1 HD" />);
    expect(container.querySelector('.nx-logo__mono')?.textContent).toBe('MA');
  });

  it('an avatar keeps its initial under the picture and when the picture fails', () => {
    const { container } = render(<Avatar name="inês" image="https://img.example/me.jpg" />);
    expect(container.querySelector('.nx-avatar__initial')?.textContent).toBe('I');
    fireEvent.error(container.querySelector('img')!);
    expect(container.querySelector('img')).toHaveAttribute('hidden');
    expect(container.querySelector('.nx-avatar__initial')?.textContent).toBe('I');
  });
});
