import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CATEGORY_LABELS, CATEGORY_ORDER, canonicalCategory, channelLanguage, collapseDuplicates, countBy, countryFlagEmoji, countryName, formatTimeOfDay, languageName, type CanonicalCategory, type Channel } from '@nexus/core';
import { AppBar, Button, Chip, ChipRow, ChannelRow, IconButton, OptionList, SearchField, Sheet, Skeleton, StateView, Switch } from '@nexus/ui';
import { useChannels, useEpg } from '../data/DataContext';
import { library, useLibrary } from '../state/library';
import { health, useHealth } from '../state/health';
import { AddPlaylistPrompt, DemoBadge, useNow } from '../layout/common';
import { VirtualList } from '../layout/VirtualList';
import { useSources } from '../sources/useSources';
import { DEMO_SOURCE_ID } from '../sources/SourceManager';
import { getLockedChannels, hasParentalPin, setChannelLocked, setParentalPin, verifyParentalPin } from '../state/parentalPin';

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
  const [filter, setFilter] = useState<Filter>({ kind: 'special', value: ALL });
  const [query, setQuery] = useState('');
  const [country, setCountry] = useState(ANY);
  const [countryQuery, setCountryQuery] = useState('');
  const [sourceId, setSourceId] = useState(ANY);
  const [language, setLanguage] = useState(ANY);
  const [hideDuplicates, setHideDuplicates] = useState(() => { try { return localStorage.getItem(DEDUPE_KEY) === '1'; } catch { return false; } });
  const [sheet, setSheet] = useState<'filters' | 'groups' | null>(null);
  const [guideChannel, setGuideChannel] = useState<LiveChannel | null>(null);
  const [showGuideGrid, setShowGuideGrid] = useState(false);
  const [showAdult, setShowAdult] = useState(false);
  const [parentalOpen, setParentalOpen] = useState(false);
  const [parentalPin, setParentalPinValue] = useState('');
  const [parentalConfirm, setParentalConfirm] = useState('');
  const [parentalError, setParentalError] = useState('');
  const [parentalBusy, setParentalBusy] = useState(false);
  const [pinExists, setPinExists] = useState(() => hasParentalPin());
  const [lockedChannels, setLockedChannels] = useState<string[]>(() => getLockedChannels());
  const [parentalPurpose, setParentalPurpose] = useState<'adult' | 'manage-lock' | 'playback'>('adult');
  const [targetChannel, setTargetChannel] = useState<LiveChannel | null>(null);

  const all = useMemo<LiveChannel[]>(() => (channels.data ?? []).map((c) => ({ ...c, cat: c.category as CanonicalCategory ?? canonicalCategory(c.group, c.name) })), [channels.data]);
  const languages = useMemo(() => countBy(all, (c) => channelLanguage(c)?.code), [all]);
  const someLanguagesInferred = useMemo(() => all.some((c) => channelLanguage(c)?.inferred), [all]);
  const base = useMemo(() => {
    const filtered = all.filter((c) => (showAdult || c.cat !== 'adult')
      && (!country || c.country === country) && (!sourceId || (c.sourceId ?? DEMO_SOURCE_ID) === sourceId)
      && (!language || channelLanguage(c)?.code === language));
    // Opt-in only: the same broadcast listed in several groups/sources is shown once (best claimed quality).
    return hideDuplicates ? (collapseDuplicates(filtered) as LiveChannel[]) : filtered;
  }, [all, showAdult, country, sourceId, language, hideDuplicates]);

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
                  locked={lockedChannels.includes(c.key)}
                  onSelect={() => { if (lockedChannels.includes(c.key)) { setTargetChannel(c); setParentalPurpose('playback'); setParentalError(''); setParentalPinValue(''); setParentalOpen(true); } else navigate(`/player/live/${encodeURIComponent(c.key)}`); }}
                  onToggleFavorite={() => library.toggleFavoriteChannel(c.key)}
                  onToggleLock={() => { setTargetChannel(c); setParentalPurpose('manage-lock'); setParentalPurpose('adult'); setTargetChannel(null); setParentalError(''); setParentalPinValue(''); setParentalConfirm(''); setParentalOpen(true); }}
                />
                {c.epgId && <Button size="md" variant="ghost" className="live-guide-trigger" aria-label={`Guide for ${c.name}`} onClick={() => setGuideChannel(c)}>Guide</Button>}
              </div>
            );
          }}
        />
      )}
      <Sheet open={showGuideGrid} title="TV Guide · Next 6 hours" onClose={() => setShowGuideGrid(false)}>
        <div className="live-grid-guide" aria-label="Six-hour TV guide">
          {!epg.data || epg.data.size === 0 ? (
            <StateView kind="empty" title="Programme guide unavailable" message="Add a source with XMLTV programme data to see the TV guide." />
          ) : (() => {
            const from = now;
            const to = now + 6 * 60 * 60 * 1000;
            const guideRows = visible.filter((channel) => channel.epgId && epg.data!.range(channel.epgId, from, to).length > 0);
            return guideRows.length ? (
              <div className="live-grid-guide__scroller" role="region" aria-label="Scroll through TV guide times" tabIndex={0}>
                <div className="live-grid-guide__content">
                  <div className="live-grid-guide__header">
                    <div className="live-grid-guide__channel-heading">Channel</div>
                    <div className="live-grid-guide__ruler">{Array.from({ length: 7 }, (_, i) => <span key={i}>{formatTimeOfDay(from + i * 60 * 60 * 1000)}</span>)}</div>
                  </div>
                  {guideRows.map((channel) => {
                    const programmes = epg.data!.range(channel.epgId, from, to);
                    return (
                      <div className="live-grid-guide__row" key={channel.key}>
                        <div className="live-grid-guide__channel"><span>{channel.number ?? '—'}</span><strong>{channel.name}</strong></div>
                        <div className="live-grid-guide__track">
                          {programmes.map((programme) => {
                            const left = Math.max(0, (programme.start - from) / (6 * 60 * 60 * 1000) * 100);
                            const width = Math.max(3, (Math.min(programme.stop, to) - Math.max(programme.start, from)) / (6 * 60 * 60 * 1000) * 100);
                            return <article className="live-grid-guide__programme" key={`${programme.channelId}-${programme.start}`} style={{ left: `${left}%`, width: `${width}%` }} title={programme.title}>
                              <strong>{programme.title}</strong><span>{formatTimeOfDay(programme.start)}</span>
                            </article>;
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : <StateView kind="empty" title="No guide listings" message="None of the visible channels has programme data for the next six hours." />;
          })()}
        </div>
      </Sheet>
      <Sheet open={!!guideChannel} title={guideChannel ? `Guide · ${guideChannel.name}` : 'Programme guide'} onClose={() => setGuideChannel(null)}>
        {guideChannel && (
          <div className="live-guide">
            {!epg.data ? (
              <StateView kind="empty" title="Guide unavailable" message="No programme data is available for this channel yet." />
            ) : (() => {
              const programmes = epg.data.range(guideChannel.epgId, now, now + 6 * 60 * 60 * 1000);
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
      <Sheet open={parentalOpen} title={parentalPurpose === 'adult' ? (pinExists ? 'Parental controls' : 'Set parental PIN') : parentalPurpose === 'playback' ? 'Channel locked' : 'Protect channel'} onClose={() => setParentalOpen(false)}>
        <form className="settings stack-sm" onSubmit={(event) => {
          event.preventDefault();
          if (parentalBusy) return;
          setParentalBusy(true); setParentalError('');
          void (async () => {
            try {
              if (pinExists) {
                if (!await verifyParentalPin(parentalPin)) { setParentalError('Incorrect PIN. Try again.'); return; }
                if (parentalPurpose === 'adult') { setShowAdult(true); setSheet(null); }
                if (parentalPurpose === 'manage-lock' && targetChannel) {
                  const nextLocked = !lockedChannels.includes(targetChannel.key);
                  setChannelLocked(targetChannel.key, nextLocked);
                  setLockedChannels(getLockedChannels());
                }
                if (parentalPurpose === 'playback' && targetChannel) navigate(`/player/live/${encodeURIComponent(targetChannel.key)}`);
                setParentalOpen(false);
              } else {
                if (!/^\\d{6}$/.test(parentalPin)) { setParentalError('Choose a six-digit PIN.'); return; }
                if (parentalPin !== parentalConfirm) { setParentalError('The PINs do not match.'); return; }
                await setParentalPin(parentalPin);
                setPinExists(true);
                if (parentalPurpose === 'adult') { setShowAdult(true); setSheet(null); }
                if (parentalPurpose === 'manage-lock' && targetChannel) {
                  setChannelLocked(targetChannel.key, true);
                  setLockedChannels(getLockedChannels());
                }
                setParentalOpen(false);
              }
            } catch { setParentalError('Could not save or verify the PIN on this device.'); }
            finally { setParentalBusy(false); }
          })();
        }}>
          <p className="inline-note">{pinExists ? (parentalPurpose === 'adult' ? 'Enter your six-digit PIN to unlock adult channels for this session.' : parentalPurpose === 'playback' ? `Enter your PIN to watch ${targetChannel?.name ?? 'this channel'}.` : `Enter your PIN to ${targetChannel && lockedChannels.includes(targetChannel.key) ? 'unlock' : 'lock'} ${targetChannel?.name ?? 'this channel'}.`) : 'Create a six-digit PIN. It is stored as a salted, one-way hash on this device.'}</p>
          <label className="stack-xs"><span className="nx-overline">Six-digit PIN</span><input className="field" type="password" inputMode="numeric" autoComplete="new-password" pattern="[0-9]{6}" maxLength={6} value={parentalPin} onChange={(event) => setParentalPinValue(event.target.value.replace(/[^0-9]/g, '').slice(0, 6))} /></label>
          {!pinExists && <label className="stack-xs"><span className="nx-overline">Confirm PIN</span><input className="field" type="password" inputMode="numeric" autoComplete="new-password" pattern="[0-9]{6}" maxLength={6} value={parentalConfirm} onChange={(event) => setParentalConfirm(event.target.value.replace(/[^0-9]/g, '').slice(0, 6))} /></label>}
          {parentalError && <p className="source-alert" role="alert">{parentalError}</p>}
          <button className="nx-btn nx-btn--primary nx-btn--block" type="submit" disabled={parentalBusy || parentalPin.length !== 6 || (!pinExists && parentalConfirm.length !== 6)}>{parentalBusy ? "Please wait…" : !pinExists ? "Create PIN" : parentalPurpose === 'adult' ? "Unlock adult channels" : parentalPurpose === 'playback' ? "Unlock & watch" : lockedChannels.includes(targetChannel?.key ?? '') ? "Unlock channel" : "Lock channel"}</button>
        </form>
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
          <label className="row setting-row">
            <span>Show adult channels</span>
            <Switch checked={showAdult} label="Show adult channels" onChange={(v) => { if (!v) { setShowAdult(false); return; } setParentalError(''); setParentalPinValue(''); setParentalConfirm(''); setParentalOpen(true); }} />
          </label>
          <Button variant="secondary" block onClick={() => setSheet(null)}>Done</Button>
        </div>
      </Sheet>
    </div>
  );
}
