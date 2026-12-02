import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { formatTimeOfDay, nowNext, type Channel } from '@nexus/core';
import { AppBar, Chip, ChipRow, ChannelRow, SearchField, Skeleton, StateView } from '@nexus/ui';
import { useChannels, useEpg } from '../data/DataContext';
import { library, useLibrary } from '../state/library';
import { DemoBadge, useNow } from '../layout/common';

const ALL = 'All', FAVS = 'Favorites', RECENT = 'Recent';

export function LiveTv() {
  const navigate = useNavigate();
  const channels = useChannels();
  const epg = useEpg();
  const lib = useLibrary();
  const now = useNow();
  const [category, setCategory] = useState(ALL);
  const [query, setQuery] = useState('');

  const categories = useMemo(() => [ALL, FAVS, RECENT, ...new Set((channels.data ?? []).map((c) => c.group))], [channels.data]);

  const visible = useMemo(() => {
    const list = channels.data ?? [];
    let out: Channel[];
    if (category === FAVS) out = list.filter((c) => lib.favoriteChannels.includes(c.key));
    else if (category === RECENT) out = lib.recentChannels.map((k) => list.find((c) => c.key === k)).filter((c): c is Channel => !!c);
    else if (category === ALL) out = list;
    else out = list.filter((c) => c.group === category);

    const q = query.trim().toLowerCase();
    if (q) {
      out = out.filter((c) => {
        const nn = epg.data ? nowNext(epg.data, c.epgId, now) : undefined;
        return [c.name, c.group, nn?.now?.title, String(c.number ?? '')].some((s) => s?.toLowerCase().includes(q));
      });
    }
    return out;
  }, [channels.data, category, query, lib.favoriteChannels, lib.recentChannels, epg.data, now]);

  const empty = () => {
    if (query) return <StateView kind="empty" title="No matches" message={`Nothing matches “${query}”.`} />;
    if (category === FAVS) return <StateView kind="empty" title="No favourites yet" message="Tap the star next to a channel to keep it here." />;
    if (category === RECENT) return <StateView kind="empty" title="Nothing watched yet" message="Channels you watch will appear here." />;
    return <StateView kind="empty" title="No channels" />;
  };

  return (
    <div className="screen">
      <div className="sticky-top">
        <AppBar title={<h1 className="nx-title1">Live TV</h1>} trailing={<DemoBadge />} />
        <div className="pad"><SearchField placeholder="Search channels or programmes" value={query} onChange={(e) => setQuery(e.target.value)} onClear={() => setQuery('')} aria-label="Search channels" /></div>
        <ChipRow label="Categories">
          {categories.map((c) => <Chip key={c} selected={c === category} onClick={() => setCategory(c)}>{c}</Chip>)}
        </ChipRow>
        {epg.status === 'error' && <p className="inline-note" role="status">Programme guide unavailable. <button type="button" onClick={epg.retry}>Retry</button></p>}
      </div>

      {channels.status === 'error' && !channels.data ? (
        <StateView kind="error" title="Couldn't load channels" message={channels.error.message} onRetry={channels.retry} />
      ) : !channels.data ? (
        <div className="list-skeleton" aria-label="Loading channels">
          {Array.from({ length: 8 }, (_, i) => <div key={i} className="list-skeleton__row"><Skeleton width={44} height={44} /><div><Skeleton width="60%" height={14} /><Skeleton width="85%" height={12} /></div></div>)}
        </div>
      ) : visible.length === 0 ? empty() : (
        <div role="list" aria-label="Channels">
          {visible.map((c) => {
            const nn = epg.data ? nowNext(epg.data, c.epgId, now) : undefined;
            return (
              <div role="listitem" key={c.key}>
                <ChannelRow
                  number={c.number} name={c.name} logo={c.logo}
                  nowTitle={nn?.now?.title ?? (epg.status === 'loading' ? 'Loading guide…' : undefined)}
                  timeRange={nn?.now ? `${formatTimeOfDay(nn.now.start)}–${formatTimeOfDay(nn.now.stop)}` : undefined}
                  progress={nn?.now ? nn.progress : undefined}
                  nextTitle={nn?.next ? `${formatTimeOfDay(nn.next.start)} ${nn.next.title}` : undefined}
                  favorite={lib.favoriteChannels.includes(c.key)}
                  active={lib.recentChannels[0] === c.key}
                  onSelect={() => navigate(`/player/live/${encodeURIComponent(c.key)}`)}
                  onToggleFavorite={() => library.toggleFavoriteChannel(c.key)}
                />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
