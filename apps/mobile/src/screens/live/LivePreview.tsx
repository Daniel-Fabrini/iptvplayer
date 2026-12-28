import React, { useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import type { Channel, Programme } from '@nexus/core';
import { IconButton, primaryImageSrc } from '@nexus/ui';
import { nativeBridge } from '../../native/bridge';
import { formatTime, useLocale, useT } from '../../i18n';
import { previewRect, rectReporter, type PreviewChannel, type PreviewController, type PreviewSnapshot } from './preview';

/** A channel in the preview, with the Live TV channel it stands for. */
export interface LivePreviewChannel extends PreviewChannel { channel: Channel }

export function usePreview<C extends PreviewChannel>(ctl: PreviewController<C>): PreviewSnapshot<C> {
  return useSyncExternalStore(ctl.subscribe, ctl.get, ctl.get);
}

const scrollParent = (el: HTMLElement | null): HTMLElement | null => {
  for (let p = el?.parentElement; p; p = p.parentElement) {
    const o = getComputedStyle(p).overflowY;
    if (o === 'auto' || o === 'scroll') return p;
  }
  return null;
};

/**
 * Phone: the preview appears above a list that may already be scrolled. It is inserted in the flow at the top,
 * so the scroller moves by its height to keep the tapped card where it was.
 */
function useKeepListPosition(section: React.RefObject<HTMLElement | null>, shown: boolean) {
  useLayoutEffect(() => {
    if (!shown) return;
    const scroller = scrollParent(section.current);
    const h = section.current?.offsetHeight ?? 0;
    if (scroller && scroller.scrollTop > 0 && h > 0) scroller.scrollTop += h;
  }, [shown]); // eslint-disable-line react-hooks/exhaustive-deps
}

/**
 * Keeps the native preview over `box`: reported on scroll (any scroller), resize, layout changes and when a
 * dialog opens or closes (the native view is hidden under sheets, menus and the PIN form). Hidden on unmount.
 */
function useRectReporting(box: React.RefObject<HTMLElement | null>, active: boolean, followScroll: boolean, deps: unknown[]) {
  const bridge = nativeBridge();
  useLayoutEffect(() => {
    if (!active || !bridge?.previewRect) return;
    const reporter = rectReporter(bridge, () => previewRect(box.current));
    const schedule = () => reporter.schedule();
    schedule();
    // Phone: the preview is pinned (sticky at the top) and does not move while the list scrolls, so scrolling
    // sends nothing (a per-frame update made the native video trail the box). The TV pane follows the scroll.
    if (followScroll) window.addEventListener('scroll', schedule, { capture: true, passive: true });
    window.addEventListener('resize', schedule);
    document.addEventListener('visibilitychange', schedule);
    const mo = typeof MutationObserver === 'function' ? new MutationObserver(schedule) : undefined;
    mo?.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open', 'class', 'style'], childList: true });
    const ro = typeof ResizeObserver === 'function' && box.current ? new ResizeObserver(schedule) : undefined;
    if (box.current) ro?.observe(box.current);
    return () => {
      window.removeEventListener('scroll', schedule, { capture: true });
      window.removeEventListener('resize', schedule);
      document.removeEventListener('visibilitychange', schedule);
      mo?.disconnect();
      ro?.disconnect();
      reporter.hide();
    };
  }, [active, bridge, ...deps]); // eslint-disable-line react-hooks/exhaustive-deps
}

// Plain-language messages only: the shell's raw diagnostic (Media3 error code, HTTP status) stays in logcat.
const ERROR_KEYS: Record<string, 'preview.error.denied' | 'preview.error.notFound' | 'preview.error.unsupported' | 'preview.error.network' | 'preview.error.server' | 'preview.error.offline'> = {
  denied: 'preview.error.denied', notFound: 'preview.error.notFound', unsupported: 'preview.error.unsupported', network: 'preview.error.network',
  server: 'preview.error.server', offline: 'preview.error.offline',
};

/** Current programme + the next few: fits the pane at 960x540 without scrolling. */
const SCHEDULE_ITEMS = 5;

export interface NowNext { now?: Programme; next?: Programme; progress: number }

export function LivePreview({ ctl, layout, guide, guideLoading, upcoming }: {
  ctl: PreviewController<LivePreviewChannel>;
  /** phone: tap interaction, controls under the video; split: TV pane with now / next. */
  layout: 'phone' | 'split';
  guide: (c: Channel) => NowNext | undefined;
  guideLoading: boolean;
  /** The focused channel's programmes from now on (current first); split layout only. */
  upcoming?: (c: Channel) => Programme[];
}) {
  const t = useT();
  const locale = useLocale();
  const snap = usePreview(ctl);
  const box = useRef<HTMLDivElement>(null);
  const c = snap.channel?.channel;
  const nn = c ? guide(c) : undefined;
  const section = useRef<HTMLElement>(null);
  // Only recomputed when the previewed channel (debounced by the controller) or the guide changes.
  const schedule = useMemo(() => (layout === 'split' && c && upcoming ? upcoming(c).slice(0, SCHEDULE_ITEMS) : []), [layout, c, upcoming]);
  useRectReporting(box, !!snap.channel && ctl.hasNative, layout === 'split', [layout, snap.status, snap.channel?.key]);
  useKeepListPosition(section, layout === 'phone' && !!snap.channel);

  const statusText = (() => {
    switch (snap.status) {
      case 'loading': return t('preview.loading');
      case 'locked': return t('preview.locked');
      case 'stopped': return t('preview.stopped');
      case 'fallback': return t('preview.unavailable');
      case 'error': return t(ERROR_KEYS[snap.error ?? ''] ?? 'preview.error.other');
      default: return '';
    }
  })();
  const canRetry = snap.status === 'error' || snap.status === 'stopped';
  const progress = nn?.now ? Math.round(Math.max(0, Math.min(1, nn.progress)) * 100) : undefined;

  if (!snap.channel || !c) {
    if (layout !== 'split') return null;
    return (
      <section className="live-preview live-preview--split is-empty" aria-label={t('preview.label')}>
        <div className="live-preview__stage"><div className="live-preview__video"><p className="live-preview__status">{t('preview.hint')}</p></div></div>
      </section>
    );
  }

  return (
    <section ref={section} className={`live-preview live-preview--${layout} is-${snap.status}`} aria-label={t('preview.label')}>
      <div className="live-preview__stage">
        {/* Under the native video (Android) this is what shows while loading, on errors and in a browser.
            A tap opens full screen; on TV OK on the channel does it, so this is not focusable. */}
        <div ref={box} className="live-preview__video" onClick={() => ctl.open()} data-testid="preview-box">
          {c.logo ? <img className="live-preview__logo" src={primaryImageSrc(c.logo)} alt="" loading="lazy" /> : <span className="live-preview__logo live-preview__logo--text" aria-hidden="true">{c.name.slice(0, 2)}</span>}
          {snap.status === 'locked' && <span className="live-preview__lock" aria-hidden="true">🔒</span>}
          <div className="live-preview__overlay">
            <strong className="live-preview__name">{c.name}</strong>
            {nn?.now && <span className="live-preview__programme">{nn.now.title}</span>}
            {progress !== undefined && <span className="live-preview__progress" aria-hidden="true"><span style={{ width: `${progress}%` }} /></span>}
          </div>
        </div>
        {statusText && <p className="live-preview__status" role="status">{statusText}</p>}
      </div>
      {layout === 'phone' ? (
        <div className="live-preview__bar">
          <span className="live-preview__spacer" />
          {canRetry && <IconButton icon="refresh" label={snap.status === 'stopped' ? t('preview.resume') : t('preview.retry')} onClick={() => ctl.select(snap.channel!)} />}
          {ctl.hasNative && <IconButton icon="audio" active={!snap.muted} label={snap.muted ? t('preview.unmute') : t('preview.mute')} onClick={() => ctl.toggleMute()} />}
          <IconButton icon="fullscreen" label={t('preview.fullscreen')} onClick={() => ctl.open()} />
          <IconButton icon="close" label={t('preview.close')} onClick={() => ctl.stop()} />
        </div>
      ) : (
        <div className="live-preview__guide">
          <p className="live-preview__title">{c.number !== undefined && <span className="live-preview__number">{c.number}</span>}{c.name}</p>
          {schedule.length ? (
            <ol className="live-schedule" aria-label={t('live.guide')}>
              {schedule.map((p, i) => {
                const current = i === 0 && nn?.now?.start === p.start;
                return (
                  <li key={p.start} className={`live-schedule__item${current ? ' is-now' : ''}`}>
                    <span className="live-schedule__time">{formatTime(p.start, locale)}</span>
                    <div className="live-schedule__body">
                      <span className="live-schedule__title">{current && <span className="live-schedule__badge">{t('preview.now')}</span>}{p.title}</span>
                      {current && progress !== undefined && <span className="live-preview__progress live-schedule__progress" aria-hidden="true"><span style={{ width: `${progress}%` }} /></span>}
                      {current && p.description && <span className="live-preview__description">{p.description}</span>}
                    </div>
                  </li>
                );
              })}
            </ol>
          ) : <p className="live-preview__muted">{guideLoading ? t('live.loadingGuide') : t('preview.noGuide')}</p>}
        </div>
      )}
    </section>
  );
}
