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
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) setVisible(true); }, { rootMargin: '300px' });
    io.observe(el);
    return () => io.disconnect();
  }, [visible, people.length]);

  useEffect(() => {
    setResolved(undefined);
    if (!visible || !people.length) return;
    // Never competes with opening the sheet: lookups start once the browser is idle after first paint,
    // and closing the sheet (unmount) aborts whatever is in flight.
    let live = true;
    const ctrl = new AbortController();
    const start = () => { if (live) void loadCastPhotos(people, title, year || undefined, series, String(locale).slice(0, 2), ctrl.signal).then((r) => { if (live) setResolved(r); }); };
    const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (h: number) => void };
    let idle: number | undefined;
    const timer = setTimeout(() => { if (w.requestIdleCallback) idle = w.requestIdleCallback(start, { timeout: 1200 }); else start(); }, 350);
    return () => { live = false; clearTimeout(timer); if (idle !== undefined) w.cancelIdleCallback?.(idle); ctrl.abort(); };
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
