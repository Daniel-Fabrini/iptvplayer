import { render, screen } from '@testing-library/react';
import { Chip, ChipRow } from '@nexus/ui';

/**
 * The chip row keeps the selected chip in view by scrolling only itself, sideways, and only when the row appears or
 * the selection changes. It used `scrollIntoView` after every render, which also scrolled the page to the chips: on
 * a phone, Filmes threw the viewer back up to the top whenever it re-rendered (more rails mounting during a fling,
 * a tap on a poster).
 */
const NAMES = ['All', 'Drama', 'Crime', 'Comedy', 'Horror'];
const CHIP_W = 100, GAP = 10, PAD = 16, ROW_W = 300;

function Screen({ selected, renders }: { selected: string; renders: number }) {
  return (
    <div className="page" data-renders={renders}>
      <ChipRow label="Genres">{NAMES.map((n) => <Chip key={n} selected={n === selected}>{n}</Chip>)}</ChipRow>
    </div>
  );
}

describe('ChipRow', () => {
  it('centres the selected chip inside the row only, when it appears or changes; never scrolls the page', () => {
    // A laid-out row ROW_W wide at x = 0; chips CHIP_W wide, GAP apart, after PAD, moved by the row's scrollLeft.
    const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) { return this.classList.contains('nx-chip-row') ? ROW_W : 0; });
    const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const row = this.closest('.nx-chip-row') as HTMLElement | null;
      if (this === row) return new DOMRect(0, 0, ROW_W, 40);
      const i = row ? [...row.children].indexOf(this) : -1;
      return new DOMRect(PAD + i * (CHIP_W + GAP) - (row?.scrollLeft ?? 0), 2, CHIP_W, 36);
    });
    const into = vi.spyOn(Element.prototype, 'scrollIntoView');
    const centre = (i: number) => PAD + i * (CHIP_W + GAP) + CHIP_W / 2 - ROW_W / 2;
    try {
      const { rerender } = render(<Screen selected="Comedy" renders={0} />);
      const row = screen.getByRole('group', { name: 'Genres' });
      expect(row.scrollLeft).toBe(centre(3));
      // The viewer swipes the row; the screen re-renders (more rails mounted, a poster focused…): the row stays put.
      row.scrollLeft = 0;
      rerender(<Screen selected="Comedy" renders={1} />);
      rerender(<Screen selected="Comedy" renders={2} />);
      expect(row.scrollLeft).toBe(0);
      // Another chip selected: that one comes to the middle.
      rerender(<Screen selected="Drama" renders={3} />);
      expect(row.scrollLeft).toBe(centre(1));
      expect(into).not.toHaveBeenCalled();
    } finally {
      width.mockRestore(); rect.mockRestore(); into.mockRestore();
    }
  });
});
