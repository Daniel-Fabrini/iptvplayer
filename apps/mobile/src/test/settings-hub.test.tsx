import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp } from './renderApp';
import { DemoRepository, SourcesRepository } from '../data/repository';
import { SourceManager } from '../sources/SourceManager';
import { runGuideJob } from '../sources/guide';
import { _resetProfiles, saveProfile, setParentalPin } from '../state/parentalPin';
import { localeStore } from '../i18n';
import { HUB_ENTRIES } from '../screens/settings/settingsModel';

/** Module 9 — the settings hub: grouped rows, real current values, every area reachable, TV / phone layouts. */
function setup(path = '/settings') {
  const manager = new SourceManager({ fetch: () => Promise.reject(new TypeError('Failed to fetch')), parseGuide: async (j) => runGuideJob(j) });
  return { manager, ...renderApp(path, new SourcesRepository(manager, new DemoRepository({ latency: 0, fail: false }))) };
}
const original = window.matchMedia;
beforeEach(() => { localeStore.set('en'); _resetProfiles(); });
afterEach(() => { window.matchMedia = original; });

describe('Settings hub (Module 9)', () => {
  it('groups every area and shows real current values (sources, updates, profile and PIN, language, version)', async () => {
    await setParentalPin('482916');
    saveProfile({ name: 'Rita', kind: 'child', blockedGroups: [], blockedCategories: [], blockedChannels: [] });
    const { manager } = setup();
    expect(await screen.findByRole('heading', { level: 1, name: 'Settings' })).toBeInTheDocument();
    for (const g of ['Sources and channels', 'Playback and language', 'Profiles and privacy', 'System']) expect(screen.getByRole('heading', { name: g })).toBeInTheDocument();

    const sources = within(screen.getByRole('region', { name: 'Sources and channels' }));
    expect(await sources.findByRole('button', { name: /^Sources.*Demo only/ })).toBeInTheDocument();
    await act(async () => { await manager.add({ type: 'm3u-url', name: 'Mine', url: 'https://p.test/l.m3u', declaredAuthorized: true }); });
    expect(await sources.findByRole('button', { name: /^Sources.*1 list/ })).toBeInTheDocument();
    expect(sources.getByRole('button', { name: /^Automatic updates.*Every 12 hours/ })).toBeInTheDocument();

    const profiles = within(screen.getByRole('region', { name: 'Profiles and privacy' }));
    expect(profiles.getByRole('button', { name: /^Parental controls & profiles.*PIN on · 2 profiles.*Main \(adult\)/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Language: English' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Player.*Channel preview on · Next episode plays by itself/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Reminders.*None/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^About & privacy.*Version test/ })).toBeInTheDocument();
  });

  it('every row opens its own page; the language row opens a sheet', async () => {
    const user = userEvent.setup();
    const { router } = setup();
    for (const e of HUB_ENTRIES.filter((x) => x.to)) {
      await act(() => router.navigate('/settings'));
      await screen.findByRole('heading', { level: 1, name: 'Settings' });
      const row = [...document.querySelectorAll<HTMLButtonElement>(`.set-hub__section--${e.group} button.set-row`)].find((b) => b.querySelector('.set-row__label')?.textContent === LABELS[e.id]);
      expect(row, e.id).toBeTruthy();
      await user.click(row!);
      expect(router.state.location.pathname, e.id).toBe(e.to);
    }
    await act(() => router.navigate('/settings'));
    await user.click(await screen.findByRole('button', { name: /^Language:/ }));
    expect(screen.getByRole('dialog', { name: 'Language' })).toBeInTheDocument();
    expect(screen.getAllByRole('radio')).toHaveLength(5); // Automatic + 4 languages
  });

  it('TV: two columns of groups (Sources and channels · System | Playback · Profiles); phones: one list in that order', async () => {
    window.matchMedia = ((q: string) => ({ matches: /min-width: 760px/.test(q), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as typeof window.matchMedia;
    setup();
    await screen.findByRole('heading', { level: 1, name: 'Settings' });
    const cols = [...document.querySelectorAll('.set-hub__col')];
    expect(cols).toHaveLength(2);
    expect([...cols[0]!.querySelectorAll('h2')].map((h) => h.textContent)).toEqual(['Sources and channels', 'System']);
    expect([...cols[1]!.querySelectorAll('h2')].map((h) => h.textContent)).toEqual(['Playback and language', 'Profiles and privacy']);
    expect(screen.getByText('Sources, player, profiles and privacy')).toBeInTheDocument(); // TV subtitle
  });
});

const LABELS: Record<string, string> = {
  sources: 'Sources', updates: 'Automatic updates', channels: 'Manage channels', organize: 'Organization', cleanup: 'List cleanup', sports: 'Sports', player: 'Player',
  reminders: 'Reminders', parental: 'Parental controls & profiles', backup: 'Backup & restore', diagnostics: 'Test my list', about: 'About & privacy',
};
