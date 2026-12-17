import { render, screen, within } from '@testing-library/react';
import { VirtualList } from './VirtualList';

it('exposes list size and position to assistive tech without invalid ARIA on the list', () => {
  const items = Array.from({ length: 500 }, (_, i) => `Channel ${i + 1}`);
  render(<VirtualList items={items} rowHeight={60} label="Channels" getKey={(x) => x} render={(x) => <button type="button">{x}</button>} />);
  const list = screen.getByRole('list', { name: 'Channels' });
  expect(list).not.toHaveAttribute('aria-rowcount'); // not allowed on role=list (axe: aria-allowed-attr)
  const rows = within(list).getAllByRole('listitem');
  expect(rows.length).toBeLessThan(items.length); // windowed
  expect(rows[0]).toHaveAttribute('aria-setsize', '500');
  expect(rows[0]).toHaveAttribute('aria-posinset', '1');
});
