import { render, screen } from '@testing-library/react';
import { Hero, PosterCard, initials } from '@nexus/ui';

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

  it('Hero accepts provider artwork', () => {
    const { container } = render(<Hero id="h" title="Hero" image="https://img.example/h.jpg" />);
    expect(container.querySelector('img')).toHaveAttribute('src', 'https://img.example/h.jpg');
  });
});
