import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import type { Channel, MediaItem } from '@nexus/core';
import { Artwork, ChannelLogo, Icon } from '@nexus/ui';
import { useChannels, useEpg, useMedia } from '../data/DataContext';
import { useT } from '../i18n';
import { setPlaybackList } from '../state/liveContext';
import { useParental } from '../state/parentalPin';
import type { SuggestionKind } from './searchSuggestions';
import { buildIndex, searchIndex } from './tvSearchIndex';
import { titlesOf } from '../screens/titleVersions';
import './tvSearch.css';

/** Columns of the on-screen keyboard. */
export const KB_COLS = 6;
const DEBOUNCE_MS = 120;
const LIMIT_SINGLE = 60;
const LIMIT_MIXED = { channel: 6, movie: 12, series: 12 } as const;
const COLS = { channel: 3, movie: 6, series: 6 } as const;

interface Key { id: string; label: string; span: number; col: number }
type SectionKind = SuggestionKind;
type Item = { kind: 'channel'; channel: Channel } | { kind: 'movie' | 'series'; media: MediaItem };
interface Section { kind: SectionKind; items: Item[]; total: number; cols: number }

const LETTERS = 'abcdefghijklmnopqrstuvwxyz1234567890'.split('');
const ACCENTS = 'áàâãéêíóôõúç'.split('');

function row(chars: string[]): Key[] { return chars.map((c, i) => ({ id: c, label: c.toUpperCase(), span: 1, col: i })); }

/** The keyboard as rows of keys (each with its column and span, so Up/Down keep the column). */
function keyRows(accents: boolean, t: ReturnType<typeof useT>): Key[][] {
  const rows: Key[][] = [];
  for (let i = 0; i < LETTERS.length; i += KB_COLS) rows.push(row(LETTERS.slice(i, i + KB_COLS)));
  if (accents) for (let i = 0; i < ACCENTS.length; i += KB_COLS) rows.push(row(ACCENTS.slice(i, i + KB_COLS)));
  rows.push([
    { id: 'space', label: t('tvsearch.space'), span: 2, col: 0 },
    { id: 'del', label: t('tvsearch.delete'), span: 2, col: 2 },
    { id: 'clear', label: t('tvsearch.clear'), span: 1, col: 4 },
    { id: 'acc', label: 'áç', span: 1, col: 5 },
  ]);
  return rows;
}

const keyAt = (r: Key[], col: number) => r.find((k) => col >= k.col && col < k.col + k.span) ?? r[r.length - 1]!;

/**
 * Full-screen TV search: an in-app keyboard on the left (the system keyboard never opens: there is no
 * text field) and live results on the right, updated a moment after every key. D-pad moves across the
 * keys, OK types; Right from the last key column enters the results, Left from their first column comes
 * back to the key the viewer left. Back closes it and focus returns to the button that opened it. It
 * always starts empty: nothing typed is remembered.
 */
export function TvSearch({ open, onClose, kinds, title }: { open: boolean; onClose: () => void; kinds?: readonly SuggestionKind[]; title: string }) {
  const t = useT();
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const [query, setQuery] = useState('');
  const [q, setQ] = useState('');
  const [accents, setAccents] = useState(false);
  const lastKey = useRef('a');
  const lastResult = useRef<string | null>(null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      opener.current = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
      setQuery(''); setQ(''); setAccents(false); lastKey.current = 'a'; lastResult.current = null;
      if (typeof d.showModal === 'function') d.showModal(); else d.setAttribute('open', '');
      queueMicrotask(() => d.querySelector<HTMLElement>('[data-kb="a"]')?.focus({ preventScroll: true }));
    }
    if (!open && d.open) {
      if (typeof d.close === 'function') d.close(); else d.removeAttribute('open');
      const back = opener.current;
      opener.current = null;
      const a = document.activeElement;
      if (back?.isConnected && (!a || a === document.body || d.contains(a))) back.focus({ preventScroll: true });
    }
  }, [open]);

  useEffect(() => {
    if (query === q) return;
    const id = setTimeout(() => setQ(query), DEBOUNCE_MS);
    return () => clearTimeout(id);
  }, [query, q]);

  const sections = useSearchResults(open, q, kinds);
  const rows = useMemo(() => keyRows(accents, t), [accents, t]);

  const press = (id: string) => {
    lastKey.current = id;
    if (id === 'space') setQuery((s) => (s && !s.endsWith(' ') ? `${s} ` : s));
    else if (id === 'del') setQuery((s) => s.slice(0, -1));
    else if (id === 'clear') setQuery('');
    else if (id === 'acc') setAccents((a) => !a);
    else setQuery((s) => (s.length < 60 ? s + id : s));
  };

  const go = (sel: string) => {
    const el = ref.current?.querySelector<HTMLElement>(sel);
    if (!el) return false;
    el.focus({ preventScroll: true });
    el.scrollIntoView?.({ block: 'nearest' });
    return true;
  };
  const toResults = () => (lastResult.current && go(`[data-res="${lastResult.current}"]`)) || go('[data-res]');

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDialogElement>) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const el = document.activeElement as HTMLElement | null;
    const k = e.key;
    const stop = () => { e.preventDefault(); e.stopPropagation(); };
    // Typing on a physical keyboard / remote number keys.
    if (k.length === 1 && /[\p{L}\p{N} ]/u.test(k)) { stop(); setQuery((s) => (s.length < 60 ? s + k.toLocaleLowerCase() : s)); return; }
    if (k === 'Backspace') { stop(); setQuery((s) => s.slice(0, -1)); return; }
    if (!k.startsWith('Arrow')) return;
    stop();
    const kb = el?.dataset.kb;
    const res = el?.dataset.res;
    if (kb !== undefined) {
      const r = rows.findIndex((rr) => rr.some((x) => x.id === kb));
      if (r < 0) return;
      const i = rows[r]!.findIndex((x) => x.id === kb);
      const cur = rows[r]![i]!;
      lastKey.current = kb;
      if (k === 'ArrowLeft' && i > 0) go(`[data-kb="${rows[r]![i - 1]!.id}"]`);
      else if (k === 'ArrowRight') { if (i < rows[r]!.length - 1) go(`[data-kb="${rows[r]![i + 1]!.id}"]`); else toResults(); }
      else if (k === 'ArrowUp' && r > 0) go(`[data-kb="${keyAt(rows[r - 1]!, cur.col).id}"]`);
      else if (k === 'ArrowDown' && r < rows.length - 1) go(`[data-kb="${keyAt(rows[r + 1]!, cur.col).id}"]`);
      return;
    }
    if (res !== undefined) {
      const [s, i] = res.split(':').map(Number) as [number, number];
      const sec = sections[s];
      if (!sec) return;
      const col = i % sec.cols;
      lastResult.current = res;
      if (k === 'ArrowLeft') { if (col === 0) go(`[data-kb="${lastKey.current}"]`) || go('[data-kb]'); else go(`[data-res="${s}:${i - 1}"]`); return; }
      if (k === 'ArrowRight') { if (col < sec.cols - 1 && i + 1 < sec.items.length) go(`[data-res="${s}:${i + 1}"]`); return; }
      if (k === 'ArrowDown') {
        if (i + sec.cols < sec.items.length) { go(`[data-res="${s}:${i + sec.cols}"]`); return; }
        // Last row: the item below in the same row, else the next section (same column, clamped).
        const lastRowStart = sec.items.length - (sec.items.length % sec.cols || sec.cols);
        if (i < lastRowStart) { go(`[data-res="${s}:${sec.items.length - 1}"]`); return; }
        const next = sections[s + 1];
        if (next) go(`[data-res="${s + 1}:${Math.min(Math.round((col / sec.cols) * next.cols), next.items.length - 1)}"]`);
        return;
      }
      if (k === 'ArrowUp') {
        if (i - sec.cols >= 0) { go(`[data-res="${s}:${i - sec.cols}"]`); return; }
        const prev = sections[s - 1];
        if (!prev) return;
        const pc = Math.round((col / sec.cols) * prev.cols);
        const start = prev.items.length - (prev.items.length % prev.cols || prev.cols);
        go(`[data-res="${s - 1}:${Math.min(start + pc, prev.items.length - 1)}"]`);
      }
      return;
    }
    go(`[data-kb="${lastKey.current}"]`) || go('[data-kb]');
  };

  const navigate = useNavigate();
  const openItem = (it: Item) => {
    onClose();
    if (it.kind === 'channel') { setPlaybackList(null); navigate(`/player/live/${encodeURIComponent(it.channel.key)}`); return; }
    navigate(`/${it.kind === 'movie' ? 'cinema' : 'series'}?item=${encodeURIComponent(it.media.id)}`);
  };

  const heading = { channel: t('search.channels'), movie: t('search.movies'), series: t('search.series') };
  const empty = !query.trim();
  const total = sections.reduce((n, s) => n + s.total, 0);

  return (
    <dialog ref={ref} className="tvs" aria-label={title} onKeyDown={onKeyDown} onCancel={(e) => { e.preventDefault(); onClose(); }}>
      {open && (
        <div className="tvs__layout">
          <aside className="tvs__left" aria-label={t('tvsearch.keyboard')}>
            <div className="tvs__field" role="textbox" aria-readonly="true" aria-label={title} data-testid="tvs-query">
              <Icon name="search" size={28} />
              {query ? <span className="tvs__text">{query}<span className="tvs__caret" aria-hidden="true" /></span>
                : <span className="tvs__placeholder">{t('tvsearch.typeToSearch')}</span>}
            </div>
            <div className="tvs__keys" role="group" aria-label={t('tvsearch.keyboard')}>
              {rows.map((r, ri) => (
                <div className="tvs__row" key={ri}>
                  {r.map((k) => (
                    <button key={k.id} type="button" data-kb={k.id} style={{ gridColumn: `${k.col + 1} / span ${k.span}` }}
                      className={`tvs__key${k.span > 1 || k.id.length > 1 ? ' tvs__key--action' : ''}${k.id === 'acc' && accents ? ' is-on' : ''}`}
                      aria-label={k.id === 'acc' ? t('tvsearch.accents') : k.label} aria-pressed={k.id === 'acc' ? accents : undefined}
                      onClick={() => press(k.id)}>
                      {k.id === 'del' ? <><span aria-hidden="true">⌫</span> {k.label}</> : k.label}
                    </button>
                  ))}
                </div>
              ))}
            </div>
          </aside>
          <section className="tvs__right" aria-label={t('tvsearch.results')} aria-live="polite">
            <header className="tvs__head">
              <h2>{empty ? t('tvsearch.picks') : t('tvsearch.results')}</h2>
              {!empty && total > 0 && <span className="tvs__count">{t('tvsearch.count', { count: total })}</span>}
            </header>
            {!empty && q.trim() && total === 0 ? (
              <div className="tvs__empty" role="status">
                <Icon name="search" size={48} />
                <p className="tvs__empty-title">{t('tvsearch.none', { query: q.trim() })}</p>
                <p className="tvs__empty-hint">{t('tvsearch.noneHint')}</p>
              </div>
            ) : (
              sections.map((sec, si) => sec.items.length > 0 && (
                <section className="tvs__section" key={sec.kind} aria-label={heading[sec.kind]}>
                  {(!kinds || kinds.length > 1) && <h3>{heading[sec.kind]}</h3>}
                  <div className={`tvs__grid tvs__grid--${sec.kind === 'channel' ? 'channel' : 'poster'}`} style={{ gridTemplateColumns: `repeat(${sec.cols}, minmax(0, 1fr))` }}>
                    {sec.items.map((it, i) => <ResultCard key={it.kind === 'channel' ? it.channel.key : it.media.id} item={it} id={`${si}:${i}`} onOpen={openItem} />)}
                  </div>
                </section>
              ))
            )}
          </section>
        </div>
      )}
    </dialog>
  );
}

function ResultCard({ item, id, onOpen }: { item: Item; id: string; onOpen: (it: Item) => void }) {
  const epg = useEpg();
  if (item.kind === 'channel') {
    const c = item.channel;
    const now = epg.data && c.epgId ? epg.data.nowNext(c.epgId, Date.now())?.now?.title : undefined;
    return (
      <button type="button" className="tvs__card tvs__card--channel" data-res={id} onClick={() => onOpen(item)}>
        <span className="tvs__logo"><ChannelLogo name={c.name} src={c.logo} size={56} /></span>
        <span className="tvs__card-text"><span className="tvs__card-title">{c.name}</span>
          {(now || c.group) && <span className="tvs__card-meta">{now ?? c.group}</span>}</span>
      </button>
    );
  }
  const m = item.media;
  return (
    <button type="button" className="tvs__card tvs__card--poster" data-res={id} onClick={() => onOpen(item)} aria-label={m.title}>
      <Artwork seed={m.id} title={m.title} image={m.poster} showTitle={false} monogram />
      <span className="tvs__card-title">{m.title}</span>
    </button>
  );
}

/** Results per kind; lists are indexed once (folded keys), so each keypress is one cheap scan. */
function useSearchResults(open: boolean, q: string, kinds?: readonly SuggestionKind[]): Section[] {
  const channels = useChannels();
  const media = useMedia(); // already without the titles the active profile may not see
  const par = useParental();
  const want = (k: SuggestionKind) => !kinds || kinds.includes(k);
  const wantCh = want('channel'), wantMv = want('movie'), wantSr = want('series');
  const chIndex = useMemo(() => (open && wantCh ? buildIndex((channels.data ?? []).filter((c) => !par.hidden(c)), (c) => c.name) : undefined), [open, wantCh, channels.data, par]);
  // A title in several language versions is found once (titleVersions `titlesOf`; adult entries never join others).
  const titles = useMemo(() => (open && (wantMv || wantSr) ? titlesOf(media.data ?? []) : []), [open, wantMv, wantSr, media.data]);
  const mvIndex = useMemo(() => (open && wantMv ? buildIndex(titles.filter((m) => m.kind === 'movie'), (m) => m.title) : undefined), [open, wantMv, titles]);
  const srIndex = useMemo(() => (open && wantSr ? buildIndex(titles.filter((m) => m.kind === 'series'), (m) => m.title) : undefined), [open, wantSr, titles]);
  return useMemo(() => {
    const kindsOn = [wantCh && 'channel', wantMv && 'movie', wantSr && 'series'].filter(Boolean) as SectionKind[];
    const single = kindsOn.length === 1;
    const out: Section[] = [];
    for (const kind of kindsOn) {
      const limit = single ? LIMIT_SINGLE : LIMIT_MIXED[kind];
      const idx = kind === 'channel' ? chIndex : kind === 'movie' ? mvIndex : srIndex;
      if (!idx) continue;
      const found = q.trim() ? searchIndex(idx as never, q, limit) as { items: (Channel | MediaItem)[]; total: number }
        : { items: (idx.items as (Channel | MediaItem)[]).slice(0, single ? 18 : LIMIT_MIXED[kind]), total: 0 };
      const items: Item[] = found.items.map((x) => (kind === 'channel' ? { kind, channel: x as Channel } : { kind, media: x as MediaItem }));
      if (items.length) out.push({ kind, items, total: found.total, cols: single && kind === 'channel' ? 3 : COLS[kind] });
    }
    return out;
  }, [q, chIndex, mvIndex, srIndex, wantCh, wantMv, wantSr]);
}
