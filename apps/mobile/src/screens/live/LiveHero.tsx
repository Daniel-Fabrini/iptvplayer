import { useRef } from 'react';
import type { EpgIndex, Programme } from '@nexus/core';
import { countryName } from '@nexus/core';
import { Button, Icon, IconButton, ProgressBar, Skeleton, useUiStrings } from '@nexus/ui';
import { formatTime, regionName, useLocale, useT } from '../../i18n';
import { runtime } from '../vodModel';
import type { PreviewController, PreviewStatus } from './preview';
import { PreviewStage, usePreview, useRectReporting, useStatusText, type LivePreviewChannel } from './LivePreview';
import { episodeLine, heroChannel, minutesLeft, programmeProgress, timeRange, upcoming, useSelected, type LiveChannel, type Selection } from './liveModel';

/** What the hero's actions do (the screen owns playback, favourites and the sheets). */
export interface HeroActions {
  /** "Watch now": full screen (the native preview, when running for this channel, is handed over). */
  watch(c: LiveChannel): void;
  toggleFavourite(c: LiveChannel): void;
  guide(c: LiveChannel): void;
  options(c: LiveChannel): void;
  /** The channel's versions ("Quality"): only offered when it has several. */
  versions?(c: LiveChannel): void;
  /** A programme of the schedule: its details sheet (reminder, catch-up). */
  programme(p: Programme, c: LiveChannel, isNext: boolean): void;
  /** Start the preview again after an error or a pause. */
  retry(c: LiveChannel): void;
}

/** Programmes listed under the actions: "Up next" and "Later" (more only where the screen is tall enough). */
const SCHEDULE = 2;

/**
 * Live TV preview hero (TV / wide screens, Module 2): the selected channel — the focused row, or the first of the
 * list while focus is elsewhere — as a 16:9 stage (native video on Android after focus rests on the row; its
 * real logo on a dark plate otherwise), then the programme on air in large type with its time range, live
 * progress, time left and synopsis, the actions (Watch now in gold, Favourite, Channel guide, More options)
 * and a compact schedule (Up next / Later, each opening the programme's details: reminders, catch-up). Every
 * word comes from the channel and the provider's guide; a channel without guide data says so once.
 * Remote: the pane is an aside zone (remoteNavigation.ts): Right from a row lands on Watch now, Left returns
 * to that row; Up / Down move between the actions and the schedule.
 */
export function LiveHero({ ctl, selection, visible, visibleKeys, epg, now, guideLoading, favourites, reminderKeys, tagFor, actions, qualityOf }: {
  ctl: PreviewController<LivePreviewChannel>;
  selection: Selection<LiveChannel>;
  visible: readonly LiveChannel[];
  visibleKeys: ReadonlySet<string>;
  epg?: EpgIndex;
  now: number;
  guideLoading: boolean;
  favourites: readonly string[];
  /** `channelKey@start` of programmes with a reminder. */
  reminderKeys: ReadonlySet<string>;
  /** Short provenance / catch-up tag of a channel ("Demo", "Catch-up 7 d"). */
  tagFor: (c: LiveChannel) => string | undefined;
  actions: HeroActions;
  /** The label of the version listed for a channel with several versions ("FHD"), else undefined. */
  qualityOf?: (c: LiveChannel) => string | undefined;
}) {
  const t = useT();
  const locale = useLocale();
  const strings = useUiStrings();
  const selected = useSelected(selection);
  const snap = usePreview(ctl);
  const box = useRef<HTMLDivElement>(null);
  const c = heroChannel(selected, visible, visibleKeys);
  // The video (and what the stage says about it) only for the channel the hero shows.
  const live = !!c && snap.channel?.key === c.key;
  const status: PreviewStatus = live ? snap.status : 'idle';
  useRectReporting(box, live && ctl.hasNative, false, [status, c?.key]);
  const statusText = useStatusText(status, live ? snap.error : undefined);
  if (!c) return null;

  const fmt = (ms: number) => formatTime(ms, locale);
  const nn = c.epgId && epg ? epg.nowNext(c.epgId, now) : undefined;
  const on = nn?.now;
  const schedule = upcoming(epg, c.epgId, now, SCHEDULE);
  const fav = favourites.includes(c.key);
  const tag = tagFor(c);
  const quality = qualityOf?.(c);
  const left = on ? minutesLeft(on, now) : 0;
  const leftLabel = left >= 60 ? t('vod.timeLeft', { time: runtime(left * 60, t) }) : t('live.minutesLeft', { count: Math.max(1, left) });
  const episode = on ? episodeLine(on) : '';
  const meta = [t(`category.${c.cat}`), c.country ? regionName(c.country, locale, countryName(c.country)) : ''].filter(Boolean).join(' · ');
  const canRetry = status === 'error' || status === 'stopped';

  return (
    <section className={`live-hero live-preview live-preview--split is-${status}`} aria-label={t('preview.label')}>
      <PreviewStage channel={c} status={status} statusText={statusText} boxRef={box} onOpen={() => actions.watch(c)} className="live-stage--hero" />
      <div className="live-hero__body">
        <p className="live-hero__channel">
          {c.number !== undefined && <span className="live-hero__number">{c.number}</span>}
          <span className="live-hero__name">{c.name}</span>
          {fav && <Icon name="star" size={13} filled className="live-hero__fav" />}
          {tag && <span className="live-hero__tag">{tag}</span>}
        </p>
        {on ? (
          <div className="live-hero__now">
            <h2 className="live-hero__title">{on.title}</h2>
            {episode && <p className="live-hero__episode">{episode}</p>}
            <p className="live-hero__meta">
              <span className="live-hero__time">{timeRange(on, fmt)}</span>
              <span>{leftLabel}</span>
              {on.category && <span className="live-hero__genre">{on.category}</span>}
            </p>
            <ProgressBar value={programmeProgress(on, now)} tone="live" className="live-hero__progress" label={strings.programmeProgress} />
            {on.description && <p className="live-hero__synopsis">{on.description}</p>}
          </div>
        ) : c.epgId && guideLoading ? (
          <div className="live-hero__now" aria-label={t('live.loadingGuide')}>
            <Skeleton className="live-hero__skeleton-title" />
            <Skeleton className="live-hero__skeleton-line" />
            <Skeleton className="live-hero__skeleton-line is-short" />
          </div>
        ) : (
          // No programme on air: category · country, and "no guide" only when nothing is listed later either.
          <div className="live-hero__now live-hero__now--noguide">
            <p className="live-hero__meta">{meta}</p>
            {!schedule.length && <p className="live-hero__noguide"><Icon name="guide" size={15} />{t('preview.noGuide')}</p>}
          </div>
        )}
        <div className="live-hero__actions">
          <Button size="lg" icon="play" className="live-hero__watch" data-nav-entry-target="" onClick={() => actions.watch(c)}>{t('live.watchNowShort')}</Button>
          {canRetry && <IconButton icon="refresh" className="live-hero__action" data-caption={status === 'stopped' ? t('preview.resume') : t('preview.retry')}
            label={status === 'stopped' ? t('preview.resume') : t('preview.retry')} onClick={() => actions.retry(c)} />}
          <IconButton icon="star" active={fav} className="live-hero__action" data-caption={fav ? t('detail.inFavourites') : t('vod.favourite')}
            label={fav ? strings.removeFavorite(c.name) : strings.addFavorite(c.name)} onClick={() => actions.toggleFavourite(c)} />
          {c.epgId && <IconButton icon="guide" className="live-hero__action" data-caption={t('live.channelGuide')} label={t('live.guideFor', { name: c.name })} onClick={() => actions.guide(c)} />}
          {quality && <IconButton icon="quality" className="live-hero__action" data-caption={t('variants.qualityOf', { label: quality })} label={`${t('variants.qualityOf', { label: quality })} · ${c.name}`} onClick={() => actions.versions?.(c)} />}
          <IconButton icon="more" className="live-hero__action" data-caption={t('live.moreOptions')} label={t('live.channelOptions', { name: c.name })} onClick={() => actions.options(c)} />
        </div>
        {schedule.length > 0 && (
          <ol className="live-hero__schedule" aria-label={t('live.guide')}>
            {schedule.map((p, i) => {
              const reminder = reminderKeys.has(`${c.key}@${p.start}`);
              return (
                <li key={p.start} className="live-hero__slot-item">
                  <button type="button" className="live-hero__slot" onClick={() => actions.programme(p, c, i === 0)}
                    aria-label={`${i === 0 ? t('live.upNext') : t('live.later')}, ${fmt(p.start)}, ${p.title}${reminder ? `, ${t('live.reminderOn')}` : ''}`}>
                    <span className="live-hero__slot-when">
                      <span className="live-hero__slot-label">{i === 0 ? t('live.upNext') : t('live.later')}</span>
                      <span className="live-hero__slot-time">{fmt(p.start)}</span>
                      {reminder && <Icon name="bell" size={13} className="live-hero__slot-bell" />}
                    </span>
                    <span className="live-hero__slot-title">{p.title}</span>
                  </button>
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </section>
  );
}
