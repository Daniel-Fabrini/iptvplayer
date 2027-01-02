import { memo, type KeyboardEvent } from 'react';
import { Icon } from '@nexus/ui';
import { useT } from '../../i18n';
import { KB_ROWS, moveKey } from './searchModel';

export type KbEdge = 'up' | 'down' | 'left' | 'right';
const DIRS: Record<string, KbEdge> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };

/**
 * The on-screen keyboard of the TV search (A–Z, 0–9, Space, Delete, Clear), in the remote's own grid: arrows move
 * key by key keeping the column across rows (claimed here, so the app-wide controller stands back), OK types.
 * An arrow past the edge calls `onEdge` (Up: the search field; Right: the results). The key used last is marked
 * `data-kb-current`: Back from the results and Left from their first column return to it.
 */
export const SearchKeyboard = memo(function SearchKeyboard({ current, onKey, onFocusKey, onEdge }: {
  current: string; onKey: (id: string) => void; onFocusKey: (id: string) => void; onEdge: (edge: KbEdge) => void;
}) {
  const t = useT();
  const label = (id: string) => (id === 'space' ? t('searchPage.space') : id === 'del' ? t('searchPage.delete') : id === 'clear' ? t('searchPage.clear') : id.toUpperCase());
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const dir = DIRS[e.key];
    const id = (e.target as HTMLElement).dataset.kb;
    if (!dir || !id || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    const m = moveKey(id, dir);
    if ('key' in m) e.currentTarget.querySelector<HTMLElement>(`[data-kb="${m.key}"]`)?.focus({ preventScroll: true });
    else onEdge(m.edge);
  };
  return (
    <div className="search-kb" role="group" aria-label={t('searchPage.keyboard')} onKeyDown={onKeyDown}>
      {KB_ROWS.map((row, r) => (
        <div className="search-kb__row" key={r}>
          {row.map((k) => (
            <button key={k.id} type="button" data-kb={k.id} data-kb-current={k.id === current ? '' : undefined}
              data-nav-primary={k.id === 'a' ? '' : undefined}
              className={`search-kb__key${k.span > 1 ? ' search-kb__key--action' : ''}`} style={{ gridColumn: `${k.col + 1} / span ${k.span}` }}
              aria-label={label(k.id)} onClick={() => onKey(k.id)} onFocus={() => onFocusKey(k.id)}>
              {k.id === 'del' ? <><Icon name="backspace" size={16} /><span>{label(k.id)}</span></>
                : k.id === 'space' || k.id === 'clear' ? <span>{label(k.id)}</span> : label(k.id)}
            </button>
          ))}
        </div>
      ))}
    </div>
  );
});
