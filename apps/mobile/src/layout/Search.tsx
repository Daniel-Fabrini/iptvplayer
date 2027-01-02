import { useDeferredValue, useMemo, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Artwork, Button, ChannelLogo, IconButton, SearchField, Sheet } from '@nexus/ui';
import { useChannels, useMedia } from '../data/DataContext';
import { useT } from '../i18n';
import { setPlaybackList } from '../state/liveContext';
import { useParental } from '../state/parentalPin';
import { remoteLikely } from './remoteNavigation';
import { suggest, type Suggestion, type SuggestionKind } from './searchSuggestions';
import { titlesOf } from '../screens/titleVersions';
import { TvSearch } from './TvSearch';
import './search.css';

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

/** Which kinds a screen's search suggests by default (Live TV: channels; Cinema: films; Séries: series; Home: all). */
function kindsForPath(path: string): SuggestionKind[] | undefined {
  if (path.startsWith('/live')) return ['channel'];
  if (path.startsWith('/cinema')) return ['movie'];
  if (path.startsWith('/series')) return ['series'];
  return undefined;
}

/**
 * The search sheet: one field (focused on open; with a remote it stays read-only until OK, see
 * remoteNavigation), live suggestions right under it, and whatever results the screen renders.
 *
 * On a TV the on-screen keyboard covers the bottom half of the screen, so the sheet sits at the top and the
 * best few matches (channels / films / series, with logo or poster) are listed directly under the field,
 * above the keyboard: Down from the field selects one, OK opens / plays it. Enter (the keyboard's "search"
 * key) closes the keyboard and shows every result. Back / Escape / "Show results" close the sheet and focus
 * returns to the button that opened it.
 */
export function SearchSheet({ open, onClose, value, onChange, placeholder, label, children, suggestions, onSubmit, scope = 'screen' }: {
  open: boolean; onClose: () => void; value: string; onChange: (v: string) => void; placeholder: string; label: string; children?: ReactNode;
  /** Kinds to suggest while typing (default: by screen, or every kind for a global search); `false` for none. */
  suggestions?: readonly SuggestionKind[] | false;
  /** Enter / the keyboard's search key: the viewer wants every result. */
  onSubmit?: () => void;
  /** 'all': the global search (app header): channels, films and series together on every screen. */
  scope?: 'screen' | 'all';
}) {
  const t = useT();
  const { pathname } = useLocation();
  const [submitted, setSubmitted] = useState(false);
  const screenKinds = scope === 'all' ? undefined : kindsForPath(pathname);
  const kinds = suggestions === false ? false : suggestions ?? screenKinds;
  // TV / remote: full-screen search with the in-app keyboard (the system keyboard never opens).
  if (remoteLikely()) return <TvSearch open={open} onClose={onClose} kinds={screenKinds} title={label} />;
  return (
    <Sheet open={open} size="wide" className="nx-sheet--search" title={t('search.title')} onClose={onClose} closeLabel={t('common.close')}>
      <div className="search-sheet">
        <SearchField data-autofocus placeholder={placeholder} aria-label={label} value={value}
          onChange={(e) => { setSubmitted(false); onChange(e.target.value); }} onClear={() => { setSubmitted(false); onChange(''); }}
          onKeyDown={(e) => {
            // Enter while typing closes the keyboard; focus stays on the field (locked again with a remote).
            if (e.key === 'Enter' && !e.currentTarget.readOnly) {
              e.preventDefault(); const f = e.currentTarget; f.blur(); f.focus({ preventScroll: true });
              setSubmitted(true); onSubmit?.();
            }
          }} />
        {kinds !== false && !submitted && <SearchSuggestions query={value} kinds={kinds} onPicked={onClose} />}
        {children}
        {remoteLikely() && <p className="search-sheet__hint nx-muted">{t('search.hint')}</p>}
        <Button block onClick={onClose}>{t('search.showResults')}</Button>
      </div>
    </Sheet>
  );
}

/** The top matches as a compact list (thumbnail, title, type); the active profile's rules apply. */
function SearchSuggestions({ query, kinds, onPicked }: { query: string; kinds?: readonly SuggestionKind[]; onPicked: () => void }) {
  const t = useT();
  const navigate = useNavigate();
  const channels = useChannels();
  const media = useMedia(); // already without the titles the active profile may not see
  const par = useParental();
  const q = useDeferredValue(query);
  const visibleChannels = useMemo(() => (channels.data ?? []).filter((c) => !par.hidden(c)), [channels.data, par]);
  // A title in several language versions is suggested once (titleVersions `titlesOf`; adult entries never join others).
  const titles = useMemo(() => titlesOf(media.data ?? []), [media.data]);
  const items = useMemo(() => suggest(q, { channels: visibleChannels, media: titles, kinds }), [q, visibleChannels, titles, kinds]);
  if (!items.length) return null;
  const pick = (s: Suggestion) => {
    onPicked();
    if (s.kind === 'channel') { setPlaybackList(null); navigate(`/player/live/${encodeURIComponent(s.channel.key)}`); return; }
    navigate(`/${s.kind === 'movie' ? 'cinema' : 'series'}?item=${encodeURIComponent(s.id)}`);
  };
  const type = { channel: t('search.typeChannel'), movie: t('search.typeMovie'), series: t('search.typeSeries') };
  return (
    <section className="search-suggest" aria-label={t('search.suggestions')}>
      <ul className="search-suggest__list">
        {items.map((s) => (
          <li key={`${s.kind}:${s.id}`}>
            <button type="button" className="search-suggest__item" onClick={() => pick(s)}>
              <span className={`search-suggest__thumb search-suggest__thumb--${s.kind === 'channel' ? 'logo' : 'poster'}`} aria-hidden="true">
                {s.kind === 'channel'
                  ? <ChannelLogo name={s.title} src={s.image} size={36} />
                  : <Artwork seed={s.id} title={s.title} image={s.image} showTitle={false} monogram />}
              </span>
              <span className="search-suggest__title">{s.title}</span>
              <span className="search-suggest__type">{type[s.kind]}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
