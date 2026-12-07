import { useDeferredValue, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { Channel, EpgIndex, MediaItem } from '@nexus/core';
import { ChannelLogo } from '@nexus/ui';
import { setPlaybackList } from '../state/liveContext';
import { formatTime, useLocale, useT } from '../i18n';
import { GUIDE_WINDOW_MS } from '../screens/guideLayout';
import { cardMeta } from '../screens/vodModel';
import { SearchSheet } from './Search';
import { remoteLikely } from './remoteNavigation';

const LIMIT = 8;
const MIN = 2;

/**
 * Home's search: channels, programmes (now and the next hours), films and series in one sheet.
 * Results are buttons (OK opens / plays); the list is capped per group so it stays fast on TV boxes.
 */
export function GlobalSearch({ open, onClose, query, onQuery, channels, epg, media, now }: {
  open: boolean; onClose: () => void; query: string; onQuery: (q: string) => void;
  channels: readonly Channel[]; epg?: EpgIndex; media: readonly MediaItem[]; now: number;
}) {
  const t = useT();
  const locale = useLocale();
  const navigate = useNavigate();
  // With a remote, typing shows the live suggestions under the field (above the on-screen keyboard);
  // Enter / the keyboard's search key shows every result. Touch and mouse see both at once.
  const [submitted, setSubmitted] = useState(false);
  const full = submitted || !remoteLikely();
  const q = useDeferredValue(query).trim().toLocaleLowerCase();
  const results = useMemo(() => {
    if (q.length < MIN) return undefined;
    const has = (s: string | undefined) => !!s && s.toLocaleLowerCase().includes(q);
    const ch = channels.filter((c) => has(c.name)).slice(0, LIMIT);
    const progs: { channel: Channel; title: string; start: number }[] = [];
    if (epg) {
      for (const c of channels) {
        if (progs.length >= LIMIT) break;
        if (!c.epgId) continue;
        const p = epg.range(c.epgId, now, now + GUIDE_WINDOW_MS).find((x) => has(x.title));
        if (p) progs.push({ channel: c, title: p.title, start: p.start });
      }
    }
    const movies = media.filter((m) => m.kind === 'movie' && has(m.title)).slice(0, LIMIT);
    const series = media.filter((m) => m.kind === 'series' && has(m.title)).slice(0, LIMIT);
    return { ch, progs, movies, series, total: ch.length + progs.length + movies.length + series.length };
  }, [q, channels, epg, media, now]);

  const play = (c: Channel) => { setPlaybackList(null); onClose(); navigate(`/player/live/${encodeURIComponent(c.key)}`); };
  const open$ = (m: MediaItem) => { onClose(); navigate(`/${m.kind === 'movie' ? 'cinema' : 'series'}?item=${encodeURIComponent(m.id)}`); };

  return (
    <SearchSheet open={open} onClose={onClose} value={query} onChange={(v) => { setSubmitted(false); onQuery(v); }} onSubmit={() => setSubmitted(true)}
      placeholder={t('search.placeholder')} label={t('search.title')}>
      {query.trim().length > 0 && query.trim().length < MIN && <p className="search-sheet__count">{t('search.minChars')}</p>}
      {full && results && results.total === 0 && <p className="search-sheet__count" role="status">{t('search.none', { query: query.trim() })}</p>}
      {full && results && results.total > 0 && (
        <div className="search-results" aria-live="polite">
          <Group title={t('search.channels')} items={results.ch} render={(c) => (
            <button type="button" className="search-result" onClick={() => play(c)}>
              <ChannelLogo name={c.name} src={c.logo} size={36} />
              <span className="search-result__text"><span>{c.name}</span>{c.group && <span className="search-result__meta">{c.group}</span>}</span>
            </button>
          )} keyOf={(c) => c.key} />
          <Group title={t('search.programmes')} items={results.progs} render={(p) => (
            <button type="button" className="search-result" onClick={() => play(p.channel)}>
              <ChannelLogo name={p.channel.name} src={p.channel.logo} size={36} />
              <span className="search-result__text"><span>{p.title}</span><span className="search-result__meta">{t('search.programmeAt', { time: formatTime(p.start, locale), channel: p.channel.name })}</span></span>
            </button>
          )} keyOf={(p) => `${p.channel.key}@${p.start}`} />
          <Group title={t('search.movies')} items={results.movies} render={(m) => <MediaResult m={m} onSelect={open$} />} keyOf={(m) => m.id} />
          <Group title={t('search.series')} items={results.series} render={(m) => <MediaResult m={m} onSelect={open$} />} keyOf={(m) => m.id} />
        </div>
      )}
    </SearchSheet>
  );
}

function MediaResult({ m, onSelect }: { m: MediaItem; onSelect: (m: MediaItem) => void }) {
  const meta = cardMeta(m);
  return (
    <button type="button" className="search-result" onClick={() => onSelect(m)}>
      <span className="search-result__text"><span>{m.title}</span>{meta && <span className="search-result__meta">{meta}</span>}</span>
    </button>
  );
}

function Group<T>({ title, items, render, keyOf }: { title: string; items: readonly T[]; render: (x: T) => React.ReactNode; keyOf: (x: T) => string }) {
  if (!items.length) return null;
  return (
    <section className="search-results__group" aria-label={title}>
      <h3>{title}</h3>
      <ul className="search-results__list">{items.map((x) => <li key={keyOf(x)}>{render(x)}</li>)}</ul>
    </section>
  );
}
