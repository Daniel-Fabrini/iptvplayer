import { useEffect, useMemo, useRef, useState } from 'react';
import { creditPeople, initials, type CastPerson } from '@nexus/core';
import { useLazySrc } from '@nexus/ui';
import { loadCastPhotos } from '../data/castPhotos';
import { useLocale } from '../i18n/core';
import { useT } from '../i18n';

/**
 * Director and cast as a row of round photo cards. Names are exactly the provider's; photos come from
 * TVmaze/Wikidata (keyless) once the row is near the viewport, otherwise initials. The cards have no
 * action (search does not cover cast), so they are plain figures: not focusable, skipped by the remote.
 */
export function CastRow({ director, cast, title, year, series }: { director?: string; cast?: string; title: string; year?: number; series: boolean }) {
  const t = useT();
  const locale = useLocale();
  const people = useMemo(() => creditPeople(director, cast), [director, cast]);
  const [resolved, setResolved] = useState<CastPerson[] | undefined>();
  const [visible, setVisible] = useState(false);
  const ref = useRef<HTMLUListElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || visible) return;
    if (typeof IntersectionObserver === 'undefined') { setVisible(true); return; }
    // Inside a scrolling sheet the viewport root would ignore rootMargin (the sheet clips the row), so the
    // nearest scrolling ancestor is the root: a row a little below the sheet's fold still counts as near.
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) setVisible(true); }, { root: scrollParent(el), rootMargin: '300px' });
    io.observe(el);
    return () => io.disconnect();
  }, [visible, people.length]);

  useEffect(() => {
    setResolved(undefined);
    if (!visible || !people.length) return;
    // Starts right after first paint (one frame + a short timeout), never on idle callbacks, which
    // Android WebView can delay by seconds. fetch is async, so this costs the main thread nothing; each
    // photo is shown as soon as it is known. Closing the sheet (unmount) aborts whatever is in flight.
    let live = true;
    const ctrl = new AbortController();
    const onUpdate = (r: CastPerson[]) => { if (live) setResolved(r); };
    const start = () => { if (live) void loadCastPhotos(people, title, year || undefined, series, String(locale).slice(0, 2), ctrl.signal, onUpdate).then(onUpdate); };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(() => { timer = setTimeout(start, 50); }) : undefined;
    if (raf === undefined) timer = setTimeout(start, 50);
    return () => { live = false; if (raf !== undefined) cancelAnimationFrame(raf); clearTimeout(timer); ctrl.abort(); };
  }, [visible, people, title, year, series, locale]);

  if (!people.length) return null;
  const shown = resolved ?? people;
  return (
    <section className="cast-row" aria-label={t('detail.castTitle')}>
      <h4 className="cast-row__title">{t('detail.castTitle')}</h4>
      <ul ref={ref} className="cast-row__list">
        {shown.map((p) => <CastCard key={`${p.role}:${p.name}`} person={p} directorLabel={t('detail.directorRole')} />)}
      </ul>
    </section>
  );
}

function CastCard({ person, directorLabel }: { person: CastPerson; directorLabel: string }) {
  const lazy = useLazySrc<HTMLSpanElement>(person.image);
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [person.image]);
  const sub = person.role === 'director' ? directorLabel : person.character;
  return (
    <li className="cast-card">
      <span ref={lazy.ref} className="cast-card__photo" aria-hidden="true">
        <span className="cast-card__initials">{initials(person.name)}</span>
        {lazy.src && !failed && (
          <img src={lazy.src} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer"
            onLoad={(e) => { e.currentTarget.classList.add('is-loaded'); lazy.done(); }}
            onError={() => { setFailed(true); lazy.done(); }} />
        )}
      </span>
      <span className="cast-card__name">{person.name}</span>
      {sub && <span className="cast-card__role">{sub}</span>}
    </li>
  );
}

function scrollParent(el: Element): Element | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const o = getComputedStyle(p).overflowY;
    if ((o === 'auto' || o === 'scroll') && p.scrollHeight > p.clientHeight) return p;
  }
  return null;
}
