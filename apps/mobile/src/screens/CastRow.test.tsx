import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
vi.mock('../data/castPhotos', () => ({ loadCastPhotos: vi.fn(async (p: unknown) => p) }));
import { CastRow } from './CastRow';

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
});
