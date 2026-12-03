import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp } from './renderApp';

describe('Settings and language', () => {
  it('switches the whole shell to European and Brazilian Portuguese and remembers it', async () => {
    renderApp('/settings');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('radio', { name: 'Português (Portugal)' }));
    const nav = screen.getByRole('navigation', { name: 'Principal' });
    expect(within(nav).getByText('Definições')).toBeInTheDocument();
    expect(within(nav).getByText('TV em direto')).toBeInTheDocument();
    expect(localStorage.getItem('nexus.locale.v1')).toBe('pt-PT');
    await user.click(screen.getByRole('radio', { name: 'Português (Brasil)' }));
    expect(within(nav).getByText('Configurações')).toBeInTheDocument();
    expect(within(nav).getByText('TV ao vivo')).toBeInTheDocument();
  });

  it('about page states no ads, no purchases and local-only data', async () => {
    renderApp('/settings/about');
    expect(await screen.findByRole('heading', { name: 'Ads and payments' })).toBeInTheDocument();
    expect(screen.getByText(/no in-app purchases/)).toBeInTheDocument();
    expect(screen.getByText(/stored only on this device/)).toBeInTheDocument();
  });
});
