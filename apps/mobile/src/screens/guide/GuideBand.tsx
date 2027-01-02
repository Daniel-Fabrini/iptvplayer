import { useRef } from 'react';
import { catchupInfo, countryName } from '@nexus/core';
import { Badge, Icon, ProgressBar, Skeleton, useUiStrings } from '@nexus/ui';
import { formatTime, regionName, useLocale, useT } from '../../i18n';
import { runtime } from '../vodModel';
import type { PreviewController, PreviewStatus } from '../live/preview';
import { PreviewStage, usePreview, useRectReporting, useStatusText, type LivePreviewChannel } from '../live/LivePreview';
import { episodeLine, minutesLeft, programmeProgress, timeRange, useSelected, type Selection } from '../live/liveModel';
import { cellTime, minutesUntil } from './guideModel';
import type { GuideSelection } from './EpgGrid';

/**
 * The guide's preview band (TV, Module 5): the selected channel's 16:9 stage — Live TV's own (the native preview on
 * Android once focus has rested on a channel for a second, its real logo / initials otherwise; one preview at a time,
 * released before the player opens) — and what the selected cell says: channel number and name, the programme's
 * title, episode, time range, DIRETO and time left when it is on air (else when it starts or that it ended), its
 * genre, a short synopsis, and what follows it. Not focusable: the grid below is where the remote acts.
 */
export function GuideBand({ selection, ctl, now, guideLoading, dayLabel, onOpen }: {
  selection: Selection<GuideSelection>;
  ctl: PreviewController<LivePreviewChannel>;
  now: number;
  guideLoading: boolean;
  dayLabel: (t: number) => string;
  /** A tap on the stage: the channel full screen (the screen's play path). */
  onOpen: (c: GuideSelection['channel']) => void;
}) {
  const t = useT();
  const locale = useLocale();
  const strings = useUiStrings();
  const sel = useSelected(selection);
  const snap = usePreview(ctl);
  const box = useRef<HTMLDivElement>(null);
  const c = sel?.channel;
  const live = !!c && snap.channel?.key === c.key;
  const status: PreviewStatus = live ? snap.status : 'idle';
  useRectReporting(box, live && ctl.hasNative, false, [status, c?.key]);
  const statusText = useStatusText(status, live ? snap.error : undefined);
  if (!sel || !c) return <section className="guide-band guide-band--empty" aria-hidden="true"><Skeleton className="guide-band__stage-skeleton" /></section>;

  const fmt = (ms: number) => formatTime(ms, locale);
  const cell = sel.cell;
  const p = cell.kind === 'programme' ? cell.programme : undefined;
  const when = cellTime(cell, now);
  const episode = p ? episodeLine(p) : '';
  const left = p && when === 'live' ? minutesLeft(p, now) : 0;
  const until = p && when === 'future' ? minutesUntil(p, now) : 0;
  const today = dayLabel(now);
  const day = p ? dayLabel(p.start) : '';
  const catchup = catchupInfo(c);
  const meta = [t(`category.${c.cat}`), c.country ? regionName(c.country, locale, countryName(c.country)) : ''].filter(Boolean).join(' · ');

  return (
    // Not a live region: the focused cell already names the programme (announcing both would repeat every step).
    <section className={`guide-band is-${when}`} aria-label={t('guide.preview')}>
      <PreviewStage channel={c} status={status} statusText={statusText} boxRef={box} onOpen={() => onOpen(c)} className="guide-band__stage" />
      <div className="guide-band__body">
        <p className="guide-band__channel">
          {c.number !== undefined && <span className="guide-band__number">{c.number}</span>}
          <span className="guide-band__name">{c.name}</span>
          {catchup && <span className="guide-band__tag">{t('live.archiveBadge', { days: catchup.days })}</span>}
        </p>
        {p ? (
          <>
            <h2 className="guide-band__title">{p.title}</h2>
            <p className="guide-band__meta">
              {when === 'live' && <Badge tone="live">{t('home.live')}</Badge>}
              <span className="guide-band__time">{day && day !== today ? `${day} · ` : ''}{timeRange(p, fmt)}</span>
              {when === 'live' && <span>{left >= 60 ? t('vod.timeLeft', { time: runtime(left * 60, t) }) : t('live.minutesLeft', { count: Math.max(1, left) })}</span>}
              {when === 'future' && until < 3 * 60 && <span>{until >= 60 ? t('guide.startsInTime', { time: runtime(until * 60, t) }) : t('guide.startsIn', { count: Math.max(1, until) })}</span>}
              {when === 'past' && <span>{t('live.ended')}</span>}
              {episode && <span className="guide-band__episode">{episode}</span>}
              {p.category && <span className="guide-band__genre">{p.category}</span>}
            </p>
            {when === 'live' && <ProgressBar value={programmeProgress(p, now)} tone="live" className="guide-band__progress" label={strings.programmeProgress} />}
            {p.description && <p className="guide-band__synopsis">{p.description}</p>}
          </>
        ) : c.epgId && guideLoading ? (
          <div aria-label={t('live.loadingGuide')}><Skeleton className="guide-band__skeleton-title" /><Skeleton className="guide-band__skeleton-line" /></div>
        ) : (
          <>
            <h2 className="guide-band__title guide-band__title--none">{t('guide.noInfo')}</h2>
            <p className="guide-band__meta"><span>{meta}</span></p>
            <p className="guide-band__synopsis">{cell.kind === 'gap' ? t('guide.noInfoHint') : t('preview.noGuide')}</p>
          </>
        )}
      </div>
      <div className="guide-band__next">
        {sel.next ? (
          <>
            <p className="guide-band__next-label">{t('live.upNext')}<span className="guide-band__next-time">{dayLabel(sel.next.start) !== today ? `${dayLabel(sel.next.start)} · ` : ''}{fmt(sel.next.start)}</span></p>
            <p className="guide-band__next-title">{sel.next.title}</p>
            {episodeLine(sel.next) && <p className="guide-band__next-episode">{episodeLine(sel.next)}</p>}
          </>
        ) : (
          <p className="guide-band__next-label guide-band__next-label--none"><Icon name="guide" size={14} />{t('live.noUpcoming')}</p>
        )}
      </div>
    </section>
  );
}
