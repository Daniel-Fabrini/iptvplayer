import type { ReactNode } from 'react';
import { Button, IconButton, SearchField, Sheet } from '@nexus/ui';
import { useT } from '../i18n';
import { remoteLikely } from './remoteNavigation';

/**
 * Search entry point for TV-friendly screens: a button (never a text field in a navigation zone, so
 * arrow keys cannot pop the on-screen keyboard). OK opens the search sheet; with a query it shows it
 * and offers to clear it.
 */
export function SearchButton({ query, onOpen, onClear, className = '' }: { query?: string; onOpen: () => void; onClear?: () => void; className?: string }) {
  const t = useT();
  const q = query?.trim();
  return (
    <div className={`search-launch ${className}`}>
      <Button variant="secondary" icon="search" className={`search-launch__button${q ? ' is-active' : ''}`} onClick={onOpen}>
        {q ? t('search.current', { query: q }) : t('search.open')}
      </Button>
      {q && onClear && <IconButton icon="close" label={t('common.clearSearch')} onClick={onClear} />}
    </div>
  );
}

/**
 * The search sheet: one field (focused on open; with a remote it stays read-only until OK, see
 * remoteNavigation) and whatever results the screen renders. Back / Escape / "Show results" close it and
 * focus returns to the button that opened it.
 */
export function SearchSheet({ open, onClose, value, onChange, placeholder, label, children }: {
  open: boolean; onClose: () => void; value: string; onChange: (v: string) => void; placeholder: string; label: string; children?: ReactNode;
}) {
  const t = useT();
  return (
    <Sheet open={open} size="wide" title={t('search.title')} onClose={onClose} closeLabel={t('common.close')}>
      <div className="search-sheet">
        <SearchField data-autofocus placeholder={placeholder} aria-label={label} value={value}
          onChange={(e) => onChange(e.target.value)} onClear={() => onChange('')}
          onKeyDown={(e) => {
            // Enter while typing closes the keyboard; focus stays on the field (locked again with a remote).
            if (e.key === 'Enter' && !e.currentTarget.readOnly) { e.preventDefault(); const f = e.currentTarget; f.blur(); f.focus({ preventScroll: true }); }
          }} />
        {remoteLikely() && <p className="search-sheet__hint nx-muted">{t('search.hint')}</p>}
        {children}
        <Button block onClick={onClose}>{t('search.showResults')}</Button>
      </div>
    </Sheet>
  );
}
