import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp } from './renderApp';
import { library } from '../state/library';
import { createBackup } from '../state/backup';

describe('backup screen', () => {
  it('previews a backup file and restores only after confirmation', async () => {
    library.toggleFavoriteChannel('fav-1');
    const text = JSON.stringify(await createBackup());
    localStorage.clear(); library.reload();
    const user = userEvent.setup();
    renderApp('/settings/backup');
    await user.upload(await screen.findByTestId('backup-file'), new File([text], 'b.json', { type: 'application/json' }));
    expect(await screen.findByText('This backup contains')).toBeInTheDocument();
    expect(screen.getByText('Favourites, history and progress')).toBeInTheDocument();
    expect(library.get().favoriteChannels).toEqual([]); // nothing changed yet
    await user.click(screen.getByRole('button', { name: 'Restore' }));
    await waitFor(() => expect(library.get().favoriteChannels).toEqual(['fav-1']));
    expect(await screen.findByText(/Restored:/)).toBeInTheDocument();
  });

  it('explains invalid files', async () => {
    const user = userEvent.setup();
    renderApp('/settings/backup');
    await user.upload(await screen.findByTestId('backup-file'), new File(['nope'], 'x.json', { type: 'application/json' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('not a valid NEXUS backup');
  });
});

describe('saving a backup in the Android shell', () => {
  it('hands the file to the native save picker and reports the result', async () => {
    const { saveTextFile } = await import('../layout/saveFile');
    const saveDocument = vi.fn((_n: string, _m: string, _t: string) => { setTimeout(() => window.__nexusSaveResult?.(true), 0); return true; });
    window.NexusAndroid = { play: () => true, version: () => 't', saveDocument };
    await expect(saveTextFile('nexus-backup-x.json', '{}')).resolves.toBeUndefined();
    expect(saveDocument).toHaveBeenCalledWith('nexus-backup-x.json', 'application/json', '{}');
    saveDocument.mockImplementation(() => { setTimeout(() => window.__nexusSaveResult?.(false, 'cancelled'), 0); return true; });
    await expect(saveTextFile('nexus-backup-x.json', '{}')).rejects.toThrow('cancelled');
    delete window.NexusAndroid;
  });
});
