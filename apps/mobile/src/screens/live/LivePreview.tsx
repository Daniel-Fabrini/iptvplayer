import React, { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Channel, Programme } from '@nexus/core';
import { IconButton } from '@nexus/ui';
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
 * Phone: true once the list has scrolled, so the preview shrinks to a thin bar and the list stays usable.
 * `anchor` is any element inside the scrolling screen.
 */
export function useScrolled(anchor: React.RefObject<HTMLElement | null>, active: boolean, resetKey?: string, threshold = 24): boolean {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    setScrolled(false);
    if (!active) return;
    const scroller = scrollParent(anchor.current);
    const pos = () => (scroller ? scroller.scrollTop : window.scrollY);
    // A new preview always starts expanded, even with the list already scrolled: it collapses only once the
    // list is scrolled further from where it was when the channel was tapped.
    const base = pos();
    const read = () => setScrolled(Math.abs(pos() - base) > threshold);
    const target: HTMLElement | Window = scroller ?? window;
    target.addEventListener('scroll', read, { passive: true });
    return () => target.removeEventListener('scroll', read);
  }, [anchor, active, resetKey, threshold]);
  return scrolled;
}

/**
 * Keeps the native preview over `box`: reported on scroll (any scroller), resize, layout changes and when a
 * dialog opens or closes (the native view is hidden under sheets, menus and the PIN form). Hidden on unmount.
 */
function useRectReporting(box: React.RefObject<HTMLElement | null>, active: boolean, deps: unknown[]) {
  const bridge = nativeBridge();
  useLayoutEffect(() => {
    if (!active || !bridge?.previewRect) return;
    const reporter = rectReporter(bridge, () => previewRect(box.current));
    const schedule = () => reporter.schedule();
    schedule();
    window.addEventListener('scroll', schedule, { capture: true, passive: true });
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

const ERROR_KEYS: Record<string, 'preview.error.denied' | 'preview.error.notFound' | 'preview.error.unsupported' | 'preview.error.network'> = {
  denied: 'preview.error.denied', notFound: 'preview.error.notFound', unsupported: 'preview.error.unsupported', network: 'preview.error.network',
};

export interface NowNext { now?: Programme; next?: Programme; progress: number }

export function LivePreview({ ctl, layout, collapsed = false, guide, guideLoading }: {
  ctl: PreviewController<LivePreviewChannel>;
  /** phone: tap interaction, controls under the video; split: TV pane with now / next. */
  layout: 'phone' | 'split';
  collapsed?: boolean;
  guide: (c: Channel) => NowNext | undefined;
  guideLoading: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  const snap = usePreview(ctl);
  const box = useRef<HTMLDivElement>(null);
  const c = snap.channel?.channel;
  const nn = c ? guide(c) : undefined;
  useRectReporting(box, !!snap.channel && ctl.hasNative, [layout, collapsed, snap.status, snap.channel?.key]);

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
    <section className={`live-preview live-preview--${layout}${collapsed ? ' is-collapsed' : ''} is-${snap.status}`} aria-label={t('preview.label')}>
      <div className="live-preview__stage">
        {/* Under the native video (Android) this is what shows while loading, on errors and in a browser.
            A tap opens full screen; on TV OK on the channel does it, so this is not focusable. */}
        <div ref={box} className="live-preview__video" onClick={() => ctl.open()} data-testid="preview-box">
          {c.logo ? <img className="live-preview__logo" src={c.logo} alt="" loading="lazy" /> : <span className="live-preview__logo live-preview__logo--text" aria-hidden="true">{c.name.slice(0, 2)}</span>}
          {snap.status === 'locked' && <span className="live-preview__lock" aria-hidden="true">🔒</span>}
          {!collapsed && (
            <div className="live-preview__overlay">
              <strong className="live-preview__name">{c.name}</strong>
              {nn?.now && <span className="live-preview__programme">{nn.now.title}</span>}
              {progress !== undefined && <span className="live-preview__progress" aria-hidden="true"><span style={{ width: `${progress}%` }} /></span>}
            </div>
          )}
        </div>
        {statusText && !collapsed && <p className="live-preview__status" role="status">{statusText}{snap.status === 'error' && snap.detail ? <small className="live-preview__detail">{snap.detail}</small> : null}</p>}
      </div>
      {layout === 'phone' ? (
        <div className="live-preview__bar">
          <div className="live-preview__text">
            {collapsed ? <><strong>{c.name}</strong><span>{snap.status === 'error' || snap.status === 'locked' ? statusText : nn?.now?.title ?? statusText}</span></> : <span>{t('preview.tapAgain')}</span>}
          </div>
          {canRetry && <IconButton icon="refresh" label={snap.status === 'stopped' ? t('preview.resume') : t('preview.retry')} onClick={() => ctl.select(snap.channel!)} />}
          {ctl.hasNative && <IconButton icon="audio" active={!snap.muted} label={snap.muted ? t('preview.unmute') : t('preview.mute')} onClick={() => ctl.toggleMute()} />}
          <IconButton icon="fullscreen" label={t('preview.fullscreen')} onClick={() => ctl.open()} />
          <IconButton icon="close" label={t('preview.close')} onClick={() => ctl.stop()} />
        </div>
      ) : (
        <div className="live-preview__guide">
          <p className="live-preview__title">{c.number !== undefined && <span className="live-preview__number">{c.number}</span>}{c.name}</p>
          {nn?.now ? (
            <div className="live-preview__now">
              <span className="live-preview__time">{formatTime(nn.now.start, locale)}–{formatTime(nn.now.stop, locale)}</span>
              <strong>{nn.now.title}</strong>
              {progress !== undefined && <span className="live-preview__progress" aria-hidden="true"><span style={{ width: `${progress}%` }} /></span>}
              {nn.now.description && <span className="live-preview__description">{nn.now.description}</span>}
            </div>
          ) : <p className="live-preview__muted">{guideLoading ? t('live.loadingGuide') : t('preview.noGuide')}</p>}
          {nn?.next && <p className="live-preview__next"><span>{t('preview.next')} · {formatTime(nn.next.start, locale)}</span> {nn.next.title}</p>}
          <p className="live-preview__hint">{t('preview.okFullscreen')}</p>
        </div>
      )}
    </section>
  );
}
