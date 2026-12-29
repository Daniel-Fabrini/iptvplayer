import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import { playbackGate } from '../state/playbackGate';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ASPECT_MODES, INITIAL_SNAPSHOT, catchupUrl, choiceOf, pickSubtitle, pickTrack, isCatchupAvailable, formatClock, formatTimeOfDay, nextVariantToTry, srtToVtt, subtitleLanguages, subtitleSearchParams, variantFallbackOrder, variantIndex, variantView, variantKeepsWaiting, VARIANT_AUTO_SWITCH_MS, VARIANT_RECHECK_MS, type AspectMode, type Channel, type EpgIndex, type Episode, type MediaItem, type SubtitleFacts, type SubtitleResult } from '@nexus/core';
import { Badge, Button, ChannelLogo, IconButton, OptionList, Sheet, Spinner, StateView, ProgressBar } from '@nexus/ui';
import { useChannels, useEpg, useAllMedia } from '../data/DataContext';
import { library } from '../state/library';
import { health } from '../state/health';
import { isIncognito, onIncognitoEnd } from '../state/incognito';
import { onProfileChange } from '../state/profileScope';
import { VirtualList } from '../layout/VirtualList';
import { ChannelRow } from '@nexus/ui';
import { STREAM_BY_URL } from '../data/demo';
import { useNow } from '../layout/common';
import { FAILURE_SOURCE, WebPlayerEngine, type FailureCause, type WebPlayerSnapshot } from './WebPlayerEngine';
import { MAX_PROGRAMMES, buildPlayRequest, nativeBridge, type NativePlayItem, type NativeSubtitleSearch } from '../native/bridge';
import { downloadOnlineSubtitle, onlineSubtitlesAvailable, searchOnlineSubtitles, subtitleLanguageLabel, type SubtitleFailure } from '../native/subtitles';
import { onlineSubtitleChoices } from '../state/onlineSubtitles';
import { rememberVariant, rememberVariantForSession, usePreferredVariants, useVariantGroups, variantChoices, variantLabelOf } from '../state/channelVariants';
import { grantChannelPass, unlockAdult, useParental, type ParentalSnapshot } from '../state/parentalPin';
import { playbackList } from '../state/liveContext';
import { ParentalPinForm } from '../layout/ParentalPin';
import { nativePrefs, usePlayerPrefs } from '../state/playerPrefs';
import { seriesTracks, zapTimes } from '../state/playbackMemory';
import { localeStore, useT, type MessageKey } from '../i18n';
import { backspaceDigit, commitDigits, findByNumber, isTypingTarget, pressDigit as addDigit, zapTarget } from './channelEntry';
import { isAdultMedia, runtime } from '../screens/vodModel';
import { ownEpisodeTitle } from '../screens/series/seriesModel';
import { playerTitle } from '../screens/titleVersions';
import { playerOverlay } from './overlayState';
import { liveInfo, vodTimes } from './infoBar';
import './player.css';

interface Playable {
  id: string;
  title: string;
  subtitle: string;
  url: string;
  live: boolean;
  channel?: Channel;
  /** A past programme from the provider's archive (catch-up): played like VOD, no zapping. */
  catchup?: boolean;
  /** Adult film or series (by genre): needs the adult unlock, never playable in a child profile. */
  adult?: boolean;
  /** The film / series played (profile rules: blocked categories and groups). */
  media?: MediaItem;
  /** Episodes: this one and the ones after it, in season / episode order. */
  episodes?: { id: string; title: string; url: string; season: number; episode: number }[];
  /** A language version of a film / series ("Dublado", "Legendado"…): shown under the clean title (also natively). */
  version?: string;
  /** Episodes: the series, for the per-series audio / subtitle memory. */
  seriesId?: string;
}

/** Channel watched before the current one (per tab), for the "last channel" button. */
let lastChannelKey: string | undefined;
let currentChannelKey: string | undefined;
// Memory only; what was zapped through while incognito is forgotten when incognito ends, and the next profile
// never inherits the previous profile's channels.
onIncognitoEnd(() => { lastChannelKey = undefined; currentChannelKey = undefined; });
onProfileChange(() => { lastChannelKey = undefined; currentChannelKey = undefined; });

/**
 * Presentation only, on a source change (channel zap, next episode): the subtitle / caption lines the previous stream
 * left on the <video> element's text tracks are removed, so none stays on screen over the new channel (a track the
 * new stream does not use would otherwise keep showing its last line). Runs right after `load()` tore the previous
 * stream down and before the new one has delivered any cue; the engine and its tracks are left as they are.
 */
export function clearStaleCues(video: HTMLVideoElement): void {
  const tracks = video.textTracks;
  if (!tracks) return;
  for (let i = 0; i < tracks.length; i++) {
    const track = tracks[i]!;
    const cues = track.cues;
    if (!cues) continue; // a disabled track exposes no cues (and shows none)
    for (const cue of Array.from(cues)) { try { track.removeCue(cue); } catch { /* not removable: left to the browser */ } }
  }
}

/** Zapping waits this long after the last press so quick CH+ CH+ CH+ starts one stream, not three. */
export const ZAP_DEBOUNCE_MS = 400;
const NOTICE_MS = 2500;
const UP_NEXT_SECONDS = 5;
const GUIDE_HOURS = 12;

/** Viewer profiles (when available) block channels outright: no PIN can unlock them. */
const profileBlocked = (par: ParentalSnapshot, c: Channel) => par.blocked(c);

function usePlayable(kind?: string, id?: string, start?: number, stop?: number): { playable?: Playable; loading: boolean; notFound: boolean; channels: Channel[] } {
  const channels = useChannels();
  const t = useT();
  // Every title, also those the active profile may not see: a deep link to one gets the profile refusal, not "not found".
  const media = useAllMedia();
  const epg = useEpg();
  // Fixed once per catch-up route: shift/default templates embed "now", so recomputing it would
  // change the URL and restart the replay whenever channels or the guide reload.
  const [routeNow] = useState(() => ({ key: `${kind}:${id}:${start}:${stop}`, at: Date.now() }));
  const nowRef = useRef(routeNow);
  if (nowRef.current.key !== `${kind}:${id}:${start}:${stop}`) nowRef.current = { key: `${kind}:${id}:${start}:${stop}`, at: Date.now() };
  const catchupNow = nowRef.current.at;
  return useMemo(() => {
    const decoded = id ? decodeURIComponent(id) : '';
    if (kind === 'catchup') {
      // Only when the source really offers an archive for this channel and time (never simulated).
      const c = channels.data?.find((x) => x.key === decoded);
      const now = catchupNow;
      const ok = !!c && start !== undefined && stop !== undefined && stop > start && isCatchupAvailable(c, { start, stop }, now);
      const url = ok ? catchupUrl(c!, { start: start!, stop: stop! }, now) : undefined;
      const programme = c && start !== undefined ? epg.data?.programmeAt(c.epgId, start) : undefined;
      return {
        playable: c && url ? { id: `catchup:${c.key}:${start}`, title: programme?.title ?? c.name, subtitle: c.name, url, live: false, channel: c, catchup: true } : undefined,
        loading: !channels.data && channels.status !== 'error', notFound: !!channels.data && !url, channels: [],
      };
    }
    if (kind === 'live') {
      const c = channels.data?.find((x) => x.key === decoded);
      return {
        playable: c && { id: c.key, title: c.name, subtitle: c.group, url: c.url, live: true, channel: c },
        loading: !channels.data && channels.status !== 'error', notFound: !!channels.data && !c, channels: channels.data ?? [],
      };
    }
    const all: MediaItem[] = media.data ?? [];
    let p: Playable | undefined;
    if (kind === 'movie') {
      const m = all.find((x) => x.id === decoded);
      // A language version ("Filme (Dublado)") shows its clean title, with "Dublado" in the line under it.
      const shown = m?.url ? playerTitle(m, t) : undefined;
      if (m?.url && shown) {
        p = {
          id: m.id, title: shown.title, version: shown.version, subtitle: [shown.version, `${m.year} · ${m.genres.join(' · ')}`].filter(Boolean).join(' · '),
          url: m.url, live: false, adult: isAdultMedia(m), media: m,
        };
      }
    } else if (kind === 'episode') {
      for (const s of all) {
        const e = s.episodes?.find((x) => x.id === decoded);
        if (!e) continue;
        const ordered = [...(s.episodes ?? [])].filter((x) => !!x.url).sort((a, b) => a.season - b.season || a.episode - b.episode);
        const from = ordered.findIndex((x) => x.id === e.id);
        // The episode's own title only when it says more than its code (device test: "S1 · E1 — S01E01").
        const named = (x: Episode) => { const own = ownEpisodeTitle(x); return own ? ` — ${own}` : ''; };
        const shown = playerTitle(s, t);
        p = {
          id: e.id, seriesId: s.id, title: shown.title, version: shown.version, subtitle: `${shown.version ? `${shown.version} · ` : ''}S${e.season} · E${e.episode}${named(e)}`,
          url: e.url, live: false, adult: isAdultMedia(s), media: s,
          episodes: ordered.slice(Math.max(0, from)).map((x) => ({ id: x.id, title: `${shown.title} · S${x.season} · E${x.episode}${named(x)}`, url: x.url, season: x.season, episode: x.episode })),
        };
      }
    }
    return { playable: p, loading: !media.data && media.status !== 'error', notFound: !!media.data && !p, channels: [] };
  }, [kind, id, start, stop, catchupNow, channels.data, channels.status, media.data, media.status, epg.data, t]);
}

/** What OpenSubtitles.com is searched with for one film or episode of the playable (undefined: live, catch-up, unknown). */
function subtitleFactsFor(p: Playable, itemId: string): SubtitleFacts | undefined {
  const m = p.media;
  if (!m || p.live || p.catchup) return undefined;
  if (m.kind === 'movie') return { kind: 'movie', title: m.title, year: m.year, ...(m.tmdbId ? { tmdbId: m.tmdbId } : {}) };
  const e = m.episodes?.find((x) => x.id === itemId);
  return e ? { kind: 'episode', title: m.title, ...(m.tmdbId ? { tmdbId: m.tmdbId } : {}), season: e.season, episode: e.episode } : undefined;
}

/**
 * The online subtitle search for one film / episode (core subtitleSearchParams + subtitleLanguages), with the subtitle
 * this profile chose for it before (`chosen`, for the native player to apply at start when it still has the file).
 */
function subtitleSearchFor(p: Playable, itemId: string, subtitlePref: string, withChoice = true): NativeSubtitleSearch | undefined {
  const facts = subtitleFactsFor(p, itemId);
  const params = facts ? subtitleSearchParams(facts) : undefined;
  if (!params) return undefined;
  const c = withChoice ? onlineSubtitleChoices.get(itemId) : undefined;
  return {
    params, languages: subtitleLanguages(subtitlePref, localeStore.get()),
    ...(c ? { chosen: { fileId: c.fileId, language: c.language, format: c.format, ...(c.release ? { release: c.release } : {}) } } : {}),
  };
}

/** Value of the online subtitle in the web player's subtitle list. */
const ONLINE_TRACK = -2;

/** The series memory sent to the native player (it reports new choices back via __nexusTrackChoice). */
export function seriesRequest(seriesId: string) {
  const pref = seriesTracks.get(seriesId);
  return { id: seriesId, ...(pref?.audio ? { audio: pref.audio } : {}), ...(pref?.subtitle ? { subtitle: pref.subtitle } : {}) };
}

/** Guide entries for the native mini-guide: what is on now and up to MAX_PROGRAMMES after it. */
export function guideFor(epg: EpgIndex | undefined, epgId: string | undefined, now: number) {
  if (!epg || !epgId) return undefined;
  return epg.range(epgId, now, now + GUIDE_HOURS * 3_600_000).filter((p) => p.stop > now).slice(0, MAX_PROGRAMMES)
    .map((p) => ({ title: p.title, start: p.start, stop: p.stop }));
}

const ERROR_TITLE: Record<string, MessageKey> = {
  provider: 'player.errorTitle.provider', network: 'player.errorTitle.network', player: 'player.errorTitle.player', unknown: 'player.errorTitle.unknown',
};

/**
 * Catch-up (archive) failures get their own message: the provider refusing the archive, the
 * programme gone from it, or the archive not answering — never a generic "can't play".
 * Undefined for causes that are not archive-specific (decoder, format…).
 */
export function catchupErrorKey(cause: FailureCause): MessageKey | undefined {
  switch (cause) {
    case 'access-denied': return 'player.catchup.access-denied';
    case 'not-found': return 'player.catchup.not-found';
    case 'network': case 'slow-start': return 'player.catchup.timeout';
    case 'server': case 'bad-manifest': case 'stream-ended': return 'player.catchup.server';
    default: return undefined;
  }
}

export function PlayerScreen() {
  const { kind, id } = useParams();
  const [search] = useSearchParams();
  const num = (v: string | null) => (v && /^\d+$/.test(v) ? Number(v) : undefined);
  const navigate = useNavigate();
  const t = useT();
  const prefs = usePlayerPrefs();
  const { playable, loading, notFound, channels: catalogue } = usePlayable(kind, id, num(search.get('start')), num(search.get('stop')));
  const par = useParental();
  // Parental controls are enforced here, where every route into playback ends up.
  // A channel blocked by the viewer profile is final; a locked one asks for the PIN.
  const childProfile = par.profile.kind !== 'adult';
  const notInProfile = (!!playable?.channel && profileBlocked(par, playable.channel)) || (!!playable?.adult && childProfile) || (!!playable?.media && par.mediaBlocked(playable.media));
  const blocked = notInProfile || (!!playable?.channel && par.restricted(playable.channel)) || (!!playable?.adult && !par.adultUnlocked);
  // Zapping, numeric entry, the channel list and the native player only ever see channels that may be played,
  // and stay inside the list the viewer chose in Live TV (e.g. only Brazil), when the channel came from it.
  const scope = playbackList();
  // Quality versions of a channel ("Hide duplicate channels"): each channel is listed and zapped once — the version
  // being played for its own channel — and the others are offered under "Quality".
  const variantGroups = useVariantGroups();
  const preferredVariants = usePreferredVariants();
  const variantsByKey = useMemo(() => variantIndex(variantGroups), [variantGroups]);
  const playableChannels = useMemo(() => {
    const versionsOf = (key: string) => variantsByKey.get(key)?.variants.map((v) => v.key) ?? [key];
    let list = catalogue;
    // Live TV's list holds one version per channel: the one played here may be another version of a listed channel.
    const current = new Set(playable ? versionsOf(playable.id) : []);
    if (scope && playable && scope.keys.some((k) => current.has(k))) {
      const byKey = new Map(catalogue.map((c) => [c.key, c]));
      const keys = new Set<string>();
      for (const k of scope.keys) for (const v of [k, ...versionsOf(k)]) keys.add(v);
      list = [...keys].map((k) => byKey.get(k)).filter((c): c is Channel => !!c);
    }
    // A version that needs the PIN (or is hidden, or not in the profile) is never listed, zapped to or offered.
    return list.filter((c) => !profileBlocked(par, c) && (c.key === playable?.id || (!par.restricted(c) && !par.hidden(c))));
  }, [catalogue, par, playable, scope, variantsByKey]);
  const view = useMemo(() => variantView(playableChannels, variantGroups, { preferred: preferredVariants, current: playable?.id }), [playableChannels, variantGroups, preferredVariants, playable?.id]);
  const channels = view.list;
  const altLabel = useCallback((n: number) => t('variants.alternative', { n }), [t]);
  const currentGroup = playable?.channel && !playable.catchup ? view.groupOf(playable.id) : undefined;
  const qualityChoices = useMemo(() => variantChoices(currentGroup, altLabel, playable?.id), [currentGroup, altLabel, playable?.id]);
  const qualityLabel = playable ? variantLabelOf(qualityChoices, playable.id) : undefined;
  const epg = useEpg();
  const now = useNow(15_000);

  const videoRef = useRef<HTMLVideoElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const [engine, setEngine] = useState<WebPlayerEngine | null>(null);
  const snap: WebPlayerSnapshot = useSyncExternalStore(engine?.subscribe ?? noopSubscribe, engine?.getSnapshot ?? initialSnapshot);

  const [controlsVisible, setControlsVisible] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [digits, setDigits] = useState('');
  const digitTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [notice, setNotice] = useState<string>();
  const noticeTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [pendingZap, setPendingZap] = useState<number>();
  // Has the current stream shown a frame yet? Decides between the centred loader and a discreet chip.
  const [startedUrl, setStartedUrl] = useState<string>();
  useEffect(() => { if (snap.status === 'playing' && playable?.url) setStartedUrl(playable.url); }, [snap.status, playable?.url]);
  const started = !!playable && startedUrl === playable.url;
  const zapTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [upNext, setUpNext] = useState<number>();
  const [aspect, setAspect] = useState<AspectMode>(() => {
    try { const stored = localStorage.getItem('nexus.player.aspect') as AspectMode | null; if (stored && ASPECT_MODES.includes(stored)) return stored; } catch { /* default */ }
    return kind === 'live' ? prefs.live.aspect : prefs.vod.aspect;
  });
  const hideTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // Online subtitles (OpenSubtitles.com, searched and downloaded by the shell): the results sheet and the subtitle added
  // to the <video> as a WebVTT <track> (Blob URL). Offered only when the shell reports the capability.
  const [onlineOpen, setOnlineOpen] = useState(false);
  const [online, setOnline] = useState<{ for?: string; busy?: 'searching' | 'downloading'; results?: SubtitleResult[]; failure?: SubtitleFailure }>({});
  const [onlineTrack, setOnlineTrack] = useState<{ for: string; url: string; label: string; language: string }>();

  const back = useCallback(() => (window.history.length > 1 ? navigate(-1) : navigate(playable?.live ? '/live' : '/cinema')), [navigate, playable?.live]);

  // Android shell: playback is handed to the native Media3 player; the web player is not mounted.
  const native = nativeBridge();
  const [nativeRefused, setNativeRefused] = useState(false);
  // Give the guide a moment to load so the native mini-guide has programmes, without holding playback up.
  const [guideWaitOver, setGuideWaitOver] = useState(false);
  useEffect(() => { const timer = setTimeout(() => setGuideWaitOver(true), 1500); return () => clearTimeout(timer); }, []);
  const guideReady = guideWaitOver || epg.status === 'success' || epg.status === 'error' || !playable?.channel;
  const handedOff = useRef<string>(undefined);
  useEffect(() => {
    if (!native || !playable || blocked || !guideReady || handedOff.current === playable.id) return;
    handedOff.current = playable.id;
    setNativeRefused(false);
    const at = Date.now();
    let items: (NativePlayItem & { epgId?: string })[];
    if (playable.catchup) items = [{ key: playable.id, title: `${playable.subtitle} · ${playable.title}`, url: playable.url, number: playable.channel?.number, logo: playable.channel?.logo }];
    else if (playable.channel) items = channels.map((c) => ({ key: c.key, title: c.name, url: c.url, number: c.number, logo: c.logo, epgId: c.epgId }));
    else {
      // VOD: the version label under the title, and (when the shell offers it) the online subtitle search per item.
      const offersSubtitles = onlineSubtitlesAvailable(native);
      const vod = (key: string) => {
        const search = offersSubtitles ? subtitleSearchFor(playable, key, prefs.subtitleLanguage) : undefined;
        return { ...(playable.version ? { detail: playable.version } : {}), ...(search ? { subtitleSearch: search } : {}) };
      };
      items = playable.episodes?.length
        ? playable.episodes.map((e) => ({ key: e.id, title: e.title, url: e.url, ...vod(e.id) }))
        : [{ key: playable.id, title: playable.title, url: playable.url, ...vod(playable.id) }];
    }
    const saved = !playable.live ? library.get().progress[playable.id] : undefined;
    const request = buildPlayRequest(items, playable.id, {
      live: playable.live, startAt: saved?.position, hints: playable.channel?.hints, listName: playable.channel && !playable.catchup ? scope?.label : undefined,
      prefs: nativePrefs(prefs, playable.live), autoNext: playable.episodes ? prefs.autoNext : undefined, locale: localeStore.get(), catchup: playable.catchup || undefined,
      guide: (it) => guideFor(epg.data, it.epgId, at),
      // Each channel's versions for the native "Quality" list (only the items actually sent).
      variants: playable.channel && !playable.catchup ? (it) => {
        const g = view.groupOf(it.key);
        const choices = variantChoices(g, altLabel, it.key);
        return g && choices.length > 1 ? {
          group: g.id, variants: choices.map((ch) => ({ key: ch.channel.key, title: ch.channel.name, url: ch.channel.url, label: ch.label })),
          order: variantFallbackOrder(choices.map((ch) => ch.channel)).map((c) => c.key),
        } : undefined;
      } : undefined,
      series: playable.seriesId ? seriesRequest(playable.seriesId) : undefined,
      incognito: isIncognito(),
    });
    // The shell refuses streams it cannot open (only http/https); say so instead of silently going back.
    playbackGate.markStart();
    const accepted = native.play(JSON.stringify(request));
    if (!accepted) { setNativeRefused(true); return; }
    if (playable.live) library.markChannelWatched(playable.id);
    back();
  }, [native, playable?.id, blocked, guideReady]); // eslint-disable-line react-hooks/exhaustive-deps

  // Engine lifecycle: one engine per mounted <video> (the element mounts once the item resolves).
  const hasVideo = !!playable && !native && !blocked;
  useEffect(() => {
    if (!hasVideo || !videoRef.current) return;
    const e = new WebPlayerEngine(videoRef.current);
    setEngine(e);
    return () => { e.destroy(); setEngine(null); };
  }, [hasVideo]);

  // Load the stream whenever the playable changes (incl. channel zapping). load() tears the previous stream down.
  useEffect(() => {
    if (!engine || !playable) return;
    playbackGate.markStart(); // background list/guide refresh waits until the stream has started
    const saved = !playable.live ? library.get().progress[playable.id] : undefined;
    engine.load(playable.url, {
      live: playable.live, startAt: saved?.position,
      audioLanguage: prefs.audioLanguage || undefined, subtitleLanguage: prefs.subtitles ? prefs.subtitleLanguage || undefined : undefined,
    });
    if (videoRef.current) clearStaleCues(videoRef.current);
    setUpNext(undefined);
    if (playable.live) {
      library.markChannelWatched(playable.id);
      // Another version of the same channel (Quality) is not a channel change: "Last channel" stays where it was.
      const sameChannel = !!currentChannelKey && !!view.groupOf(playable.id)?.variants.some((v) => v.key === currentChannelKey);
      if (currentChannelKey !== playable.id) { if (!sameChannel) lastChannelKey = currentChannelKey; currentChannelKey = playable.id; }
    }
  }, [engine, playable?.id, playable?.url]); // eslint-disable-line react-hooks/exhaustive-deps

  // Owner's rule: a version of a live channel that has not started within VARIANT_AUTO_SWITCH_MS gives way to the next
  // one of the same channel (default order: FHD², FHD, HD², HD, SD…), each tried once per opening, through the normal channel
  // change. A version that opened this way is kept for the session only; a choice in "Quality" or a zap starts over.
  const fallback = useRef<{ group?: string; tried: Set<string>; auto?: string; timer?: ReturnType<typeof setTimeout> }>({ tried: new Set() });
  const autoNext = useRef<string>(undefined);
  useEffect(() => {
    const f = fallback.current;
    clearTimeout(f.timer);
    const key = playable?.id;
    const automatic = !!key && autoNext.current === key;
    autoNext.current = undefined;
    if (!engine || !key || !playable?.live || playable.catchup || !currentGroup || qualityChoices.length < 2) { f.group = undefined; f.tried = new Set(); f.auto = undefined; return; }
    if (!automatic || f.group !== currentGroup.id) { f.group = currentGroup.id; f.tried = new Set(); }
    f.tried.add(key);
    f.auto = automatic ? key : undefined;
    const choices = qualityChoices;
    const openedAt = Date.now();
    let lastBuffered = 0;
    const check = () => {
      const s = engine.getSnapshot();
      if (s.status === 'playing' || s.status === 'paused') return;
      // Still loading (data arriving, no error): more time, up to VARIANT_MAX_WAIT_MS (device test: slow channels switched).
      const loading = (s.status === 'loading' || s.status === 'buffering') && s.bufferedAhead > 0 && s.bufferedAhead !== lastBuffered;
      lastBuffered = s.bufferedAhead;
      if (variantKeepsWaiting(loading, Date.now() - openedAt)) { f.timer = setTimeout(check, VARIANT_RECHECK_MS); return; }
      const next = nextVariantToTry(variantFallbackOrder(choices.map((c) => c.channel)).map((c) => c.key), key, f.tried);
      if (!next) return; // every version tried: the usual reconnect / error states stay
      showNotice(t('player.openingVersion', { label: choices.find((c) => c.channel.key === next)?.label ?? '' }));
      autoNext.current = next;
      navigate(`/player/live/${encodeURIComponent(next)}`, { replace: true });
    };
    f.timer = setTimeout(check, VARIANT_AUTO_SWITCH_MS);
    return () => clearTimeout(f.timer);
  }, [engine, playable?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const f = fallback.current;
    // The engine's own snapshot: right after a change the rendered one may still be the previous stream's.
    if (snap.status !== 'playing' || !engine || engine.getSnapshot().status !== 'playing' || !playable || !f.tried.has(playable.id)) return;
    clearTimeout(f.timer);
    if (f.auto === playable.id && f.group) rememberVariantForSession(f.group, playable.id);
    f.auto = undefined;
  }, [snap.status, playable?.id, engine]); // eslint-disable-line react-hooks/exhaustive-deps

  // Zapping time (web): stream load → first 'playing' of that stream, logged in Settings → Player.
  const zapStart = useRef<{ id: string; at: number; kind: 'start' | 'zap' }>(undefined);
  const firstLive = useRef(true);
  useEffect(() => {
    if (!engine || !playable?.live) { zapStart.current = undefined; return; }
    zapStart.current = { id: playable.id, at: performance.now(), kind: firstLive.current ? 'start' : 'zap' };
    firstLive.current = false;
  }, [engine, playable?.id, playable?.live]);
  useEffect(() => {
    const z = zapStart.current;
    if (snap.status !== 'playing' || !z || z.id !== playable?.id) return;
    zapStart.current = undefined;
    zapTimes.record({ ms: performance.now() - z.at, engine: 'web', kind: z.kind });
  }, [snap.status, playable?.id]);

  // Series: apply the remembered audio / subtitle track once the episode's tracks are known; when no
  // matching track exists the global preferences (already applied by the engine) stay.
  const appliedTracks = useRef<{ id?: string; audio?: boolean; subtitle?: boolean }>({});
  useEffect(() => {
    if (!engine || !playable?.seriesId) return;
    if (appliedTracks.current.id !== playable.id) appliedTracks.current = { id: playable.id };
    const pref = seriesTracks.get(playable.seriesId);
    if (!pref) return;
    const done = appliedTracks.current;
    if (!done.audio && snap.audioTracks.length > 1) {
      done.audio = true;
      const id = pickTrack(snap.audioTracks, pref.audio);
      if (id !== undefined && id !== snap.audioTrack) engine.setAudioTrack(id);
    }
    if (!done.subtitle && snap.subtitleTracks.length) {
      done.subtitle = true;
      const id = pickSubtitle(snap.subtitleTracks, pref.subtitle);
      if (id !== undefined && id !== snap.subtitleTrack) engine.setSubtitleTrack(id);
    }
  }, [engine, playable?.id, playable?.seriesId, snap.audioTracks, snap.subtitleTracks]); // eslint-disable-line react-hooks/exhaustive-deps

  const chooseAudio = (id: number) => {
    engine?.setAudioTrack(id);
    if (playable?.seriesId) seriesTracks.remember(playable.seriesId, 'audio', choiceOf(snap.audioTracks, id));
  };
  const chooseSubtitle = (id: number) => {
    setOnlineTrack(undefined); // one subtitle at a time
    engine?.setSubtitleTrack(id);
    if (playable?.seriesId) seriesTracks.remember(playable.seriesId, 'subtitle', choiceOf(snap.subtitleTracks, id));
  };

  // Channel health: remember streams that fail so Live TV can warn before zapping.
  useEffect(() => {
    if (!playable?.live) return;
    if (snap.status === 'playing') health.reportOk(playable.id);
    else if (snap.status === 'error' && snap.error) health.reportFailure(playable.id, snap.error.kind);
  }, [snap.status, snap.error, playable?.id, playable?.live]);

  // Persist VOD progress periodically and on exit.
  useEffect(() => {
    if (!engine || !playable || playable.live || playable.catchup) return;
    const save = () => { const s = engine.getSnapshot(); library.saveProgress(playable.id, s.currentTime, s.duration); };
    const timer = setInterval(save, 5000);
    return () => { clearInterval(timer); save(); };
  }, [engine, playable]);

  // Series: offer the next episode when one ends (cancellable countdown).
  const nextEpisode = playable?.episodes?.[1];
  // Only the episode that actually ended starts the countdown: right after navigating to the next one,
  // the engine still reports 'ended' (for the previous stream) until the new load runs.
  const endedId = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (snap.status !== 'ended' || !playable || !nextEpisode || !prefs.autoNext) return;
    if (endedId.current === playable.id || engine?.getSnapshot().status !== 'ended') return;
    endedId.current = playable.id;
    setUpNext(UP_NEXT_SECONDS);
  }, [snap.status, playable, nextEpisode, prefs.autoNext, engine]);
  useEffect(() => {
    if (upNext === undefined || !nextEpisode) return;
    if (upNext <= 0) { setUpNext(undefined); navigate(`/player/episode/${encodeURIComponent(nextEpisode.id)}`, { replace: true }); return; }
    const timer = setTimeout(() => setUpNext((s) => (s === undefined ? s : s - 1)), 1000);
    return () => clearTimeout(timer);
  }, [upNext, nextEpisode, navigate]);

  // Auto-hide controls while playing.
  const poke = useCallback(() => {
    setControlsVisible(true);
    clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setControlsVisible(false), 3500);
  }, []);
  useEffect(() => {
    if (snap.status !== 'playing' || settingsOpen) { clearTimeout(hideTimer.current); setControlsVisible(true); }
    else poke();
    return () => clearTimeout(hideTimer.current);
  }, [snap.status, settingsOpen, poke]);

  const showNotice = useCallback((text: string) => {
    setNotice(text);
    clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(undefined), NOTICE_MS);
  }, []);

  const goToChannel = useCallback((key: string) => {
    clearTimeout(zapTimer.current);
    setPendingZap(undefined);
    if (key !== playable?.id) navigate(`/player/live/${encodeURIComponent(key)}`, { replace: true });
  }, [navigate, playable?.id]);

  // Debounced zapping inside the scoped list: presses move a target; the stream changes once they stop.
  const currentIndex = playable?.channel ? channels.findIndex((c) => c.key === playable.channel!.key) : -1;
  const pendingRef = useRef<number>(undefined);
  const zap = useCallback((delta: number) => {
    if (currentIndex < 0 || channels.length < 2) return;
    const target = zapTarget(currentIndex, pendingRef.current, delta, channels.length);
    pendingRef.current = target;
    setPendingZap(target);
    clearTimeout(zapTimer.current);
    zapTimer.current = setTimeout(() => {
      pendingRef.current = undefined;
      setPendingZap(undefined);
      const next = channels[target];
      if (next) goToChannel(next.key);
    }, ZAP_DEBOUNCE_MS);
  }, [channels, currentIndex, goToChannel]);
  useEffect(() => () => { clearTimeout(zapTimer.current); clearTimeout(digitTimer.current); clearTimeout(noticeTimer.current); }, []);
  useEffect(() => { pendingRef.current = undefined; }, [playable?.id]);

  const previousChannel = lastChannelKey && channels.some((c) => c.key === view.shownKey(lastChannelKey!) && c.key !== playable?.id) ? view.shownKey(lastChannelKey) : undefined;

  // "Quality": another version of this channel plays at once (same path as a channel change) and is remembered.
  const [qualityOpen, setQualityOpen] = useState(false);
  const chooseVersion = useCallback((key: string) => {
    setQualityOpen(false);
    setSettingsOpen(false);
    if (currentGroup) rememberVariant(currentGroup.id, key);
    goToChannel(key);
  }, [currentGroup, goToChannel]);
  const nextVersion = qualityChoices.length > 1 ? qualityChoices[(qualityChoices.findIndex((c) => c.channel.key === playable?.id) + 1) % qualityChoices.length]?.channel : undefined;

  // Online subtitles: search (the shell has the key), pick, add as a WebVTT <track>. Results belong to one item.
  const webOnline = !!playable?.media && !playable.live && !playable.catchup && onlineSubtitlesAvailable();
  const searchOnline = useCallback(async () => {
    if (!playable) return;
    const id = playable.id;
    const search = subtitleSearchFor(playable, id, prefs.subtitleLanguage, false);
    if (!search) { setOnline({ for: id, failure: { ok: false, error: 'no-results' } }); return; }
    setOnline({ for: id, busy: 'searching' });
    const out = await searchOnlineSubtitles(search);
    setOnline((cur) => (cur.for !== id ? cur : out.ok ? { for: id, results: out.results } : { for: id, failure: out }));
  }, [playable, prefs.subtitleLanguage]);
  const openOnline = useCallback(() => {
    setSettingsOpen(false);
    setOnlineOpen(true);
    if (online.for !== playable?.id || (!online.busy && !online.results?.length)) void searchOnline();
  }, [online, playable?.id, searchOnline]);
  const pickOnline = useCallback(async (r: SubtitleResult) => {
    if (!playable) return;
    const id = playable.id;
    setOnline((cur) => ({ ...cur, busy: 'downloading', failure: undefined }));
    const out = await downloadOnlineSubtitle(r.fileId, { incognito: isIncognito() });
    if (!out.ok) { setOnline((cur) => (cur.for !== id ? cur : { ...cur, busy: undefined, failure: out })); return; }
    const language = subtitleLanguageLabel(r.language, t);
    const url = URL.createObjectURL(new Blob([srtToVtt(out.text)], { type: 'text/vtt' }));
    engine?.setSubtitleTrack(-1); // the stream's own subtitles off: one subtitle at a time
    setOnlineTrack({ for: id, url, label: `${language} · OpenSubtitles.com`, language: r.language });
    setOnline((cur) => ({ ...cur, busy: undefined }));
    setOnlineOpen(false);
    showNotice(t('subtitles.added', { label: language }));
  }, [playable, engine, t, showNotice]);
  // Another film / episode: its own search; the subtitle added to the previous one goes.
  useEffect(() => { setOnline({}); setOnlineOpen(false); setOnlineTrack(undefined); }, [playable?.id]);
  // The added subtitle shows at once (a <track> added later is not shown by itself); its Blob URL is released after.
  useEffect(() => {
    if (!onlineTrack) return;
    const el = videoRef.current?.querySelector<HTMLTrackElement>('track[data-online]');
    const show = () => { if (el?.track) el.track.mode = 'showing'; };
    show();
    el?.addEventListener('load', show);
    return () => { el?.removeEventListener('load', show); URL.revokeObjectURL?.(onlineTrack.url); };
  }, [onlineTrack]);
  const onlineFailure = (f: SubtitleFailure): string => {
    switch (f.error) {
      case 'no-results': {
        const langs = subtitleLanguages(prefs.subtitleLanguage, localeStore.get()).map((code) => subtitleLanguageLabel(code, t));
        return t('subtitles.error.noResults', { languages: langs.join(', ') });
      }
      case 'quota': return f.resetAt ? t('subtitles.error.quotaReset', { time: formatTimeOfDay(f.resetAt) }) : t('subtitles.error.quota');
      case 'invalid-key': return t('subtitles.error.invalidKey');
      case 'network': case 'unavailable': return t('subtitles.error.network');
      case 'bad-file': return t('subtitles.error.badFile');
      default: return t('subtitles.error.server');
    }
  };

  // Numeric entry (remote keypads, keyboards): 1–99999, tunes after the configured pause or on Enter.
  const commitNumber = useCallback((entered: string) => {
    clearTimeout(digitTimer.current);
    setDigits('');
    const n = commitDigits(entered);
    if (n === undefined) return;
    const target = findByNumber(channels, n);
    if (target) goToChannel(target.key); else showNotice(t('player.numberMissing', { number: n }));
  }, [channels, goToChannel, showNotice, t]);
  const typeDigit = useCallback((d: string) => {
    setDigits((cur) => {
      const next = addDigit(cur, d);
      clearTimeout(digitTimer.current);
      digitTimer.current = setTimeout(() => commitNumber(next), prefs.numberTimeoutMs);
      return next;
    });
  }, [commitNumber, prefs.numberTimeoutMs]);
  const eraseDigit = useCallback(() => {
    setDigits((cur) => {
      const next = backspaceDigit(cur);
      clearTimeout(digitTimer.current);
      if (next) digitTimer.current = setTimeout(() => commitNumber(next), prefs.numberTimeoutMs);
      return next;
    });
  }, [commitNumber, prefs.numberTimeoutMs]);

  const togglePlay = useCallback(() => {
    if (!engine) return;
    if (snap.status === 'playing' || snap.status === 'buffering') engine.pause(); else void engine.play();
  }, [engine, snap.status]);

  const toggleFullscreen = useCallback(() => {
    const el = rootRef.current;
    if (document.fullscreenElement) void document.exitFullscreen();
    else if (el?.requestFullscreen) void el.requestFullscreen().then(() => (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> })?.lock?.('landscape').catch(() => {}));
    else (videoRef.current as HTMLVideoElement & { webkitEnterFullscreen?: () => void })?.webkitEnterFullscreen?.();
  }, []);

  const isChannel = !!playable?.channel;
  // Keyboard / remote shortcuts (desktop, TV remotes). Keys typed into text fields are never shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (settingsOpen || listOpen || guideOpen || qualityOpen || onlineOpen || !engine || isTypingTarget(e.target)) return;
      poke();
      if (isChannel && /^[0-9]$/.test(e.key)) { e.preventDefault(); typeDigit(e.key); return; }
      if (digits) {
        if (e.key === 'Enter') { e.preventDefault(); commitNumber(digits); return; }
        if (e.key === 'Backspace') { e.preventDefault(); eraseDigit(); return; }
        if (e.key === 'Escape') { e.preventDefault(); clearTimeout(digitTimer.current); setDigits(''); return; }
      }
      switch (e.key) {
        case 'Backspace': case 'Last': if (previousChannel) goToChannel(previousChannel); break;
        case 'Enter': if (isChannel && channels.length > 1) setListOpen(true); break;
        case 'g': case 'Info': case 'Guide': if (isChannel) { e.preventDefault(); setGuideOpen(true); } break;
        case ' ': case 'k': e.preventDefault(); togglePlay(); break;
        case 'ArrowLeft': if (!snap.isLive) engine.seek(snap.currentTime - 10); break;
        case 'ArrowRight': if (!snap.isLive) engine.seek(snap.currentTime + 10); break;
        case 'ArrowUp': case 'ChannelUp': if (isChannel) { e.preventDefault(); zap(-1); } break;
        case 'ArrowDown': case 'ChannelDown': if (isChannel) { e.preventDefault(); zap(1); } break;
        case 'f': toggleFullscreen(); break;
        case 'Escape': if (!document.fullscreenElement) back(); break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [engine, snap, settingsOpen, listOpen, guideOpen, qualityOpen, onlineOpen, isChannel, channels.length, togglePlay, zap, toggleFullscreen, back, poke,
    typeDigit, eraseDigit, commitNumber, previousChannel, goToChannel, digits]);

  const setAspectMode = (m: AspectMode) => { setAspect(m); try { localStorage.setItem('nexus.player.aspect', m); } catch { /* ignore */ } };

  if (loading) return <div className="player player--center"><Spinner size={40} label={t('player.loading')} /></div>;
  if (notInProfile && playable) {
    return (
      <div className="player player--center">
        <StateView kind="error" title={t('player.profileBlockedTitle')} message={t('player.profileBlockedMessage', { title: playable.title })}
          action={<Button variant="secondary" onClick={back}>{t('player.goBack')}</Button>} />
      </div>
    );
  }
  if (blocked && playable) {
    return (
      <div className="player player--center">
        <div className="player__gate" role="dialog" aria-modal="true" aria-label={t('player.protectedLabel')}>
          <h1 className="nx-title2">{t('player.protectedTitle', { title: playable.title })}</h1>
          <ParentalPinForm prompt={t('player.protectedPrompt', { title: playable.title })} submitLabel={t('player.unlock')}
            // The PIN unlocks the channel: every version of it (Quality) for the rest of the session.
            onVerified={() => {
              if (!playable.channel) { unlockAdult(true); return; }
              for (const v of variantsByKey.get(playable.channel.key)?.variants ?? [playable.channel]) grantChannelPass(v.key);
            }} />
          <Button variant="ghost" block onClick={back}>{t('player.goBack')}</Button>
        </div>
      </div>
    );
  }
  // In the Android shell the native player takes over; render nothing heavy meanwhile.
  if (native && playable && !nativeRefused) return <div className="player player--center"><Spinner size={40} label={t('player.opening')} /></div>;
  if (nativeRefused && playable) {
    const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(playable.url)?.[1]?.toLowerCase();
    return (
      <div className="player player--center">
        <StateView kind="error" title={t('player.cantPlay')}
          message={scheme ? t('player.schemeUnsupported', { title: playable.title, scheme }) : t('player.addressUnsupported', { title: playable.title })}
          action={<Button variant="secondary" onClick={back}>{t('player.goBack')}</Button>} />
      </div>
    );
  }
  if (notFound || !playable) {
    return (
      <div className="player player--center">
        <StateView kind="error" title={t('player.notAvailable')} message={t('player.notFound')} action={<Button variant="secondary" onClick={back}>{t('player.goBack')}</Button>} />
      </div>
    );
  }

  const nn = playable.channel && epg.data ? epg.data.nowNext(playable.channel.epgId, now) : undefined;
  // Credit only for the bundled demo catalogue: a user's own source is never labelled as demo,
  // even if it happens to point at the same public test stream.
  const credit = !playable.channel?.sourceId ? STREAM_BY_URL[playable.url]?.credit : undefined;
  const overlay = playerOverlay(snap, started);
  // Live streams never get a seek bar here: the web player has no DVR window.
  const seekable = !snap.isLive && !playable.live && Number.isFinite(snap.duration) && snap.duration > 0;
  const zapping = pendingZap !== undefined ? channels[pendingZap] : undefined;
  const cause = snap.cause ?? 'unknown';
  const guideList = playable.channel ? guideFor(epg.data, playable.channel.epgId, now) ?? [] : [];
  const live = snap.isLive || playable.live;
  // Module 8 overlays: the live banner (channel, now with progress, next) and the VOD transport bar.
  const info = live ? liveInfo(nn, now) : {};
  const times = vodTimes(snap.currentTime, snap.duration, snap.bufferedAhead);
  const leftLabel = (min: number) => (min >= 60 ? t('vod.timeLeft', { time: runtime(min * 60, t) }) : t('live.minutesLeft', { count: min }));

  return (
    <div ref={rootRef} className={`player${controlsVisible ? ' controls-visible' : ''}`}
      onPointerMove={poke} onClick={(e) => { if (e.target === e.currentTarget || (e.target as HTMLElement).classList.contains('player__tap')) { if (controlsVisible && snap.status === 'playing') setControlsVisible(false); else poke(); } }}>
      <div className={`player__video aspect-${aspect.replace(':', 'x')}`}>
        <video ref={videoRef} playsInline aria-label={t('player.videoLabel', { title: playable.title })}>
          {onlineTrack?.for === playable.id && (
            <track key={onlineTrack.url} data-online="" kind="subtitles" src={onlineTrack.url} srcLang={onlineTrack.language} label={onlineTrack.label} default />
          )}
        </video>
      </div>
      <div className="player__tap" aria-hidden="true" />

      {/* Keep navigation available even after playback controls auto-hide. */}
      <div className="player__persistent-back">
        <IconButton icon="back" label={t('player.backLabel')} variant="glass" onClick={back} />
      </div>

      {/* One overlay state (overlayState.ts): a centred loader before the first frame (no controls), a
          discreet chip once playback started (buffering / reconnecting / offline / paused). */}
      {overlay.loader && (
        <div className="player__status" role="status">
          <Spinner size={44} />
          <p className="player__status-title">{t('player.openingTitle', { title: zapping?.name ?? playable.title })}</p>
          {snap.offline && <p>{t('player.offline')}</p>}
          {!snap.offline && snap.status === 'recovering' && snap.retry && <p>{t('player.reconnecting', { attempt: snap.retry.attempt, max: snap.retry.max })}</p>}
          {!snap.offline && snap.status === 'recovering' && !snap.retry && <p>{t('player.recovering')}</p>}
        </div>
      )}
      {overlay.chip && (
        <div className={`player-chip player-chip--${overlay.kind}`} role="status">
          {overlay.kind !== 'paused' && <Spinner size={16} />}
          <span>{overlay.kind === 'paused' ? t('player.pausedChip')
            : overlay.kind === 'offline' ? t('player.offline')
              : overlay.kind === 'reconnecting' ? (snap.retry ? t('player.reconnecting', { attempt: snap.retry.attempt, max: snap.retry.max }) : t('player.recovering'))
                : t('player.buffering')}</span>
        </div>
      )}

      {digits && <div className="player__digits" role="status" aria-label={t('player.channelNumber', { number: digits })}>{digits}<span className="player__digits-caret">_</span></div>}

      {zapping && (
        <div className="player-zap" role="status" aria-live="polite">
          {zapping.number !== undefined && <span className="player-zap__number">{zapping.number}</span>}
          <span className="player-zap__name">{t('player.switchingTo', { name: zapping.name })}</span>
        </div>
      )}

      {notice && <div className="player-notice" role="alert">{notice}</div>}

      {upNext !== undefined && nextEpisode && (
        <div className="player-upnext" role="status">
          <p className="player-upnext__label">{t('player.upNext', { seconds: upNext })}</p>
          <p className="player-upnext__title">{nextEpisode.title}</p>
          <div className="row player-upnext__actions">
            <Button variant="primary" onClick={() => setUpNext(0)}>{t('player.playNow')}</Button>
            <Button variant="ghost" onClick={() => setUpNext(undefined)}>{t('common.cancel')}</Button>
          </div>
        </div>
      )}

      {snap.status === 'error' && snap.error && (
        <div className="player__error">
          {/* Carbon card: who is responsible, what to do, Retry (primary, focused for the remote) and Back. */}
          <div className="player-error">
            <StateView kind="error"
              title={playable.catchup && catchupErrorKey(cause) ? t('player.catchupErrorTitle') : t(ERROR_TITLE[FAILURE_SOURCE[cause]]!)}
              message={t((playable.catchup ? catchupErrorKey(cause) : undefined) ?? (`player.cause.${cause}` as MessageKey))}
              action={(
                <div className="player-error__actions">
                  <Button variant="primary" icon="refresh" autoFocus onClick={() => engine?.retry()}>{t('common.retry')}</Button>
                  {nextVersion && <Button variant="secondary" icon="quality" onClick={() => chooseVersion(nextVersion.key)}>{t('player.tryOtherQuality')}</Button>}
                  <Button variant="secondary" onClick={back}>{t('common.back')}</Button>
                </div>
              )} />
          </div>
        </div>
      )}

      <div className={`player__chrome${live ? ' player__chrome--live' : ''}`} aria-hidden={!controlsVisible}>
        <header className="player__top">
          {live ? <span className="player__top-spacer" /> : (
            <>
              {playable.channel && <ChannelLogo name={playable.channel.name} src={playable.channel.logo} size={40} />}
              <div className="player__titles">
                <p className="player__title">{playable.title}</p>
                <p className="player__subtitle">{playable.subtitle}</p>
              </div>
            </>
          )}
          <IconButton icon="settings" label={t('player.settings')} variant="glass" onClick={() => setSettingsOpen(true)} />
        </header>

        {overlay.controls && (
          <div className="player__center">
            {isChannel && channels.length > 1
              ? <IconButton icon="prev" label={t('player.previousChannel')} variant="glass" size="md" onClick={() => zap(-1)} />
              : !live && <IconButton icon="rewind" label={t('player.back10')} variant="glass" disabled={!seekable} onClick={() => engine?.seek(snap.currentTime - 10)} />}
            <IconButton icon={snap.status === 'playing' || snap.status === 'buffering' ? 'pause' : 'play'} label={snap.status === 'playing' ? t('player.pause') : t('player.play')}
              variant="glass" size="lg" className="player__play" onClick={togglePlay} disabled={snap.status === 'loading'} />
            {isChannel && channels.length > 1
              ? <IconButton icon="next" label={t('player.nextChannel')} variant="glass" size="md" onClick={() => zap(1)} />
              : !live && <IconButton icon="forward" label={t('player.forward10')} variant="glass" disabled={!seekable} onClick={() => engine?.seek(snap.currentTime + 10)} />}
          </div>
        )}

        <footer className="player__bottom">
          {live ? (
            // Live banner (same content as the native info bar): channel, what is on with its progress, what is next.
            <div className="player-info">
              {playable.channel && <ChannelLogo name={playable.channel.name} src={playable.channel.logo} size={56} />}
              <div className="player-info__text">
                <p className="player-info__head">
                  {playable.channel?.number !== undefined && <span className="player-info__number">{playable.channel.number}</span>}
                  <span className="player-info__name">{playable.title}</span>
                  <Badge tone="live">{t('player.live')}</Badge>
                </p>
                {info.now ? (
                  <>
                    <p className="player-info__now">
                      <span className="player-info__title">{info.now.title}</span>
                      <span className="player-info__time">{formatTimeOfDay(info.now.start)}–{formatTimeOfDay(info.now.stop)} · {leftLabel(info.now.minutesLeft)}</span>
                    </p>
                    <ProgressBar value={info.now.progress} tone="live" className="player-info__progress" label={t('player.programmeProgress')} />
                  </>
                ) : playable.subtitle && <p className="player-info__meta">{playable.subtitle}</p>}
                {info.next && (
                  <p className="player-info__next">
                    <span className="player-info__next-label">{t('player.guideNext')}</span>
                    <span className="player-info__next-time">{formatTimeOfDay(info.next.start)}</span>
                    <span className="player-info__next-title">{info.next.title}</span>
                  </p>
                )}
              </div>
            </div>
          ) : seekable ? (
            <div className="seek">
              <span className="seek__time">{formatClock(snap.currentTime)}</span>
              <input type="range" className="seek__bar" aria-label={t('player.seek')} min={0} max={snap.duration} step={1} value={Math.min(snap.currentTime, snap.duration)}
                style={{ '--pct': `${times.played}%`, '--buf': `${times.buffered}%` } as CSSProperties}
                onChange={(e) => engine?.seek(Number(e.target.value))} />
              <span className="seek__time seek__time--left">-{formatClock(times.remaining)}</span>
            </div>
          ) : <span />}
          <div className="player__meta-row">
            <span className="player__tech">
              {[snap.activeQuality?.label, snap.quality === -1 && snap.activeQuality ? t('player.auto') : undefined,
                snap.bufferedAhead > 0 ? t('player.bufferInfo', { seconds: Math.round(snap.bufferedAhead) }) : undefined].filter(Boolean).join(' · ')}
            </span>
            <span className="row player__actions">
              {live && <Button variant="secondary" onClick={() => engine?.goLive()}>{t('player.goLive')}</Button>}
              {isChannel && previousChannel && <Button variant="secondary" onClick={() => goToChannel(previousChannel)}>{t('player.lastChannel')}</Button>}
              {isChannel && <Button variant="secondary" onClick={() => setGuideOpen(true)}>{t('player.guide')}</Button>}
              {qualityChoices.length > 1 && qualityLabel && (
                <Button variant="secondary" icon="quality" className="player__quality" onClick={() => setQualityOpen(true)}
                  aria-label={`${t('player.channelQuality')}: ${qualityLabel}`}>{t('variants.qualityOf', { label: qualityLabel })}</Button>
              )}
              {isChannel && channels.length > 1 && <IconButton icon="grid" label={t('player.channelList')} variant="glass" onClick={() => setListOpen(true)} />}
              <IconButton icon="fullscreen" label={t('player.fullscreen')} variant="glass" onClick={toggleFullscreen} />
            </span>
          </div>
          {credit && <p className="player__credit">{t('player.demoStream', { credit })}</p>}
        </footer>
      </div>

      {/* TV / landscape: side panels like the native player (guide on the start edge, channels and settings on the end). */}
      <Sheet open={guideOpen} title={t('player.guide')} onClose={() => setGuideOpen(false)} closeLabel={t('common.close')} className="player-sheet player-sheet--start">
        <div className="player-guide">
          <div className="player-guide__channel">
            {channels.length > 1 && <IconButton icon="prev" label={t('player.previousChannel')} size="sm" onClick={() => zap(-1)} />}
            <p className="player-guide__name">
              {(zapping ?? playable.channel)?.number !== undefined && <span className="player-number">{(zapping ?? playable.channel)!.number}</span>}
              {zapping?.name ?? playable.title}
            </p>
            {channels.length > 1 && <IconButton icon="next" label={t('player.nextChannel')} size="sm" onClick={() => zap(1)} />}
          </div>
          {guideList.length === 0 ? (
            <p className="player-guide__empty">{t('player.guideEmpty')}</p>
          ) : (
            <ol className="player-guide__list" aria-label={t('player.guide')}>
              {guideList.map((p, i) => {
                const isNow = p.start <= now && now < p.stop;
                const label = isNow ? t('player.guideNow') : i === (guideList[0]!.start <= now ? 1 : 0) ? t('player.guideNext') : t('player.guideLater');
                return (
                  <li key={`${p.start}-${p.title}`} className={`player-guide__item${isNow ? ' is-now' : ''}`}>
                    <span className="player-guide__when">{label} · {formatTimeOfDay(p.start)}–{formatTimeOfDay(p.stop)}</span>
                    <span className="player-guide__title">{p.title}</span>
                    {isNow && <ProgressBar value={(now - p.start) / (p.stop - p.start)} label={t('player.programmeProgress')} />}
                  </li>
                );
              })}
            </ol>
          )}
        </div>
      </Sheet>

      <Sheet open={listOpen} title={t('player.channels')} onClose={() => setListOpen(false)} closeLabel={t('common.close')} className="player-sheet player-sheet--end player-sheet--list">
        <div className="player-channels">
          <VirtualList label={t('player.channelList')} items={channels} rowHeight={72} getKey={(c) => c.key}
            render={(c) => {
              const cn = epg.data?.nowNext(c.epgId, now);
              const on = cn?.now && cn.now.start <= now && now < cn.now.stop ? cn.now : undefined;
              return (
                <ChannelRow number={c.number} name={c.name} logo={c.logo} nowTitle={on?.title} active={c.key === playable.id}
                  timeRange={on ? `${formatTimeOfDay(on.start)}–${formatTimeOfDay(on.stop)}` : undefined} progress={on ? cn!.progress : undefined}
                  unavailable={health.isUnavailable(c.key)} onSelect={() => { setListOpen(false); goToChannel(c.key); }} />
              );
            }} />
        </div>
      </Sheet>

      <Sheet open={qualityOpen} title={t('player.channelQuality')} onClose={() => setQualityOpen(false)} closeLabel={t('common.close')} className="player-sheet player-sheet--end">
        <div className="settings">
          <p className="nx-caption nx-muted">{t('player.channelQualityHint')}</p>
          <OptionList label={t('player.channelQuality')} value={playable.id} onChange={(k: string) => { if (k !== playable.id) chooseVersion(k); else setQualityOpen(false); }}
            options={qualityChoices.map((c) => ({ value: c.channel.key, label: c.label, detail: c.channel.name }))} />
        </div>
      </Sheet>

      <Sheet open={onlineOpen} title={t('subtitles.onlineTitle')} onClose={() => setOnlineOpen(false)} closeLabel={t('common.close')} className="player-sheet player-sheet--end">
        <div className="settings">
          <p className="nx-caption nx-muted">{t('subtitles.via')}</p>
          {online.for === playable.id && online.busy && (
            <p className="row" role="status"><Spinner size={16} /> {t(online.busy === 'searching' ? 'subtitles.searching' : 'subtitles.downloading')}</p>
          )}
          {online.for === playable.id && online.failure && <p className="nx-caption" role="alert">{onlineFailure(online.failure)}</p>}
          {online.for === playable.id && online.failure && !online.results?.length && online.failure.error !== 'invalid-key' && (
            <Button variant="secondary" icon="refresh" onClick={() => void searchOnline()}>{t('subtitles.retry')}</Button>
          )}
          {online.for === playable.id && !!online.results?.length && (
            <OptionList label={t('subtitles.onlineTitle')} value={0} onChange={(fileId: number) => {
              const r = online.results?.find((x) => x.fileId === fileId);
              if (r && !online.busy) void pickOnline(r);
            }}
              options={online.results.map((r) => ({
                value: r.fileId,
                label: `${subtitleLanguageLabel(r.language, t)} · ${r.release || r.fileName || r.fileId}`,
                detail: [t('subtitles.downloads', { count: r.downloads }), r.hearingImpaired ? t('subtitles.hearingImpaired') : '',
                  r.machineTranslated ? t('subtitles.machineTranslated') : ''].filter(Boolean).join(' · '),
              }))} />
          )}
        </div>
      </Sheet>

      <Sheet open={settingsOpen} title={t('player.settings')} onClose={() => setSettingsOpen(false)} closeLabel={t('common.close')} className="player-sheet player-sheet--end">
        <div className="settings">
          {qualityChoices.length > 1 && (
            <section>
              <h3 className="nx-overline">{t('player.channelQuality')}</h3>
              <OptionList label={t('player.channelQuality')} value={playable.id} onChange={(k: string) => { if (k !== playable.id) chooseVersion(k); }}
                options={qualityChoices.map((c) => ({ value: c.channel.key, label: c.label, detail: c.channel.name }))} />
            </section>
          )}
          <section>
            <h3 className="nx-overline">{t('player.quality')}</h3>
            {snap.qualities.length ? (
              <OptionList label={t('player.quality')} value={snap.quality} onChange={(v) => engine?.setQuality(v)}
                options={[{ value: -1, label: t('player.auto'), detail: snap.activeQuality ? t('player.qualityCurrent', { label: snap.activeQuality.label }) : undefined },
                  ...snap.qualities.map((q) => ({ value: q.id, label: q.label, detail: q.bitrate ? `${(q.bitrate / 1e6).toFixed(1)} Mbps` : undefined }))]} />
            ) : <p className="nx-muted settings__empty">{t('player.singleQuality')}</p>}
          </section>
          <section>
            <h3 className="nx-overline">{t('player.audio')}</h3>
            {snap.audioTracks.length > 1 ? (
              <OptionList label={t('player.audioTrack')} value={snap.audioTrack} onChange={chooseAudio}
                options={snap.audioTracks.map((tr) => ({ value: tr.id, label: tr.label }))} />
            ) : <p className="nx-muted settings__empty">{t('player.oneAudio', { label: snap.audioTracks[0]?.label ?? t('player.defaultTrack') })}</p>}
          </section>
          <section>
            <h3 className="nx-overline">{t('player.subtitles')}</h3>
            {snap.subtitleTracks.length || onlineTrack ? (
              <OptionList label={t('player.subtitles')} value={onlineTrack ? ONLINE_TRACK : snap.subtitleTrack} onChange={(v) => { if (v !== ONLINE_TRACK) chooseSubtitle(v); }}
                options={[{ value: -1, label: t('common.off') }, ...snap.subtitleTracks.map((tr) => ({ value: tr.id, label: tr.label })),
                  ...(onlineTrack ? [{ value: ONLINE_TRACK, label: onlineTrack.label }] : [])]} />
            ) : <p className="nx-muted settings__empty">{t('player.noSubtitles')}</p>}
            {webOnline && <Button variant="secondary" icon="subtitles" onClick={openOnline}>{t('subtitles.searchOnline')}</Button>}
          </section>
          <section>
            <h3 className="nx-overline">{t('player.aspect')}</h3>
            <OptionList label={t('player.aspect')} value={aspect} onChange={setAspectMode} options={ASPECT_MODES.map((m) => ({ value: m, label: t(`player.aspect.${m}` as MessageKey) }))} />
          </section>
        </div>
      </Sheet>
    </div>
  );
}

const noopSubscribe = () => () => {};
const initialSnapshot = () => INITIAL_SNAPSHOT;
