import { BackupError, createBackup, openBackup, parseBackup, previewBackup, restoreBackup } from './backup';
import { library } from './library';
import { localeStore } from '../i18n';
import { _resetProfiles, getLockedChannels, listProfiles, parental, saveProfile, setChannelLocked, setParentalPin } from './parentalPin';

beforeEach(() => { _resetProfiles(); });

describe('backup format', () => {
  it('round-trips favourites, progress, language, view filters and locks without a password', async () => {
    library.toggleFavoriteChannel('ch-1');
    library.saveProgress('movie-1', 600, 6000);
    localeStore.set('pt-BR');
    localStorage.setItem('nexus.live.country.v1', JSON.stringify('BR'));
    setChannelLocked('ch-9', true);
    const text = JSON.stringify(await createBackup());
    expect(text).not.toMatch(/"hash"|"salt"/); // PIN material is never exported

    localStorage.clear(); library.reload(); localeStore.reload();
    expect(library.get().favoriteChannels).toEqual([]);
    const file = parseBackup(text);
    const content = await openBackup(file);
    expect(previewBackup(content).find((p) => p.part === 'library')?.summary.counts.favoriteChannels).toBe(1);
    const r = await restoreBackup(content, { mode: 'merge', parentalAuthorised: false });
    expect(r.failed).toEqual([]);
    expect(library.get().favoriteChannels).toEqual(['ch-1']);
    expect(library.get().progress['movie-1']?.position).toBe(600);
    expect(localeStore.get()).toBe('pt-BR');
    expect(localStorage.getItem('nexus.live.country.v1')).toBe('"BR"');
    expect(getLockedChannels()).toEqual(['ch-9']);
  });

  it('encrypts everything with a password and rejects a wrong one', async () => {
    library.toggleFavoriteChannel('secret-channel');
    const file = await createBackup({ password: 'correct horse' });
    const text = JSON.stringify(file);
    expect(text).not.toContain('secret-channel');
    const parsed = parseBackup(text);
    await expect(openBackup(parsed)).rejects.toMatchObject({ code: 'password-required' });
    await expect(openBackup(parsed, 'wrong password')).rejects.toMatchObject({ code: 'wrong-password' });
    const content = await openBackup(parsed, 'correct horse');
    expect(JSON.stringify(content)).toContain('secret-channel');
  }, 20_000);

  it('includes player settings', async () => {
    const content = await openBackup(parseBackup(JSON.stringify(await createBackup())));
    expect(previewBackup(content).map((p) => p.part)).toContain('player');
    expect((await restoreBackup(content, { mode: 'merge', parentalAuthorised: false })).failed).toEqual([]);
  });

  it('rejects short passwords', async () => {
    await expect(createBackup({ password: 'short' })).rejects.toBeInstanceOf(BackupError);
  });

  it.each([
    ['not json', 'hello', 'invalid'],
    ['other json', '{"a":1}', 'invalid'],
    ['newer version', JSON.stringify({ format: 'nexus-backup', version: 99, parts: {} }), 'too-new'],
    ['no content', JSON.stringify({ format: 'nexus-backup', version: 1 }), 'invalid'],
    ['bad encryption header', JSON.stringify({ format: 'nexus-backup', version: 1, encrypted: { kdf: 'PBKDF2-SHA256', iterations: 1, salt: 'a', iv: 'b', data: 'c' } }), 'invalid'],
  ])('rejects %s', (_n, text, code) => {
    expect(() => parseBackup(text)).toThrow(expect.objectContaining({ code }) as Error);
  });

  it('a corrupted encrypted payload reports wrong password / damaged, never crashes', async () => {
    const file = await createBackup({ password: 'correct horse' });
    const data = file.encrypted!.data;
    file.encrypted!.data = (data[0] === 'A' ? 'B' : 'A') + data.slice(1);
    await expect(openBackup(parseBackup(JSON.stringify(file)), 'correct horse')).rejects.toMatchObject({ code: 'wrong-password' });
  }, 20_000);

  it('ignores unknown and malformed fields inside parts', async () => {
    const text = JSON.stringify({ format: 'nexus-backup', version: 1, parts: {
      library: { favoriteChannels: ['ok', 42, { x: 1 }], evil: ['x'], progress: { a: { position: 'NaN' }, b: { position: 5, duration: 50, updatedAt: 1 } } },
      view: { 'nexus.live.country.v1': '"PT"', 'nexus.parental.pin.v1': 'x', 'nexus.live.filter.v1': '{not json' },
      language: 'xx-XX',
    } });
    const r = await restoreBackup(await openBackup(parseBackup(text)), { mode: 'merge', parentalAuthorised: false });
    expect(r.failed).toEqual([]);
    expect(library.get().favoriteChannels).toEqual(['ok']);
    expect(Object.keys(library.get().progress)).toEqual(['b']);
    expect((library.get() as unknown as Record<string, unknown>).evil).toBeUndefined();
    expect(localStorage.getItem('nexus.parental.pin.v1')).toBeNull();
    expect(localStorage.getItem('nexus.live.filter.v1')).toBeNull();
    expect(localeStore.get()).toBe('en');
  });

  it('restoring parental settings needs the PIN on a protected device; child profiles need a PIN', async () => {
    await setParentalPin('482916');
    saveProfile({ name: 'Kids', kind: 'child', blockedGroups: ['Sports'], blockedCategories: [], blockedChannels: [] });
    const content = await openBackup(parseBackup(JSON.stringify(await createBackup())));
    _resetProfiles();
    const denied = await restoreBackup(content, { mode: 'merge', parentalAuthorised: false });
    expect(denied.failed.map((f) => f.part)).toEqual(['parental']);
    expect(listProfiles()).toHaveLength(1);
    await restoreBackup(content, { mode: 'merge', parentalAuthorised: true });
    expect(listProfiles().map((p) => p.name)).toContain('Kids');
    expect(parental().profile.kind).toBe('adult'); // restore never switches profile
  });
});
