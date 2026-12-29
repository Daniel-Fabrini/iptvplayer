import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp } from './renderApp';

describe('Settings and language', () => {
  it('switches the whole shell to European and Brazilian Portuguese and remembers it', async () => {
    renderApp('/settings');
    const user = userEvent.setup();
    // Module 9: the language is chosen in a sheet opened from its row of the settings hub.
    await user.click(await screen.findByRole('button', { name: /^Language: Automatic/ }));
    await user.click(await screen.findByRole('radio', { name: 'Português (Portugal)' }));
    const nav = screen.getByRole('navigation', { name: 'Principal' });
    expect(within(nav).getByText('Definições')).toBeInTheDocument();
    expect(within(nav).getByText('Em direto')).toBeInTheDocument();
    expect(within(nav).getByText('Para si')).toBeInTheDocument();
    // The app header (TV) follows too: tabs, icon tabs (accessible names) and its actions.
    const header = screen.getByRole('navigation', { name: 'Navegação para TV' });
    for (const name of ['Para si', 'Em direto', 'Filmes', 'Séries', 'Guia', 'Desporto']) expect(within(header).getByRole('link', { name })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Abrir pesquisa' })).toBeInTheDocument();
    expect(localStorage.getItem('nexus.locale.v1')).toBe('pt-PT');
    expect(screen.getByRole('button', { name: 'Idioma: Português (Portugal)' })).toHaveAttribute('aria-haspopup', 'dialog');
    await user.click(screen.getByRole('button', { name: 'Idioma: Português (Portugal)' }));
    expect(await screen.findByRole('radio', { name: 'Português (Portugal)' })).toHaveAttribute('aria-checked', 'true');
    await user.click(screen.getByRole('radio', { name: 'Português (Brasil)' }));
    expect(within(nav).getByText('Configurações')).toBeInTheDocument();
    expect(within(nav).getByText('Ao vivo')).toBeInTheDocument();
    for (const name of ['Para você', 'Ao vivo', 'Filmes', 'Séries', 'Guia', 'Esportes']) expect(within(header).getByRole('link', { name })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Abrir busca' })).toBeInTheDocument();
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
