import { memo } from 'react';
import type { MediaItem } from '@nexus/core';
import { Badge, PosterCard } from '@nexus/ui';
import { progressRatio, useLibrary } from '../../state/library';
import { useT } from '../../i18n';
import { cardMeta, cardScore } from '../vodModel';
import { seriesCardState } from '../series/seriesModel';
import { titleProgress, titleWatched } from '../titleVersions';

/**
 * A movie / series poster card (rails, grid, suggestions): real artwork first, the title's initials when there is
 * none or it fails; year · genre; viewing progress; a tick once finished; "Demo" when fictional titles sit next to
 * real ones. A series shows the share of its episodes watched, and the tick once every episode is. A title with
 * language versions is one card: its name without the version tag, and the viewer's progress in whichever version.
 * `restoreKey` lets the screen put focus back on this very card (Back from the details page or the player).
 * Memoised (pass a stable `onOpen`): revealing the next page of a grid renders only the new cards.
 */
export const MovieCard = memo(function MovieCard({ item, restoreKey, onOpen, demoTag }: { item: MediaItem; restoreKey: string; onOpen: (m: MediaItem) => void; demoTag?: boolean }) {
  const t = useT();
  const lib = useLibrary();
  // A film with language versions: its latest resume point / watched mark, whichever version it was.
  const p = titleProgress(item, lib)?.progress;
  const series = item.kind === 'series' ? seriesCardState(item, lib) : undefined;
  const watched = series ? series.watched : titleWatched(item, lib) && !p;
  const progress = series ? series.progress : p ? progressRatio(p) : undefined;
  const meta = cardMeta(item);
  const score = cardScore(item);
  return (
    <div role="listitem" data-id={item.id} data-restore-key={restoreKey}>
      <PosterCard id={item.id} title={item.title} image={item.poster} meta={meta || undefined} rating={score}
        progress={progress} progressLabel={t('vod.progress')}
        watched={watched} watchedLabel={t('vod.watched')}
        ariaLabel={[item.title, meta, score ? `${t('movies.rating')} ${score}` : '', watched ? t('vod.watched') : ''].filter(Boolean).join(', ')}
        badge={demoTag ? <Badge tone="demo">{t('vod.demoTag')}</Badge> : undefined}
        onSelect={() => onOpen(item)} />
    </div>
  );
});
