import { useEffect, useState, type FormEvent } from 'react';
import type { MediaItem } from '@nexus/core';
import { Button, CheckField, OptionList, Sheet, TextField } from '@nexus/ui';
import { mediaLists, useMediaLists, type MediaList } from '../../state/mediaLists';
import { RailItem } from '../../layout/common';
import { reorderFor, type CategoryOrder } from '../../layout/categoryOrder';
import { formatNumber, useT, type MessageKey } from '../../i18n';
import { ALL, FAVOURITES, SORT_KEYS, type RatingFilter, type SortKey } from '../vodModel';
import { listCategory } from './moviesModel';
import { titleIds } from '../titleVersions';

export const SORT_LABELS: Record<SortKey, MessageKey> = { added: 'vod.sortAdded', az: 'vod.sortAz', year: 'vod.sortYear', rating: 'vod.sortRating' };

export interface CategoryCounts { all: number; favourites: number; lists: ReadonlyMap<string, number>; genres: ReadonlyMap<string, number> }

/**
 * The Movies categories, one vertical list: All, Favourites, the viewer's lists (and "New list"), then the genres
 * with their real counts in the viewer's order (hold OK / Menu / long-press to reorganise). Used as the TV column
 * beside the poster grid and inside the categories sheet.
 */
export function CategoryItems({ value, onPick, counts, lists, order, itemClass, onNewList, labelClass }: {
  value: string; onPick: (category: string) => void; counts: CategoryCounts; lists: readonly MediaList[];
  order: CategoryOrder<string>; itemClass: string; labelClass: string; onNewList?: () => void;
}) {
  const t = useT();
  return (
    <>
      <RailItem className={itemClass} icon="grid" active={value === ALL} count={counts.all} onClick={() => onPick(ALL)}>{t('vod.all')}</RailItem>
      <RailItem className={itemClass} icon="star" active={value === FAVOURITES} count={counts.favourites || undefined} onClick={() => onPick(FAVOURITES)}>{t('vod.favourites')}</RailItem>
      <p className={labelClass}>{t('movies.myLists')}</p>
      {lists.map((l) => (
        <RailItem key={l.id} className={itemClass} icon="folder" active={value === listCategory(l.id)} count={counts.lists.get(l.id) ?? 0} onClick={() => onPick(listCategory(l.id))}>{l.name}</RailItem>
      ))}
      {onNewList && <RailItem className={`${itemClass} movies-new-list`} icon="plus" active={false} onClick={onNewList}>{t('movies.newList')}</RailItem>}
      {order.ordered.length > 0 && <p className={`${labelClass}${order.editing ? ' category-order-hint' : ''}`} aria-live="polite">{order.editing ? t('catOrder.hint') : t('vod.genres')}</p>}
      {order.ordered.map((g, i) => (
        <RailItem key={g} className={itemClass} active={value === g} count={counts.genres.get(g)} onClick={() => onPick(g)} reorder={reorderFor(order, g, i)}>{g}</RailItem>
      ))}
    </>
  );
}

/** Categories as a sheet (TV catalogue home, where the column is not shown). Picking one closes it. */
export function CategoriesSheet({ open, onClose, ...rest }: { open: boolean; onClose: () => void } & Parameters<typeof CategoryItems>[0]) {
  const t = useT();
  return (
    <Sheet open={open} title={t('movies.categories')} closeLabel={t('common.close')} onClose={onClose} className="movies-sheet movies-cat-sheet">
      <div className="movies-cat-sheet__list" role="group" aria-label={t('movies.categories')}>
        <CategoryItems {...rest} onPick={(c) => { rest.onPick(c); onClose(); }} onNewList={rest.onNewList ? () => { onClose(); rest.onNewList!(); } : undefined} />
      </div>
    </Sheet>
  );
}

export function SortSheet({ open, value, onPick, onClose }: { open: boolean; value: SortKey; onPick: (s: SortKey) => void; onClose: () => void }) {
  const t = useT();
  return (
    <Sheet open={open} title={t('vod.sort')} closeLabel={t('common.close')} onClose={onClose} className="movies-sheet">
      <OptionList label={t('vod.sort')} value={value} options={SORT_KEYS.map((k) => ({ value: k, label: t(SORT_LABELS[k]) }))} onChange={(v) => { onPick(v); onClose(); }} />
    </Sheet>
  );
}

/** Year and rating filters, with the real number of titles behind every option (empty options are left out). */
export function FiltersSheet({ open, years, ratings, year, rating, onYear, onRating, onClear, onClose }: {
  open: boolean; years: readonly { year: number; count: number }[]; ratings: readonly { value: Exclude<RatingFilter, ''>; count: number }[];
  year: number; rating: RatingFilter; onYear: (y: number) => void; onRating: (r: RatingFilter) => void; onClear: () => void; onClose: () => void;
}) {
  const t = useT();
  const ratingLabel = (r: RatingFilter) => (r === '' ? t('vod.anyRating') : r === 'none' ? t('vod.noRating') : t('vod.ratingAtLeast', { value: r }));
  const scored = ratings.some((r) => r.value !== 'none');
  return (
    <Sheet open={open} title={t('movies.filters')} closeLabel={t('common.close')} onClose={onClose} className="movies-sheet movies-filters">
      <div className="movies-filters__body">
        {scored && (
          <section className="stack-sm">
            <h3 className="nx-overline">{t('movies.rating')}</h3>
            <OptionList label={t('movies.rating')} value={rating}
              options={[{ value: '' as RatingFilter, label: t('vod.anyRating') }, ...ratings.map((r) => ({ value: r.value as RatingFilter, label: ratingLabel(r.value), detail: formatNumber(r.count) }))]}
              onChange={onRating} />
          </section>
        )}
        {years.length > 0 && (
          <section className="stack-sm">
            <h3 className="nx-overline">{t('movies.year')}</h3>
            <OptionList label={t('movies.year')} value={year}
              options={[{ value: 0, label: t('vod.allYears') }, ...years.map((y) => ({ value: y.year, label: String(y.year), detail: formatNumber(y.count) }))]}
              onChange={onYear} />
          </section>
        )}
        <div className="row movies-sheet__buttons">
          <Button variant="secondary" disabled={!year && !rating} onClick={onClear}>{t('vod.clearFilters')}</Button>
          <Button onClick={onClose}>{t('common.done')}</Button>
        </div>
      </div>
    </Sheet>
  );
}

/**
 * "Add to list": the viewer's lists as checkboxes for one title (each tick saves at once) and a field to create a
 * list that holds it. Without a title it is the "New list" sheet. The field opens the keyboard only on OK (remote).
 */
export function ListsSheet({ open, item, onClose, onCreated }: { open: boolean; item?: MediaItem; onClose: () => void; onCreated?: (id: string, name: string) => void }) {
  const t = useT();
  const { lists } = useMediaLists();
  const ids = item ? titleIds(item) : [];
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  useEffect(() => { if (open) { setName(''); setError(''); } }, [open, item?.id]);
  // The first list's checkbox takes focus (a remote lands on the choices, not on the close button); without lists,
  // the name field (with a remote it opens the keyboard only on OK).
  useEffect(() => {
    if (!open) return;
    const id = setTimeout(() => {
      const d = [...document.querySelectorAll<HTMLElement>('dialog[open].movies-lists-sheet')].at(-1);
      (d?.querySelector<HTMLElement>('.movies-lists__item input') ?? d?.querySelector<HTMLElement>('.movies-lists__create input'))?.focus({ preventScroll: true });
    }, 0);
    return () => clearTimeout(id);
  }, [open, item?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const create = (e: FormEvent) => {
    e.preventDefault();
    const id = mediaLists.create(name, item?.id);
    if (!id) { setError(t('movies.listNameRequired')); return; }
    const created = mediaLists.get().lists.find((l) => l.id === id)!;
    setName(''); setError('');
    onCreated?.(id, created.name);
    if (!item) onClose();
  };
  return (
    <Sheet open={open} title={item ? t('movies.addToList') : t('movies.newList')} closeLabel={t('common.close')} onClose={onClose} className="movies-sheet movies-lists-sheet">
      <div className="stack-sm movies-lists">
        {item && (lists.length ? <p className="nx-caption nx-muted">{t('movies.listSheetHint', { title: item.title })}</p> : <p className="nx-caption nx-muted">{t('movies.noListsYet')}</p>)}
        {item && lists.map((l) => (
          <div key={l.id} className="movies-lists__item">
            {/* A title with language versions is in a list when any version is; taking it out takes every version out. */}
            <CheckField checked={ids.some((id) => l.items.includes(id))} onChange={(v) => { if (v) mediaLists.add(l.id, item.id); else for (const id of ids) mediaLists.removeItem(l.id, id); }}>
              <span className="movies-lists__name">{l.name}</span>
              <span className="movies-lists__count">{t('vod.titles', { count: l.items.length })}</span>
            </CheckField>
          </div>
        ))}
        <form className="organize__create movies-lists__create" onSubmit={create}>
          <TextField label={t('movies.newListName')} value={name} maxLength={60} error={error || undefined} onChange={(e) => { setName(e.target.value); if (error) setError(''); }} />
          <Button type="submit" variant="secondary" icon="plus">{item ? t('movies.createAndAdd') : t('movies.createList')}</Button>
        </form>
        <Button block onClick={onClose}>{t('common.done')}</Button>
      </div>
    </Sheet>
  );
}

/** One list: rename it, or delete it (after a confirmation; the titles themselves are never deleted). */
export function ManageListSheet({ list, onClose, onDeleted, confirmKey = 'movies.deleteListConfirm' }: { list: MediaList | null; onClose: () => void; onDeleted: (name: string) => void; confirmKey?: MessageKey }) {
  const t = useT();
  const [name, setName] = useState(list?.name ?? '');
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { setName(list?.name ?? ''); setConfirming(false); setError(''); }, [list?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = (e: FormEvent) => {
    e.preventDefault();
    if (!list) return;
    if (!name.trim()) { setError(t('movies.listNameRequired')); return; }
    mediaLists.rename(list.id, name);
    onClose();
  };
  return (
    <Sheet open={!!list} title={t('movies.manageList')} closeLabel={t('common.close')} onClose={onClose} className="movies-sheet">
      {list && (
        <div className="stack-sm">
          <form className="organize__create" onSubmit={save}>
            <TextField label={t('movies.listName')} value={name} maxLength={60} error={error || undefined} onChange={(e) => setName(e.target.value)} />
            <Button type="submit" variant="secondary" icon="edit">{t('movies.rename')}</Button>
          </form>
          {confirming ? (
            <div className="movies-confirm" role="alertdialog" aria-label={t('movies.deleteList')}>
              <p>{t(confirmKey, { name: list.name })}</p>
              <div className="row movies-sheet__buttons">
                <Button variant="secondary" data-autofocus="" onClick={() => setConfirming(false)}>{t('common.cancel')}</Button>
                <Button icon="trash" className="movies-danger" onClick={() => { const n = list.name; mediaLists.remove(list.id); onDeleted(n); onClose(); }}>{t('movies.deleteList')}</Button>
              </div>
            </div>
          ) : (
            <Button variant="ghost" icon="trash" block className="movies-danger-ghost" onClick={() => setConfirming(true)}>{t('movies.deleteList')}</Button>
          )}
          <Button block onClick={onClose}>{t('common.done')}</Button>
        </div>
      )}
    </Sheet>
  );
}
