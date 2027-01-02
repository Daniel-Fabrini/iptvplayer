import { useState } from 'react';
import { LISTING_SOURCES, type ListingSource } from '@nexus/core';
import { Button } from '@nexus/ui';
import { useT } from '../../i18n';
import { openListingSource } from '../../native/listings';

/**
 * The TV listings' attribution ("Canais: Trivela · Onde Dá?") wherever their channels are shown — an event's "Onde ver",
 * the hub's and the calendar's footer, the settings — with a button per source that opens its page in the browser. A
 * TV without a browser gets the address to type instead.
 */
export function ListingsCredit({ sources, className = '' }: { sources: readonly ListingSource[]; className?: string }) {
  const t = useT();
  const [noBrowser, setNoBrowser] = useState<ListingSource | null>(null);
  if (!sources.length) return null;
  const names = sources.map((s) => LISTING_SOURCES[s].name).join(' · ');
  return (
    <div className={`sports-listings-credit ${className}`} data-nav-section="">
      <p className="sports-listings-credit__text">{t('sports.listings.credit', { sources: names })}</p>
      <div className="sports-listings-credit__actions">
        {sources.map((s) => (
          <Button key={s} variant="ghost" size="md" icon="link" className="sports-listings-credit__open"
            onClick={() => setNoBrowser(openListingSource(s) ? null : s)}>{t('sports.listings.open', { site: LISTING_SOURCES[s].host })}</Button>
        ))}
      </div>
      {noBrowser && <p className="sports-listings-credit__note" role="status">{t('sports.listings.noBrowser', { url: LISTING_SOURCES[noBrowser].url })}</p>}
    </div>
  );
}

/** The listings whose channels some of these events show, in a fixed order (Trivela, Onde Dá?). */
export function listingSourcesOf(events: readonly { listing?: { sources: readonly ListingSource[] } }[]): ListingSource[] {
  const found = new Set<ListingSource>();
  for (const e of events) for (const s of e.listing?.sources ?? []) found.add(s);
  return (Object.keys(LISTING_SOURCES) as ListingSource[]).filter((s) => found.has(s));
}
