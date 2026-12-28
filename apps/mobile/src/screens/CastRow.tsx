import { useEffect, useMemo, useRef, useState } from 'react';
import { creditPeople, initials, type CastPerson } from '@nexus/core';
import { primaryImageSrc, useLazySrc } from '@nexus/ui';
import { loadCastPhotos } from '../data/castPhotos';
import { useLocale } from '../i18n/core';
import { useT } from '../i18n';

/**
 * Director and cast as a row of round photo cards. Names are exactly the provider's; photos come from
 * TVmaze/Wikipedia/Wikidata (keyless), looked up as soon as the sheet mounts, otherwise initials. The cards have no
 * action (search does not cover cast), so they are plain figures; the row itself is one focus stop
 * (`data-nav-scroll-stop`) so a TV remote can bring it into view (Down from the actions) and scroll it with Left/Right.
 */
export function CastRow({ director, cast, title, year, series }: { director?: string; cast?: string; title: string; year?: number; series: boolean }) {
  const t = useT();
  const shown = useCastPeople(director, cast, title, year, series);
  const ref = useRef<HTMLUListElement>(null);
  if (!shown.length) return null;
  return (
    <section className="cast-row" role="group" tabIndex={0} data-nav-scroll-stop="" aria-label={t('detail.castTitle')}>
      <h4 className="cast-row__title">{t('detail.castTitle')}</h4>
      <ul ref={ref} className="cast-row__list">
        {shown.map((p) => <CastCard key={`${p.role}:${p.name}`} person={p} directorLabel={t('detail.directorRole')} />)}
      </ul>
    </section>
  );
}

/**
 * The people of a title (director first, then the cast, exactly as the provider wrote them) with the photos
 * found so far: the list is returned at once (initials), each photo appears as soon as it is known. The lookup
 * starts after the first paint and is aborted on unmount.
 */
export function useCastPeople(director: string | undefined, cast: string | undefined, title: string, year: number | undefined, series: boolean): CastPerson[] {
  const locale = useLocale();
  const people = useMemo(() => creditPeople(director, cast), [director, cast]);
  const [resolved, setResolved] = useState<CastPerson[] | undefined>();

  useEffect(() => {
    setResolved(undefined);
    if (!people.length) return;
    // Starts on sheet mount after one frame (first paint), never behind a visibility gate, idle callback
    // or app scheduler: the JSON lookups are tiny and Android WebView can delay idle work by seconds.
    // Each photo is shown as soon as it is known. Closing the sheet (unmount) aborts what is in flight.
    // No prefetch from lists (poster focus/hover): lists stay cheap.
    let live = true;
    const ctrl = new AbortController();
    const onUpdate = (r: CastPerson[]) => { if (live) setResolved(r); };
    const start = () => { if (live) void loadCastPhotos(people, title, year || undefined, series, String(locale).slice(0, 2), ctrl.signal, onUpdate).then(onUpdate); };
    const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(start) : undefined;
    const timer = raf === undefined ? setTimeout(start, 0) : undefined;
    return () => { live = false; if (raf !== undefined) cancelAnimationFrame(raf); clearTimeout(timer); ctrl.abort(); };
  }, [people, title, year, series, locale]);

  return resolved ?? people;
}

function CastCard({ person, directorLabel }: { person: CastPerson; directorLabel: string }) {
  const sub = person.role === 'director' ? directorLabel : person.character;
  return (
    <li className="cast-card">
      <CastPhoto person={person} className="cast-card__photo" />
      <span className="cast-card__name">{person.name}</span>
      {sub && <span className="cast-card__role">{sub}</span>}
    </li>
  );
}

/** A person's round photo (lazy, never refetched once failed) over their initials. */
export function CastPhoto({ person, className }: { person: CastPerson; className: string }) {
  const lazy = useLazySrc<HTMLSpanElement>(person.image, { small: true });
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [person.image]);
  return (
    <span ref={lazy.ref} className={className} aria-hidden="true">
      <span className="cast-card__initials">{initials(person.name)}</span>
      {lazy.src && !failed && (
        <img src={primaryImageSrc(lazy.src)} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer"
          onLoad={(e) => { e.currentTarget.classList.add('is-loaded'); lazy.done(); }}
          onError={() => { setFailed(true); lazy.fail(); }} />
      )}
    </span>
  );
}

