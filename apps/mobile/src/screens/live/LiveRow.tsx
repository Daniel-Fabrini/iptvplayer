import { memo, useMemo, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import type { EpgIndex } from '@nexus/core';
import { countryName } from '@nexus/core';
import { ChannelLogo, Icon, IconButton, ProgressBar, useUiStrings } from '@nexus/ui';
import { formatTime, regionName, useLocale, useT } from '../../i18n';
import { programmeProgress, timeRange, useIsSelected, type LiveChannel, type Selection } from './liveModel';

export const LONG_PRESS_MS = 500;

/**
 * Remote / keyboard: a short OK plays the channel; holding OK (or the Menu / ContextMenu key) opens the
 * row options sheet — the same sheet a phone opens on long-press (guide, versions, add to list, lock).
 */
export function remoteRowKeys(open: () => void, rowClass = 'nx-channel__main') {
  let timer: ReturnType<typeof setTimeout> | undefined; let fired = false; let held = false;
  const clear = () => { if (timer) clearTimeout(timer); timer = undefined; };
  return {
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      if (e.key === 'ContextMenu' || e.key === 'Menu' || (e.key === 'm' && !e.ctrlKey && !e.metaKey && !e.altKey)) { e.preventDefault(); e.stopPropagation(); clear(); open(); return; }
      if (e.key !== 'Enter' || !(e.target as HTMLElement).classList.contains(rowClass)) return;
      e.preventDefault();
      if (e.repeat || held) return;
      held = true; fired = false; clear();
      timer = setTimeout(() => { fired = true; timer = undefined; open(); }, LONG_PRESS_MS);
    },
    onKeyUp: (e: KeyboardEvent<HTMLElement>) => {
      if (e.key !== 'Enter' || !held) return;
      held = false; clear();
      if (!fired && (e.target as HTMLElement).classList.contains(rowClass)) (e.target as HTMLElement).click();
      fired = false;
    },
    onBlur: () => { held = false; clear(); },
  };
}

/** Long-press on a phone card opens its options (contextmenu covers Android WebView; the timer covers the rest). */
export function longPress(open: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined; let fired = false; let x = 0, y = 0;
  const clear = () => { if (timer) clearTimeout(timer); timer = undefined; };
  const fire = () => { clear(); if (!fired) { fired = true; open(); } };
  return {
    onPointerDown: (e: PointerEvent) => { fired = false; x = e.clientX; y = e.clientY; clear(); timer = setTimeout(fire, LONG_PRESS_MS); },
    onPointerMove: (e: PointerEvent) => { if (Math.abs(e.clientX - x) > 10 || Math.abs(e.clientY - y) > 10) clear(); },
    onPointerUp: clear, onPointerCancel: clear, onPointerLeave: clear,
    onContextMenu: (e: MouseEvent) => { e.preventDefault(); fire(); },
    // Only the tap that ended the long-press is swallowed; a keyboard click (detail 0) never is. The handlers
    // live as long as the (memoised) row, so the flag is cleared by the next click whatever it was.
    onClickCapture: (e: MouseEvent) => { if (fired && e.detail !== 0) { e.preventDefault(); e.stopPropagation(); } fired = false; },
  };
}

/** What a row can do; one stable object for the whole list (rows are memoised). */
export interface RowActions {
  /** OK / tap: play (TV) or preview first (phone, with the preview on). */
  activate(c: LiveChannel): void;
  /** Remote focus rested on the row (TV): select it (preview hero, native preview after a pause). */
  focus(c: LiveChannel): void;
  /** Hold OK / Menu / long-press: the options sheet. */
  options(c: LiveChannel): void;
  toggleFavourite(c: LiveChannel): void;
  guide(c: LiveChannel): void;
}

export interface LiveRowProps {
  channel: LiveChannel;
  epg?: EpgIndex;
  now: number;
  /** tv: one focus stop, number column, favourite shown as a mark; card (phone / narrow): star + guide buttons. */
  variant: 'tv' | 'card';
  favorite: boolean;
  /** The channel watched last. */
  recent: boolean;
  unavailable: boolean;
  locked: boolean;
  /** Short provenance / catch-up tag ("Demo", "Catch-up 7 d"). */
  tag?: string;
  guideLoading: boolean;
  /** The screen's primary control (remote focus lands here when the screen opens). */
  primary: boolean;
  selection: Selection<LiveChannel>;
  actions: RowActions;
}

/**
 * One channel of the Live TV list: number (TV), logo (real image, initials while it loads or if it fails), name,
 * the programme on air with its time range and live progress, and what follows ("A seguir · 12:30 …"). A
 * channel without guide data shows its category and country in a quiet line instead (no empty bars).
 * Fixed height (the list is virtualised); the selected row keeps a Champagne mark while focus is elsewhere.
 */
export const LiveRow = memo(function LiveRow({ channel: c, epg, now, variant, favorite, recent, unavailable, locked, tag, guideLoading, primary, selection, actions }: LiveRowProps) {
  const t = useT();
  const locale = useLocale();
  const strings = useUiStrings();
  const selected = useIsSelected(selection, c.key);
  const tv = variant === 'tv';
  const nn = c.epgId && epg ? epg.nowNext(c.epgId, now) : undefined;
  const on = nn?.now;
  const next = nn?.next;
  const handlers = useMemo(() => ({ ...longPress(() => actions.options(c)), ...remoteRowKeys(() => actions.options(c)) }), [actions, c]);
  const fmt = (ms: number) => formatTime(ms, locale);
  const label = `${c.name}${tag ? ` (${tag})` : ''}${unavailable ? `, ${strings.unavailableLastTime}` : ''}${on ? `, ${strings.nowPlaying(on.title)}` : ''}${favorite ? `, ${t('live.isFavourite')}` : ''}`;
  // Without guide data only: category · country (rows with a programme never pay for it).
  const meta = () => [t(`category.${c.cat}`), c.country ? regionName(c.country, locale, countryName(c.country)) : ''].filter(Boolean).join(' · ');
  return (
    <div className={`live-row live-row--${variant} live-channel-with-guide nx-channel${selected ? ' is-selected is-previewing' : ''}${recent ? ' is-recent' : ''}${unavailable ? ' is-unavailable' : ''}${on ? '' : ' is-noguide'}`}
      {...handlers} onFocus={tv ? () => actions.focus(c) : undefined}>
      <button type="button" className="nx-channel__main live-row__main" onClick={() => actions.activate(c)} aria-label={label} data-nav-primary={primary ? '' : undefined}>
        {tv && <span className="live-row__num" aria-hidden="true">{c.number ?? ''}</span>}
        <ChannelLogo name={c.name} src={c.logo} size={tv ? 52 : 50} />
        <span className="live-row__text">
          <span className="live-row__head">
            <span className="live-row__name">{c.name}</span>
            {tag && <span className="live-row__tag">{tag}</span>}
            {locked && <Icon name="lock" size={14} className="live-row__lock" />}
            {tv && favorite && <Icon name="star" size={15} filled className="live-row__fav" />}
            {unavailable && <span className="live-row__warn"><Icon name="signalOff" size={13} /> {strings.unavailable}</span>}
          </span>
          {on ? (
            <>
              <span className="live-row__now"><span className="live-row__title">{on.title}</span><span className="live-row__time">{timeRange(on, fmt)}</span></span>
              <ProgressBar value={programmeProgress(on, now)} tone="live" className="live-row__progress" label={strings.programmeProgress} />
              {next && <span className="live-row__next">{t('live.nextAt', { time: fmt(next.start), title: next.title })}</span>}
            </>
          ) : c.epgId && guideLoading ? (
            <span className="live-row__skeleton" aria-hidden="true" />
          ) : next ? (
            // Nothing on air right now (a gap in the guide): what comes next, quietly.
            <span className="live-row__meta">{t('live.nextAt', { time: fmt(next.start), title: next.title })}</span>
          ) : (
            <span className="live-row__meta">{meta()}<span className="live-row__noguide">{t('live.noGuideShort')}</span></span>
          )}
        </span>
      </button>
      {!tv && (
        <>
          <button type="button" className={`nx-channel__fav live-row__star${favorite ? ' is-active' : ''}`} aria-pressed={favorite}
            aria-label={favorite ? strings.removeFavorite(c.name) : strings.addFavorite(c.name)} onClick={() => actions.toggleFavourite(c)}>
            <Icon name="star" size={20} filled={favorite} />
          </button>
          {c.epgId
            ? <IconButton icon="grid" size="md" className="live-guide-icon" label={t('live.guideFor', { name: c.name })} onClick={() => actions.guide(c)} />
            : <span className="live-guide-icon live-guide-icon--empty" aria-hidden="true" />}
        </>
      )}
    </div>
  );
});
