import { MAX_LIST_NAME, MAX_LISTS, MEDIA_LISTS_KEY, cleanListName, mediaLists, sanitizeMediaLists } from './mediaLists';
import { createBackup, openBackup, parseBackup, previewBackup, restoreBackup } from './backup';

const names = () => mediaLists.get().lists.map((l) => l.name);

describe('media lists store', () => {
  it('creates, renames and deletes lists; names are cleaned and empty names refused', () => {
    expect(mediaLists.get()).toEqual({ version: 1, lists: [] });
    const a = mediaLists.create('  Fim   de semana ')!;
    const b = mediaLists.create('Clássicos', 'xtvod:1')!;
    expect(mediaLists.create('   ')).toBeUndefined();
    expect(names()).toEqual(['Fim de semana', 'Clássicos']);
    expect(mediaLists.get().lists[1]!.items).toEqual(['xtvod:1']);
    expect(a).not.toBe(b);
    mediaLists.rename(a, 'Sábado');
    mediaLists.rename(b, '   '); // ignored
    expect(names()).toEqual(['Sábado', 'Clássicos']);
    mediaLists.remove(a);
    expect(names()).toEqual(['Clássicos']);
    expect(cleanListName('x'.repeat(200))).toHaveLength(MAX_LIST_NAME);
  });

  it('adds titles newest first without duplicates, removes and toggles them, and says which lists hold a title', () => {
    const id = mediaLists.create('Ver depois')!;
    const other = mediaLists.create('Família')!;
    mediaLists.add(id, 'm1');
    mediaLists.add(id, 'm2');
    mediaLists.add(id, 'm1');
    expect(mediaLists.get().lists[0]!.items).toEqual(['m2', 'm1']);
    mediaLists.toggle(other, 'm1');
    expect(mediaLists.listsWith('m1')).toEqual([id, other]);
    mediaLists.toggle(other, 'm1');
    mediaLists.removeItem(id, 'm2');
    expect(mediaLists.get().lists[0]!.items).toEqual(['m1']);
    expect(mediaLists.listsWith('m1')).toEqual([id]);
    // Unknown lists are ignored, never created by accident.
    mediaLists.add('nope', 'm9');
    expect(mediaLists.get().lists).toHaveLength(2);
  });

  it('undo puts a deleted list back in its place', () => {
    mediaLists.create('A'); const b = mediaLists.create('B')!; mediaLists.create('C');
    const snapshot = mediaLists.get().lists[1]!;
    mediaLists.remove(b);
    mediaLists.restore(snapshot, 1);
    expect(names()).toEqual(['A', 'B', 'C']);
    mediaLists.restore(snapshot, 0); // already there: nothing happens
    expect(names()).toEqual(['A', 'B', 'C']);
  });

  it('persists, survives corrupt or hand-edited storage, and caps the number of lists', () => {
    mediaLists.create('Guardada', 'm1');
    const raw = localStorage.getItem(MEDIA_LISTS_KEY)!;
    expect(JSON.parse(raw).version).toBe(1);
    localStorage.setItem(MEDIA_LISTS_KEY, '{not json');
    mediaLists.reload();
    expect(mediaLists.get().lists).toEqual([]);
    localStorage.setItem(MEDIA_LISTS_KEY, raw);
    mediaLists.reload();
    expect(names()).toEqual(['Guardada']);
    const messy = sanitizeMediaLists({
      lists: [
        { id: 'a', name: ' Ok ', items: ['x', 'x', 3, '', 'y'], createdAt: 5 },
        { id: 'a', name: 'duplicate id' },
        { id: '', name: 'no id' },
        { id: 'b', name: '   ' },
        { id: 'c', name: 42 },
        'junk',
      ],
    });
    expect(messy.lists).toEqual([{ id: 'a', name: 'Ok', items: ['x', 'y'], createdAt: 5, updatedAt: 5 }]);
    expect(sanitizeMediaLists(null).lists).toEqual([]);
    for (let i = 0; i < MAX_LISTS + 3; i++) mediaLists.create(`L${i}`);
    expect(mediaLists.get().lists).toHaveLength(MAX_LISTS);
  });

  it('is part of the backup: round trip, merge keeps lists on the device, replace takes the backup', async () => {
    const id = mediaLists.create('Clássicos', 'm1')!;
    const text = JSON.stringify(await createBackup());
    const content = await openBackup(parseBackup(text));
    expect(previewBackup(content).find((p) => p.part === 'lists')?.summary.counts.lists).toBe(1);

    localStorage.clear(); mediaLists.reload();
    mediaLists.create('Só aqui', 'm5');
    mediaLists.add(mediaLists.create('Outra')!, 'm6');
    let r = await restoreBackup(content, { mode: 'merge', parts: ['lists'], parentalAuthorised: false });
    expect(r.failed).toEqual([]);
    expect(names()).toEqual(['Só aqui', 'Outra', 'Clássicos']);
    expect(mediaLists.get().lists.find((l) => l.id === id)!.items).toEqual(['m1']);

    r = await restoreBackup(content, { mode: 'replace', parts: ['lists'], parentalAuthorised: false });
    expect(r.failed).toEqual([]);
    expect(names()).toEqual(['Clássicos']);
  });
});
