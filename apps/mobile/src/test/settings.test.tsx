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

  it('about page states no ads, the one-time purchase and local-only data', async () => {
    renderApp('/settings/about');
    expect(await screen.findByRole('heading', { name: 'Ads and payments' })).toBeInTheDocument();
    expect(screen.getByText(/no subscriptions\. The Google Play version/)).toBeInTheDocument();
    expect(screen.getByText(/stored only on this device/)).toBeInTheDocument();
  });
});

describe('design-system words follow the language', () => {
  it('error state retry button and splash are translated', async () => {
    const { localeStore } = await import('../i18n');
    const { DemoRepository } = await import('../data/repository');
    localeStore.set('pt-PT');
    renderApp('/live', new DemoRepository({ latency: 0, fail: true }));
    expect(await screen.findByText('Não foi possível carregar os canais')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tentar novamente' })).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Principal' })).toBeInTheDocument();
  });
});
