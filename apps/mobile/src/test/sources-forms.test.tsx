import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { FetchLike } from '@nexus/core';
import { renderApp } from './renderApp';
import { DemoRepository, SourcesRepository } from '../data/repository';
import { SourceManager } from '../sources/SourceManager';
import { runGuideJob } from '../sources/guide';
import { localeStore } from '../i18n';

/** Module 9 — the source form's inline checks, and no credential ever on screen. */
function setup(path: string, fetch: FetchLike = () => Promise.reject(new TypeError('Failed to fetch'))) {
  const manager = new SourceManager({ fetch, parseGuide: async (j) => runGuideJob(j) });
  return { manager, ...renderApp(path, new SourcesRepository(manager, new DemoRepository({ latency: 0, fail: false }))) };
}
beforeEach(() => localeStore.set('en'));

/** Everything a viewer (or a screenshot) could see: text, attributes and field values. */
const onScreen = () => [document.body.textContent ?? '', ...[...document.querySelectorAll('input, textarea')].map((i) => (i as HTMLInputElement).value),
  ...[...document.querySelectorAll('*')].flatMap((e) => [...e.attributes].map((a) => a.value))].join('\n');

describe('Add source form (Module 9)', () => {
  it('Xtream: shows a field’s message once it was edited and left, and a submit with problems adds nothing and goes to the first one', async () => {
    const user = userEvent.setup();
    const { manager } = setup('/sources/new');
    const server = await screen.findByLabelText('Server');
    await user.type(server, 'my provider:8080');
    expect(screen.queryByText(/Not a valid server address/)).toBeNull(); // still typing
    await user.click(screen.getByLabelText('Username'));
    expect(screen.getByText(/Not a valid server address/)).toBeInTheDocument();
    expect(server).toHaveAttribute('aria-invalid', 'true');
    expect(screen.queryByText('Required.')).toBeNull(); // the username was not edited yet

    await user.type(screen.getByLabelText('Username'), 'ana');
    await user.type(screen.getByLabelText('Password'), 'p@ss');
    await user.click(screen.getByText(/I declare that I am authorised/));
    await user.click(screen.getByRole('button', { name: 'Add source' }));
    expect((await manager.list()).map((s) => s.type)).toEqual(['demo']); // no request, nothing saved
    await waitFor(() => expect(document.activeElement).toBe(server));

    await user.clear(server);
    await user.type(server, 'provider.test:8080');
    expect(screen.queryByText(/Not a valid server address/)).toBeNull();
  });

  it('M3U link: only http(s) addresses; the password stays masked unless the viewer asks to see it', async () => {
    const user = userEvent.setup();
    const { manager } = setup('/sources/new');
    expect(await screen.findByLabelText('Password')).toHaveAttribute('type', 'password');
    await user.click(screen.getByRole('button', { name: 'Show password' }));
    expect(screen.getByLabelText('Password')).toHaveAttribute('type', 'text');
    await user.click(screen.getByRole('button', { name: 'Hide password' }));
    expect(screen.getByLabelText('Password')).toHaveAttribute('type', 'password');

    await user.click(screen.getByRole('tab', { name: 'M3U link' }));
    await user.type(screen.getByLabelText('Playlist address'), 'ftp://p.test/list.m3u');
    await user.tab();
    expect(screen.getByText('Use an address that starts with http:// or https://.')).toBeInTheDocument();
    await user.click(screen.getByText(/I declare that I am authorised/));
    await user.click(screen.getByRole('button', { name: 'Add source' }));
    expect((await manager.list()).map((s) => s.type)).toEqual(['demo']);
  });
});

describe('Credentials never reach the screen (Module 9)', () => {
  it('names, addresses, errors and the stored guide address are masked on Sources and the source page; connection fields start empty', async () => {
    const user = userEvent.setup();
    const fetch: FetchLike = async (url) => { throw new Error(`GET ${url} failed (user alice)`); };
    const { manager, router } = setup('/sources', fetch);
    const s = await manager.add({
      type: 'm3u-url', name: 'http://alice:s3cret@p.test/list', url: 'https://p.test/get.php?username=alice&password=s3cret&type=m3u_plus',
      epgUrl: 'https://epg.test/guide.xml?token=tok3n', declaredAuthorized: true,
    });
    await manager.sync(s.id).catch(() => undefined);
    expect(await screen.findByRole('button', { name: /^http:\/\/•••@p\.test\/list, Error/ })).toBeInTheDocument();
    expect(onScreen()).not.toMatch(/s3cret|tok3n|alice:/);

    await user.click(screen.getByRole('button', { name: /^http:\/\/•••@p\.test\/list/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/sources/${s.id}`));
    expect(await screen.findByRole('heading', { level: 1, name: 'http://•••@p.test/list' })).toBeInTheDocument();
    expect(await screen.findByText(/Saved address: https:\/\/epg\.test\/guide\.xml\?token=•••/)).toBeInTheDocument();
    expect(screen.getByLabelText('Playlist address')).toHaveValue(''); // the stored address is never put back in a field
    expect(screen.getByLabelText('Name')).toHaveValue('http://•••@p.test/list');
    expect(onScreen()).not.toMatch(/s3cret|tok3n|alice:/);
  });

  it('Xtream: once saved, the cleared password is shown masked and locked while the list imports, never as a missing field', async () => {
    const user = userEvent.setup();
    // The provider answers only when the test says so: the form stays on "importing" meanwhile.
    const pending: ((e: Error) => void)[] = [];
    let down = false;
    const fail = (e: Error) => { down = true; pending.splice(0).forEach((reject) => reject(e)); };
    const { manager } = setup('/sources/new', () => (down ? Promise.reject(new TypeError('Failed to fetch')) : new Promise((_, reject) => { pending.push(reject); })));
    await user.type(await screen.findByLabelText('Server'), 'http://provider.test:8080');
    await user.type(screen.getByLabelText('Username'), 'ana');
    await user.type(screen.getByLabelText('Password'), 'p@ss');
    await user.click(screen.getByText(/I declare that I am authorised/)); // the password field was edited and left
    await user.click(screen.getByRole('button', { name: 'Add source' }));

    await waitFor(() => expect(screen.getByLabelText('Password')).toBeDisabled());
    const pw = screen.getByLabelText('Password') as HTMLInputElement;
    expect(pw.value).toBe(''); // the secret left the form state
    expect(pw).toHaveAttribute('placeholder', '••••••••');
    expect(pw).not.toHaveAttribute('aria-invalid');
    expect(screen.queryByText('Required.')).toBeNull();
    expect(screen.getByRole('button', { name: 'Show password' })).toBeDisabled();
    expect((await manager.list()).map((s) => s.type)).toContain('xtream');

    fail(new TypeError('Failed to fetch')); // saved, then the import fails: still no "required" on the saved password
    expect(await screen.findByText(/The source was saved but couldn’t be synced/)).toBeInTheDocument();
    expect(screen.queryByText('Required.')).toBeNull();
    expect(screen.getByLabelText('Password')).toBeDisabled();
  });

  it('a restored Xtream source asks for its connection details in empty fields, the password masked', async () => {
    const { manager } = setup('/sources');
    const { idMap } = await manager.importFromBackup([{ id: 'x', name: 'Restored', type: 'xtream', enabled: true, authorization: { level: 'declared' }, settings: {} }], 'merge');
    renderApp(`/sources/${idMap.x}`, new SourcesRepository(manager, new DemoRepository({ latency: 0, fail: false })));
    expect((await screen.findAllByLabelText('Password')).every((i) => (i as HTMLInputElement).type === 'password' && (i as HTMLInputElement).value === '')).toBe(true);
    expect((screen.getAllByLabelText('Username') as HTMLInputElement[]).every((i) => i.value === '')).toBe(true);
  });
});
