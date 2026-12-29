import React, { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import type { Channel, Programme } from '@nexus/core';
import { Badge, ChannelLogo, Icon, IconButton, ProgressBar, Spinner } from '@nexus/ui';
import { nativeBridge } from '../../native/bridge';
import { formatTime, useLocale, useT } from '../../i18n';
import { previewRect, rectReporter, type PreviewChannel, type PreviewController, type PreviewSnapshot, type PreviewStatus } from './preview';
import { programmeProgress, timeRange } from './liveModel';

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
 * Keeps the native preview over `box`: reported on scroll (any scroller, when `followScroll`), resize, layout
 * changes and when a dialog opens or closes (the native view is hidden under sheets, menus and the PIN form).
 * Hidden on unmount.
 */
export function useRectReporting(box: React.RefObject<HTMLElement | null>, active: boolean, followScroll: boolean, deps: unknown[]) {
  const bridge = nativeBridge();
  useLayoutEffect(() => {
    if (!active || !bridge?.previewRect) return;
    const reporter = rectReporter(bridge, () => previewRect(box.current));
    let at: { top: number; left: number } | undefined;
    const schedule = () => {
      const r = box.current?.getBoundingClientRect();
      at = r ? { top: r.top, left: r.left } : undefined;
      reporter.schedule();
    };
    schedule();
    // The phone preview is pinned (sticky) once the list scrolls, and the TV hero never scrolls: scrolling a list
    // then sends nothing. But the box does move until it is pinned (the toolbar above scrolls away first): while it
    // moves the native video is hidden (a per-frame update made it trail the box), and it comes back at the box's
    // new place once scrolling stops (device test: the list scrolled "under" a video left where the box had been).
    let settle: ReturnType<typeof setTimeout> | undefined;
    const onScroll = () => {
      const r = box.current?.getBoundingClientRect();
      if (!r || (at && Math.abs(r.top - at.top) < 1 && Math.abs(r.left - at.left) < 1)) return; // the box did not move
      reporter.hide();
      at = { top: r.top, left: r.left };
      if (settle !== undefined) clearTimeout(settle);
      settle = setTimeout(() => { settle = undefined; schedule(); }, 140);
    };
    window.addEventListener('scroll', followScroll ? schedule : onScroll, { capture: true, passive: true });
    window.addEventListener('resize', schedule);
    document.addEventListener('visibilitychange', schedule);
    const mo = typeof MutationObserver === 'function' ? new MutationObserver(schedule) : undefined;
    mo?.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open', 'class', 'style'], childList: true });
    const ro = typeof ResizeObserver === 'function' && box.current ? new ResizeObserver(schedule) : undefined;
    if (box.current) ro?.observe(box.current);
    return () => {
      if (settle !== undefined) clearTimeout(settle);
      window.removeEventListener('scroll', followScroll ? schedule : onScroll, { capture: true });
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

/** What the stage says over the video (loading, locked, paused, an error); '' when the picture speaks for itself. */
export function useStatusText(status: PreviewStatus, error?: string): string {
  const t = useT();
  switch (status) {
    case 'loading': return t('preview.loading');
    case 'locked': return t('preview.locked');
    case 'stopped': return t('preview.stopped');
    case 'error': return t(ERROR_KEYS[error ?? ''] ?? 'preview.error.other');
    default: return '';
  }
}

export interface NowNext { now?: Programme; next?: Programme; progress: number }

/**
 * The 16:9 stage of a channel: under the native video (Android) it is what shows while the video loads, on
 * errors, for protected channels and in a browser — the channel's real logo large on a dark Champagne-lit
 * plate (its initials while the logo loads or if it fails), never a grey box. The red LIVE badge sits in the
 * corner; `children` adds the overlay of the layout (phone: name + programme; TV: channel identity).
 */
export function PreviewStage({ channel, status, statusText, boxRef, onOpen, className = '', children }: {
  channel: Channel; status: PreviewStatus; statusText: string; boxRef: React.RefObject<HTMLDivElement | null>;
  onOpen: () => void; className?: string; children?: React.ReactNode;
}) {
  const t = useT();
  return (
    <div className={`live-stage is-${status} ${className}`}>
      {/* A tap opens full screen; on TV OK on the channel (or "Watch now") does it, so this is not focusable. */}
      <div ref={boxRef} className="live-stage__video live-preview__video" onClick={onOpen} data-testid="preview-box">
        <span className="live-stage__glow" aria-hidden="true" />
        <span className="live-stage__logo"><ChannelLogo name={channel.name} src={channel.logo} size={120} /></span>
        <span className="live-stage__badge"><Badge tone="live">{t('home.live')}</Badge></span>
        {children}
      </div>
      {statusText && (
        <p className={`live-stage__status live-preview__status${status === 'error' ? ' is-error' : ''}`} role="status">
          {status === 'loading' ? <Spinner size={14} /> : <Icon name={status === 'locked' ? 'lock' : status === 'error' ? 'alert' : 'pause'} size={15} />}
          <span>{statusText}</span>
        </p>
      )}
    </div>
  );
}

/**
 * Phone preview (tap a card): pinned at the top of the screen with the category chips, the stage with the
 * channel's name and programme over it, and its controls (sound, full screen, close). A second tap on the same
 * card or a tap on the video opens full screen. TV uses the preview hero (LiveHero.tsx) instead.
 */
/**
 * Phone: the preview scrolls with the list; once it has been out of view for a moment it stops (no sound from a video
 * nobody sees). Coming back to it shows the stopped state with its resume button.
 */
function useStopWhenScrolledAway(section: React.RefObject<HTMLElement | null>, ctl: PreviewController<LivePreviewChannel>, running: boolean) {
  useEffect(() => {
    const el = section.current;
    if (!running || !el || typeof IntersectionObserver !== 'function') return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const io = new IntersectionObserver(([e]) => {
      if (timer !== undefined) { clearTimeout(timer); timer = undefined; }
      if (e && !e.isIntersecting) timer = setTimeout(() => ctl.stop(), 800);
    });
    io.observe(el);
    return () => { io.disconnect(); if (timer !== undefined) clearTimeout(timer); };
  }, [section, ctl, running]);
}

export function LivePreview({ ctl, guide, now }: {
  ctl: PreviewController<LivePreviewChannel>;
  guide: (c: Channel) => NowNext | undefined;
  now: number;
}) {
  const t = useT();
  const locale = useLocale();
  const snap = usePreview(ctl);
  const box = useRef<HTMLDivElement>(null);
  const section = useRef<HTMLElement>(null);
  const c = snap.channel?.channel;
  const nn = c ? guide(c) : undefined;
  useRectReporting(box, !!snap.channel && ctl.hasNative, false, [snap.status, snap.channel?.key]);
  useKeepListPosition(section, !!snap.channel);
  useStopWhenScrolledAway(section, ctl, snap.status === 'playing' || snap.status === 'loading');
  const statusText = useStatusText(snap.status, snap.error);
  if (!snap.channel || !c) return null;
  const canRetry = snap.status === 'error' || snap.status === 'stopped';
  const on = nn?.now;
  return (
    <section ref={section} className={`live-preview live-preview--phone is-${snap.status}`} aria-label={t('preview.label')}>
      <PreviewStage channel={c} status={snap.status} statusText={statusText} boxRef={box} onOpen={() => ctl.open()}>
        <span className="live-stage__overlay">
          <strong className="live-stage__name">{c.name}</strong>
          {on && <span className="live-stage__programme"><span>{on.title}</span><em>{timeRange(on, (ms) => formatTime(ms, locale))}</em></span>}
          {on && <ProgressBar value={programmeProgress(on, now)} tone="live" className="live-stage__progress" label={t('common.progress')} />}
        </span>
      </PreviewStage>
      {snap.status === 'fallback' && <p className="live-preview__note"><Icon name="info" size={14} /><span>{t('preview.unavailable')}</span></p>}
      <div className="live-preview__bar">
        <span className="live-preview__spacer" />
        {canRetry && <IconButton icon="refresh" label={snap.status === 'stopped' ? t('preview.resume') : t('preview.retry')} onClick={() => ctl.select(snap.channel!)} />}
        {ctl.hasNative && <IconButton icon="audio" active={!snap.muted} label={snap.muted ? t('preview.unmute') : t('preview.mute')} onClick={() => ctl.toggleMute()} />}
        <IconButton icon="fullscreen" label={t('preview.fullscreen')} onClick={() => ctl.open()} />
        <IconButton icon="close" label={t('preview.close')} onClick={() => ctl.stop()} />
      </div>
    </section>
  );
}
