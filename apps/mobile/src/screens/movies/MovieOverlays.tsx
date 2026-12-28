import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Artwork, IconButton, primaryImageSrc, sizedArtwork } from '@nexus/ui';
import { useT } from '../../i18n';

/**
 * A full-screen layer over the app (a modal <dialog>: focus stays inside, Back / Escape close it) that gives focus
 * back to the control that opened it. Shared by the trailer player and the photo viewer.
 */
function FullScreenLayer({ label, className, onClose, onKeyDown, children }: { label: string; className: string; onClose: () => void; onKeyDown?: (e: KeyboardEvent<HTMLDialogElement>) => void; children: ReactNode }) {
  const t = useT();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    const opener = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    if (!d.open) { if (typeof d.showModal === 'function') d.showModal(); else d.setAttribute('open', ''); }
    d.querySelector<HTMLElement>('[data-autofocus]')?.focus({ preventScroll: true });
    return () => {
      if (d.open) { if (typeof d.close === 'function') d.close(); else d.removeAttribute('open'); }
      const a = document.activeElement;
      if (opener?.isConnected && (!a || a === document.body || d.contains(a))) opener.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog ref={ref} className={`md-layer ${className}`} aria-label={label} onKeyDown={onKeyDown}
      onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <div className="md-layer__bar">
        <p className="md-layer__title">{label}</p>
        <IconButton icon="close" label={t('common.close')} data-autofocus="" onClick={onClose} />
      </div>
      {children}
    </dialog>
  );
}

/** YouTube's privacy-enhanced embed of a trailer id (only mounted while the trailer is open). */
export const trailerEmbedUrl = (id: string) => `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?autoplay=1&rel=0&playsinline=1&modestbranding=1`;

/**
 * The trailer, full screen, in YouTube's privacy-enhanced player. Nothing is requested before the viewer chooses
 * "Trailer"; focus stays on the close button (D-pad keys never go into the embedded page), Back / Escape close.
 */
export function TrailerOverlay({ videoId, title, onClose }: { videoId: string; title: string; onClose: () => void }) {
  const t = useT();
  return (
    <FullScreenLayer label={t('movies.trailerTitle', { title })} className="md-trailer" onClose={onClose}>
      <div className="md-trailer__frame">
        <iframe src={trailerEmbedUrl(videoId)} title={t('movies.trailerTitle', { title })} tabIndex={-1}
          allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" />
      </div>
      <p className="md-layer__note">{t('movies.trailerSource')}</p>
    </FullScreenLayer>
  );
}

/**
 * Photos (the provider's extra backdrops) one at a time, full screen: Left / Right (or the buttons) move between
 * them, Back / Escape close. Only the photo shown is loaded (and the next one, ahead). A photo that fails shows
 * the title's initials.
 */
export function PhotoViewer({ photos, start, title, seed, onClose }: { photos: readonly string[]; start: number; title: string; seed: string; onClose: () => void }) {
  const t = useT();
  const [i, setI] = useState(Math.max(0, Math.min(photos.length - 1, start)));
  const go = (d: number) => setI((n) => (n + d + photos.length) % photos.length);
  useEffect(() => {
    const next = photos[(i + 1) % photos.length];
    const src = next ? sizedArtwork(next, 'hero') : undefined;
    if (!src || photos.length < 2 || typeof Image === 'undefined') return;
    const img = new Image(); img.decoding = 'async'; img.src = primaryImageSrc(src);
  }, [i, photos]);
  return (
    <FullScreenLayer label={t('movies.photoViewer', { title })} className="md-photos" onClose={onClose}
      onKeyDown={(e) => {
        if (photos.length < 2 || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
        e.preventDefault(); go(e.key === 'ArrowLeft' ? -1 : 1);
      }}>
      <figure className="md-photos__stage" aria-live="polite">
        <Artwork key={photos[i]} seed={`${seed}:photo:${i}`} title={title} image={photos[i]} shape="landscape" showTitle={false} monogram className="md-photos__img" />
        <figcaption className="md-photos__count">{t('movies.photoOf', { n: i + 1, total: photos.length })}</figcaption>
      </figure>
      {photos.length > 1 && (
        <div className="md-photos__nav">
          <IconButton icon="back" label={t('movies.previousPhoto')} onClick={() => go(-1)} />
          <IconButton icon="chevronRight" label={t('movies.nextPhoto')} onClick={() => go(1)} />
        </div>
      )}
    </FullScreenLayer>
  );
}
