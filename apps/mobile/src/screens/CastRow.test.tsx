import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
vi.mock('../data/castPhotos', () => ({ loadCastPhotos: vi.fn(async (p: unknown) => p) }));
import { CastRow } from './CastRow';
import { loadCastPhotos } from '../data/castPhotos';
import type { CastPerson } from '@nexus/core';

describe('CastRow', () => {
  it('shows provider names with initials avatars and nothing focusable', async () => {
    const { container } = render(<CastRow director="Fernando Meirelles" cast="Alexandre Rodrigues, Leandro Firmino" title="Cidade de Deus" year={2002} series={false} />);
    expect(screen.getByText('Alexandre Rodrigues')).toBeTruthy();
    expect(screen.getByText('FM')).toBeTruthy();
    expect(container.querySelectorAll('.cast-card')).toHaveLength(3);
    expect(container.querySelectorAll('button, [tabindex], a')).toHaveLength(0);
  });
  it('renders nothing without credits', () => {
    const { container } = render(<CastRow title="x" series={false} />);
    expect(container.innerHTML).toBe('');
  });
  it('starts right after first paint and shows each photo as soon as it arrives', async () => {
    let finish: (() => void) | undefined;
    vi.mocked(loadCastPhotos).mockImplementationOnce((people: CastPerson[], _t, _y, _s, _l, _sig, onUpdate) => {
      onUpdate?.(people.map((p, i) => (i === 0 ? { ...p, image: 'https://x/a.jpg' } : p)));
      return new Promise((r) => { finish = () => r(people); });
    });
    const t0 = Date.now();
    const { container } = render(<CastRow director="Fernando Meirelles" cast="A B" title="Cidade de Deus" series={false} />);
    await waitFor(() => expect(container.querySelector('img')?.getAttribute('src')).toBe('https://x/a.jpg'));
    expect(Date.now() - t0).toBeLessThan(300);
    expect(finish).toBeTypeOf('function');
  });
});
