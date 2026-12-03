import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CATEGORY_LABELS, CATEGORY_ORDER, canonicalCategory, channelLanguage, collapseDuplicates, countBy, countryFlagEmoji, countryName, formatTimeOfDay, languageName, type CanonicalCategory, type Channel } from '@nexus/core';
import { AppBar, Button, Chip, ChipRow, ChannelLogo, ChannelRow, IconButton, OptionList, SearchField, Sheet, Skeleton, Spinner, StateView, Switch } from '@nexus/ui';
import { useChannels, useEpg } from '../data/DataContext';
import { library, useLibrary } from '../state/library';
import { health, useHealth } from '../state/health';
import { AddPlaylistPrompt, DemoBadge, useNow } from '../layout/common';
import { VirtualList } from '../layout/VirtualList';
import { useSources } from '../sources/useSources';
import { DEMO_SOURCE_ID } from '../sources/SourceManager';
import { setChannelLocked, unlockAdult, useParental } from '../state/parentalPin';
import { ParentalPinForm } from '../layout/ParentalPin';
import { setPlaybackList, usePersistentState } from '../state/liveContext';
import { GUIDE_MAX_ROWS, GUIDE_WINDOW_MS, guideTicks, layoutGuideRow } from './guideLayout';

const ALL = 'all', FAVS = 'favorites', RECENT = 'recent';
const ANY = '';
const ROW_HEIGHT = 84;
const DEDUPE_KEY = 'nexus.prefs.hideDuplicates';

type Filter = { kind: 'special'; value: string } | { kind: 'category'; value: CanonicalCategory } | { kind: 'group'; value: string };

interface LiveChannel extends Channel { cat: CanonicalCategory }

export function LiveTv() {
  const navigate = useNavigate();
  const channels = useChannels();
  const epg = useEpg();
  const lib = useLibrary();
  const healthState = useHealth();
  const { sources } = useSources();
  const now = useNow();
  // Filters survive opening a channel and coming back (and app restarts); the search only this session.
  const [filter, setFilter] = usePersistentState<Filter>('nexus.live.filter.v1', { kind: 'special', value: ALL });
  const [query, setQuery] = usePersistentState('nexus.live.query.v1', '', 'session');
  const [country, setCountry] = usePersistentState('nexus.live.country.v1', ANY);
  const [countryQuery, setCountryQuery] = useState('');
  const [sourceId, setSourceId] = usePersistentState('nexus.live.source.v1', ANY);
  const [language, setLanguage] = usePersistentState('nexus.live.language.v1', ANY);
  const [hideDuplicates, setHideDuplicates] = useState(() => { try { return localStorage.getItem(DEDUPE_KEY) === '1'; } catch { return false; } });
  const [sheet, setSheet] = useState<'filters' | 'groups' | null>(null);
  const [guideChannel, setGuideChannel] = useState<LiveChannel | null>(null);
  const [showGuideGrid, setShowGuideGrid] = useState(false);
  const par = useParental();
  const showAdult = par.adultUnlocked;
  // What the PIN sheet is for: unlocking adult channels, or locking/unlocking one channel.
  const [pinFor, setPinFor] = useState<null | { kind: 'adult' } | { kind: 'change'; step: 'verify' | 'new' } | { kind: 'lock'; channel: LiveChannel }>(null);
  const [lockError, setLockError] = useState('');

  const all = useMemo<LiveChannel[]>(() => (channels.data ?? []).map((c) => ({ ...c, cat: c.category as CanonicalCategory ?? canonicalCategory(c.group, c.name) })), [channels.data]);
  const languages = useMemo(() => countBy(all, (c) => channelLanguage(c)?.code), [all]);
  const someLanguagesInferred = useMemo(() => all.some((c) => channelLanguage(c)?.inferred), [all]);
  const base = useMemo(() => {
    const filtered = all.filter((c) => !par.hidden(c)
      && (!country || c.country === country) && (!sourceId || (c.sourceId ?? DEMO_SOURCE_ID) === sourceId)
      && (!language || channelLanguage(c)?.code === language));
    // Opt-in only: the same broadcast listed in several groups/sources is shown once (best claimed quality).
    return hideDuplicates ? (collapseDuplicates(filtered) as LiveChannel[]) : filtered;
  }, [all, par, country, sourceId, language, hideDuplicates]);

  const categories = useMemo(() => {
    const present = new Set(base.map((c) => c.cat));
    return [...CATEGORY_ORDER, 'adult' as const].filter((k) => present.has(k));
  }, [base]);
  const groups = useMemo(() => countBy(base, (c) => c.group), [base]);
  const countries = useMemo(() => countBy(all, (c) => c.country), [all]);
  const filteredCountries = useMemo(() => {
    const q = countryQuery.trim().toLocaleLowerCase();
    return q
      ? countries.filter((item) => countryName(item.value).toLocaleLowerCase().includes(q) || item.value.toLowerCase().includes(q))
      : countries;
  }, [countries, countryQuery]);
  const enabledSources = (sources ?? []).filter((s) => s.enabled);
  const demoOn = enabledSources.some((s) => s.id === DEMO_SOURCE_ID);
  const tagDemo = demoOn && enabledSources.length > 1;

  const visible = useMemo(() => {
    let out: LiveChannel[];
    if (filter.kind === 'special' && filter.value === FAVS) out = base.filter((c) => lib.favoriteChannels.includes(c.key));
    else if (filter.kind === 'special' && filter.value === RECENT) {
      const byKey = new Map(base.map((c) => [c.key, c]));
      out = lib.recentChannels.map((k) => byKey.get(k)).filter((c): c is LiveChannel => !!c);
    } else if (filter.kind === 'category') out = base.filter((c) => c.cat === filter.value);
    else if (filter.kind === 'group') out = base.filter((c) => c.group === filter.value);
    else out = base;

    const q = query.trim().toLowerCase();
    if (q) {
      out = out.filter((c) => {
        const nn = epg.data?.nowNext(c.epgId, now);
        return [c.name, c.group, nn?.now?.title, String(c.number ?? '')].some((s) => s?.toLowerCase().includes(q));
      });
    }
    return out;
  }, [base, filter, query, lib.favoriteChannels, lib.recentChannels, epg.data, now]);

  const isSel = (f: Filter) => filter.kind === f.kind && filter.value === f.value;

  // What the viewer is browsing, e.g. "Brazil · News": the player zaps and lists within it.
  const listLabel = [
    country ? countryName(country) : '',
    language ? languageName(language) : '',
    filter.kind === 'category' ? CATEGORY_LABELS[filter.value] : filter.kind === 'group' ? filter.value
      : filter.value === FAVS ? 'Favorites' : filter.value === RECENT ? 'Recent' : '',
    query.trim() ? `“${query.trim()}”` : '',
  ].filter(Boolean).join(' · ') || 'All channels';
  const play = (c: LiveChannel) => {
    setPlaybackList({ keys: visible.map((x) => x.key), label: listLabel });
    navigate(`/player/live/${encodeURIComponent(c.key)}`);
  };
  const filtersActive = !!country || !!sourceId || !!language;

  const empty = () => {
    if (query) return <StateView kind="empty" title="No matches" message={`Nothing matches “${query}”.`} />;
    if (filter.kind === 'special' && filter.value === FAVS) return <StateView kind="empty" title="No favourites yet" message="Tap the star next to a channel to keep it here." />;
    if (filter.kind === 'special' && filter.value === RECENT) return <StateView kind="empty" title="Nothing watched yet" message="Channels you watch will appear here." />;
    if (all.length === 0) {
      return <StateView kind="empty" title="No channels" message="Add an Xtream Codes account or an M3U playlist you are authorised to use."
        action={<Button icon="plus" onClick={() => navigate('/sources/new')}>Add source</Button>} />;
    }
    return <StateView kind="empty" title="No channels" message="No channels match these filters." />;
  };

  return (
    <div className="screen">
      <div className="sticky-top">
        <AppBar title={<h1 className="nx-title1">Live TV</h1>} trailing={(
          <div className="row live-actions">
            {demoOn && <DemoBadge />}
            <IconButton icon="filter" label="Filters" active={filtersActive} onClick={() => setSheet('filters')} />
            <IconButton icon="server" label="Sources" onClick={() => navigate('/sources')} />
          </div>
        )} />
        <div className="pad"><SearchField placeholder="Search channels or programmes" value={query} onChange={(e) => setQuery(e.target.value)} onClear={() => setQuery('')} aria-label="Search channels" /></div>
        <div className="pad live-guide-entry"><Button variant="secondary" block onClick={() => setShowGuideGrid(true)}>TV Guide · 6 hours</Button></div>
        <AddPlaylistPrompt />
        {countries.length > 0 && (
          <div className="live-country-filter pad">
            <button type="button" className={`live-country-filter__button${country ? ' is-active' : ''}`}
              onClick={() => setSheet('filters')} aria-label={country ? `Filter by ${countryName(country)}; change country` : 'Filter channels by country'}>
              <span className="live-country-filter__icon">{country ? countryFlagEmoji(country) : '🌐'}</span>
              <span className="live-country-filter__text">{country ? countryName(country) : 'Choose country'}</span>
              <span className="live-country-filter__hint">{country ? 'Change' : `${countries.length} countries`}</span>
              <span aria-hidden="true">⌄</span>
            </button>
            {country && <IconButton icon="close" label="Show all countries" size="sm" onClick={() => setCountry(ANY)} />}
          </div>
        )}
        <ChipRow label="Categories">
          <Chip selected={isSel({ kind: 'special', value: ALL })} onClick={() => setFilter({ kind: 'special', value: ALL })}>All</Chip>
          <Chip selected={isSel({ kind: 'special', value: FAVS })} onClick={() => setFilter({ kind: 'special', value: FAVS })}>Favorites</Chip>
          <Chip selected={isSel({ kind: 'special', value: RECENT })} onClick={() => setFilter({ kind: 'special', value: RECENT })}>Recent</Chip>
          {categories.map((c) => <Chip key={c} selected={isSel({ kind: 'category', value: c })} onClick={() => setFilter({ kind: 'category', value: c })}>{CATEGORY_LABELS[c]}</Chip>)}
          {groups.length > 1 && <Chip selected={filter.kind === 'group'} onClick={() => setSheet('groups')}>{filter.kind === 'group' ? filter.value : `Groups (${groups.length})`}</Chip>}
        </ChipRow>
        {(country || sourceId || language) && (
          <p className="inline-note" role="status">
            {[country && `${countryFlagEmoji(country)} ${countryName(country)}`, sourceId && enabledSources.find((s) => s.id === sourceId)?.name, language && languageName(language)].filter(Boolean).join(' · ')}
            {' · '}<button type="button" onClick={() => { setCountry(ANY); setSourceId(ANY); setLanguage(ANY); }}>Clear filters</button>
          </p>
        )}
        {epg.status === 'error' && <p className="inline-note" role="status">Programme guide unavailable. <button type="button" onClick={epg.retry}>Retry</button></p>}
      </div>
      {channels.status === 'error' && !channels.data ? (
        <StateView kind="error" title="Couldn't load channels" message={channels.error.message} onRetry={channels.retry} />
      ) : !channels.data ? (
        <div className="list-skeleton" aria-label="Loading channels">
          {Array.from({ length: 8 }, (_, i) => <div key={i} className="list-skeleton__row"><Skeleton width={44} height={44} /><div><Skeleton width="60%" height={14} /><Skeleton width="85%" height={12} /></div></div>)}
        </div>
      ) : visible.length === 0 ? empty() : (
        <VirtualList label="Channels" items={visible} rowHeight={ROW_HEIGHT} getKey={(c) => c.key}
          render={(c) => {
            const nn = epg.data?.nowNext(c.epgId, now);
            return (
              <div className="live-channel-with-guide">
                <ChannelRow
                  number={c.number} name={c.name} logo={c.logo}
                  nowTitle={nn?.now?.title ?? (epg.status === 'loading' ? 'Loading guide…' : undefined)}
                  timeRange={nn?.now ? `${formatTimeOfDay(nn.now.start)}–${formatTimeOfDay(nn.now.stop)}` : undefined}
                  progress={nn?.now ? nn.progress : undefined}
                  nextTitle={nn?.next ? `${formatTimeOfDay(nn.next.start)} ${nn.next.title}` : undefined}
                  favorite={lib.favoriteChannels.includes(c.key)} active={lib.recentChannels[0] === c.key}
                  unavailable={health.isUnavailable(c.key, healthState, now)}
                  tag={tagDemo && (c.sourceId ?? DEMO_SOURCE_ID) === DEMO_SOURCE_ID ? 'Demo' : undefined}
                  locked={par.locked.has(c.key)}
                  // The player asks for the PIN for locked channels (same gate for every route into playback).
                  onSelect={() => play(c)}
                  onToggleFavorite={() => library.toggleFavoriteChannel(c.key)}
                  onToggleLock={() => { setLockError(''); setPinFor({ kind: 'lock', channel: c }); }}
                />
                {c.epgId && <Button size="md" variant="ghost" className="live-guide-trigger" aria-label={`Guide for ${c.name}`} onClick={() => setGuideChannel(c)}>Guide</Button>}
              </div>
            );
          }}
        />
      )}
      <Sheet open={showGuideGrid} size="full" title={listLabel === 'All channels' ? 'TV Guide' : `TV Guide · ${listLabel}`} onClose={() => setShowGuideGrid(false)}>
        <div className="epg" aria-label="Six-hour TV guide">
          {!epg.data && epg.status === 'loading' ? <Spinner label="Loading programme guide" /> : !epg.data || epg.data.size === 0 ? (
            <StateView kind="empty" title="Programme guide unavailable" message="Add a source with XMLTV programme data to see the TV guide." />
          ) : (() => {
            const from = now;
            const to = now + GUIDE_WINDOW_MS;
            const rows = visible.filter((channel) => channel.epgId && epg.data!.range(channel.epgId, from, to).length > 0);
            const shown = rows.slice(0, GUIDE_MAX_ROWS);
            if (!shown.length) return <StateView kind="empty" title="No guide listings" message="None of these channels has programme data for the next six hours." />;
            return (
              <>
                <div className="epg__scroll" role="region" aria-label="TV guide, scroll sideways for later programmes" tabIndex={0}>
                  <div className="epg__grid">
                    <div className="epg__head">
                      <div className="epg__corner">Channel</div>
                      <div className="epg__ruler">
                        {guideTicks(from, to).map((t) => <span key={t.at} className={t.now ? 'is-now' : undefined} style={{ left: `${t.left}%` }}>{t.now ? `Now · ${formatTimeOfDay(t.at)}` : formatTimeOfDay(t.at)}</span>)}
                      </div>
                    </div>
                    {shown.map((channel) => (
                      <div className="epg__row" key={channel.key}>
                        <button type="button" className="epg__channel" onClick={() => { setShowGuideGrid(false); play(channel); }} aria-label={`Watch ${channel.name}`}>
                          <ChannelLogo name={channel.name} src={channel.logo} size={32} />
                          <span className="epg__channel-text"><small>{channel.number ?? ''}</small><strong>{channel.name}</strong></span>
                        </button>
                        <div className="epg__track">
                          {layoutGuideRow(epg.data!.range(channel.epgId, from, to), from, to).map(({ programme, left, width, clippedStart }) => {
                            const live = programme.start <= now && programme.stop > now;
                            const narrow = width < 4;
                            return (
                              <button type="button" key={`${programme.start}-${programme.title}`} tabIndex={narrow ? -1 : 0}
                                className={`epg__prog${live ? ' is-live' : ''}${narrow ? ' is-narrow' : ''}`} style={{ left: `${left}%`, width: `${width}%` }}
                                aria-label={`${programme.title}, ${formatTimeOfDay(programme.start)} to ${formatTimeOfDay(programme.stop)} on ${channel.name}${live ? ', on now' : ''}`}
                                onClick={() => { setShowGuideGrid(false); play(channel); }}>
                                <strong>{programme.title}</strong>
                                <span>{clippedStart ? `Started ${formatTimeOfDay(programme.start)}` : `${formatTimeOfDay(programme.start)} – ${formatTimeOfDay(programme.stop)}`}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
                {rows.length > shown.length && <p className="inline-note pad">Showing {shown.length} of {rows.length.toLocaleString()} channels with listings. Use search or filters to narrow the guide.</p>}
              </>
            );
          })()}
        </div>
      </Sheet>
      <Sheet open={!!guideChannel} title={guideChannel ? `Guide · ${guideChannel.name}` : 'Programme guide'} onClose={() => setGuideChannel(null)}>
        {guideChannel && (
          <div className="live-guide">
            {!epg.data && epg.status === 'loading' ? <Spinner label="Loading programme guide" /> : !epg.data ? (
              <StateView kind="empty" title="Guide unavailable" message="No programme data is available for this channel yet." />
            ) : (() => {
              const programmes = epg.data.range(guideChannel.epgId, now, now + GUIDE_WINDOW_MS);
              return programmes.length ? programmes.map((p) => (
                <article className="live-guide__programme" key={`${p.channelId}-${p.start}`}>
                  <div className="live-guide__time">{formatTimeOfDay(p.start)} – {formatTimeOfDay(p.stop)}</div>
                  <div className="live-guide__title">{p.title}</div>
                  {p.description && <p className="live-guide__description">{p.description}</p>}
                  {p.category && <span className="live-guide__category">{p.category}</span>}
                </article>
              )) : <StateView kind="empty" title="No upcoming programmes" message="The guide has no listings for the next six hours." />;
            })()}
          </div>
        )}
      </Sheet>
      <Sheet open={!!pinFor} title={pinFor?.kind === 'adult' ? 'Parental controls' : pinFor?.kind === 'change' ? 'Change parental PIN' : pinFor && par.locked.has(pinFor.channel.key) ? 'Unlock channel' : 'Protect channel'} onClose={() => setPinFor(null)}>
        {pinFor?.kind === 'change' && (
          <ParentalPinForm key={pinFor.step} replace={pinFor.step === 'new'} prompt="Enter your current PIN." submitLabel="Continue"
            onVerified={() => { if (pinFor.step === 'verify') setPinFor({ kind: 'change', step: 'new' }); else setPinFor(null); }} />
        )}
        {pinFor && pinFor.kind !== 'change' && (
          <>
            <ParentalPinForm key={pinFor.kind === 'lock' ? pinFor.channel.key : 'adult'}
              prompt={pinFor.kind === 'adult' ? 'Enter your six-digit PIN to show adult channels until NEXUS is closed.'
                : `Enter your PIN to ${par.locked.has(pinFor.channel.key) ? 'remove the lock from' : 'lock'} ${pinFor.channel.name}.`}
              submitLabel={pinFor.kind === 'adult' ? 'Show adult channels' : par.locked.has(pinFor.channel.key) ? 'Unlock channel' : 'Lock channel'}
              onVerified={(created) => {
                if (pinFor.kind === 'adult') { unlockAdult(true); setPinFor(null); setSheet(null); return; }
                try {
                  // A PIN created from "lock this channel" locks it; otherwise toggle.
                  setChannelLocked(pinFor.channel.key, created || !par.locked.has(pinFor.channel.key));
                  setPinFor(null);
                } catch { setLockError('The lock could not be saved on this device. Nothing was changed.'); }
              }} />
            {lockError && <p className="source-alert" role="alert">{lockError}</p>}
          </>
        )}
      </Sheet>
      <Sheet open={sheet === 'groups'} title="Provider groups" onClose={() => setSheet(null)}>
        <OptionList label="Provider groups" value={filter.kind === 'group' ? filter.value : ''}
          options={groups.map((g) => ({ value: g.value, label: g.value, detail: String(g.count) }))}
          onChange={(v) => { setFilter({ kind: 'group', value: v }); setSheet(null); }} />
      </Sheet>
      <Sheet open={sheet === 'filters'} title="Filters" onClose={() => setSheet(null)}>
        <div className="settings">
          {countries.length > 0 && (
            <section className="stack-sm">
              <h3 className="nx-overline">Country</h3>
              <SearchField
                placeholder="Search countries"
                value={countryQuery}
                onChange={(event) => setCountryQuery(event.target.value)}
                onClear={() => setCountryQuery('')}
                aria-label="Search countries"
              />
              <OptionList label="Country" value={country}
                options={[{ value: ANY, label: '🌐  All countries' }, ...filteredCountries.map((c) => ({
                  value: c.value,
                  label: `${countryFlagEmoji(c.value) || '🏳️'}  ${countryName(c.value)}`,
                  detail: c.count.toLocaleString(),
                }))]}
                onChange={(v) => { setCountry(v); setCountryQuery(''); }} />
              {filteredCountries.length === 0 && <p className="inline-note">No countries found.</p>}
            </section>
          )}
          {languages.length > 1 && (
            <section className="stack-sm">
              <h3 className="nx-overline">Language</h3>
              <OptionList label="Language" value={language}
                options={[{ value: ANY, label: 'All languages' }, ...languages.map((l) => ({ value: l.value, label: languageName(l.value), detail: l.count.toLocaleString() }))]}
                onChange={(v) => setLanguage(v)} />
              {someLanguagesInferred && <p className="inline-note">Channels without a language tag are matched by their country’s main language.</p>}
            </section>
          )}
          {enabledSources.length > 1 && (
            <section className="stack-sm">
              <h3 className="nx-overline">Source</h3>
              <OptionList label="Source" value={sourceId}
                options={[{ value: ANY, label: 'All sources' }, ...enabledSources.map((s) => ({ value: s.id, label: s.name }))]}
                onChange={(v) => setSourceId(v)} />
            </section>
          )}
          <label className="row setting-row">
            <span>Hide duplicate channels</span>
            <Switch checked={hideDuplicates} label="Hide duplicate channels" onChange={(v) => { setHideDuplicates(v); try { localStorage.setItem(DEDUPE_KEY, v ? '1' : '0'); } catch { /* ignore */ } }} />
          </label>
          {par.pin === 'set' && <Button variant="ghost" block onClick={() => setPinFor({ kind: 'change', step: 'verify' })}>Change parental PIN</Button>}
          <label className="row setting-row">
            <span>Show adult channels</span>
            <Switch checked={showAdult} label="Show adult channels" onChange={(v) => { if (!v) unlockAdult(false); else setPinFor({ kind: 'adult' }); }} />
          </label>
          <Button variant="secondary" block onClick={() => setSheet(null)}>Done</Button>
        </div>
      </Sheet>
    </div>
  );
}
