import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp } from '../test/renderApp';
import { PLAYER_PREFS_KEY, playerPrefs } from '../state/playerPrefs';

beforeEach(() => playerPrefs.reset());
afterEach(() => { delete window.NexusAndroid; playerPrefs.reset(); });

describe('Settings → Player', () => {
  it('is linked from Settings', async () => {
    const user = userEvent.setup();
    const { router } = renderApp('/settings');
    await user.click(await screen.findByRole('button', { name: /^Player/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/settings/player'));
    expect(await screen.findByRole('heading', { name: 'Player' })).toBeInTheDocument();
  });

  it('in a browser, disables native-only options with a note instead of hiding them', async () => {
    renderApp('/settings/player');
    expect(await screen.findByRole('note')).toHaveTextContent('Only the NEXUS Android app uses these options');
    const buffer = screen.getByRole('radiogroup', { name: 'Buffer · Live TV' });
    expect(within(buffer).getByRole('radio', { name: /Stable connection/ })).toBeDisabled();
    expect(screen.getByLabelText('User-Agent')).toBeDisabled();
    // Options the web player honours stay enabled.
    expect(within(screen.getByRole('radiogroup', { name: 'Aspect ratio · Live TV' })).getByRole('radio', { name: 'Fill (crop)' })).toBeEnabled();
    expect(screen.getByRole('switch', { name: 'Play the next episode automatically' })).toBeEnabled();
  });

  it('saves validated choices and resets them', async () => {
    window.NexusAndroid = { play: vi.fn(), version: () => 'test' };
    const user = userEvent.setup();
    renderApp('/settings/player');
    const buffer = await screen.findByRole('radiogroup', { name: 'Buffer · Films and series' });
    await user.click(within(buffer).getByRole('radio', { name: /Unstable connection/ }));
    expect(playerPrefs.get().vod.bufferProfile).toBe('unstable');
    expect(playerPrefs.get().live.bufferProfile).toBe('auto');

    await user.click(within(screen.getByRole('radiogroup', { name: 'Buffer · Live TV' })).getByRole('radio', { name: /Custom/ }));
    const min = screen.getByLabelText('Minimum buffer (ms)');
    await user.clear(min);
    await user.type(min, '999999');
    await user.tab();
    expect(playerPrefs.get().live.custom.minMs).toBe(60_000);

    await user.click(screen.getByRole('switch', { name: 'Play the next episode automatically' }));
    expect(playerPrefs.get().autoNext).toBe(false);
    expect(localStorage.getItem(PLAYER_PREFS_KEY)).toContain('"autoNext":false');

    await user.click(screen.getByRole('button', { name: 'Reset to defaults' }));
    expect(playerPrefs.get().autoNext).toBe(true);
    expect(playerPrefs.get().vod.bufferProfile).toBe('auto');
  });

  it('validates headers and languages before saving', async () => {
    window.NexusAndroid = { play: vi.fn(), version: () => 'test' };
    const user = userEvent.setup();
    renderApp('/settings/player');
    const headers = await screen.findByLabelText('Extra HTTP headers');
    await user.type(headers, 'X-Token: abc{enter}Host: evil');
    await user.click(screen.getByRole('button', { name: 'Apply' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Line 2: this header name is not allowed.');
    expect(playerPrefs.get().headers).toEqual({});

    await user.clear(headers);
    await user.type(headers, 'X-Token: abc');
    await user.click(screen.getByRole('button', { name: 'Apply' }));
    expect(playerPrefs.get().headers).toEqual({ 'X-Token': 'abc' });

    const audio = screen.getByLabelText('Preferred audio language');
    await user.type(audio, 'portuguese!');
    await user.tab();
    expect(screen.getByText('Use a language code such as pt or en-GB.')).toBeInTheDocument();
    expect(playerPrefs.get().audioLanguage).toBe('');
    await user.clear(audio);
    await user.type(audio, 'pt');
    await user.tab();
    expect(playerPrefs.get().audioLanguage).toBe('pt');
  });

  it('never offers "Without asking" for external apps unless chosen in the player', async () => {
    window.NexusAndroid = { play: vi.fn(), version: () => 'test' };
    renderApp('/settings/player');
    const external = await screen.findByRole('radiogroup', { name: 'Open in another app' });
    expect(within(external).queryByRole('radio', { name: /Without asking/ })).toBeNull();
  });
});
