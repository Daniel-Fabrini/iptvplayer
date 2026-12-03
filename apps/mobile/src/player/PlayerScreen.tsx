import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ASPECT_MODES, INITIAL_SNAPSHOT, formatClock, formatTimeOfDay, type AspectMode, type Channel, type MediaItem } from '@nexus/core';
import { Badge, Button, IconButton, OptionList, Sheet, Spinner, StateView, ProgressBar } from '@nexus/ui';
import { useChannels, useEpg, useMedia } from '../data/DataContext';
import { library } from '../state/library';
import { health } from '../state/health';
import { VirtualList } from '../layout/VirtualList';
import { ChannelRow } from '@nexus/ui';
import { STREAM_BY_URL } from '../data/demo';
import { useNow } from '../layout/common';
import { WebPlayerEngine } from './WebPlayerEngine';
import { buildPlayRequest, nativeBridge } from '../native/bridge';
import { grantChannelPass, useParental } from '../state/parentalPin';
import { playbackList } from '../state/liveContext';
import { ParentalPinForm } from '../layout/ParentalPin';

interface Playable {
  id: string;
  title: string;
  subtitle: string;
  url: string;
  live: boolean;
  channel?: Channel;
}

/** Channel watched before the current one (per tab), for the "last channel" button. */
let lastChannelKey: string | undefined;
let currentChannelKey: string | undefined;

const ASPECT_LABEL: Record<AspectMode, string> = { fit: 'Fit (letterbox)', fill: 'Fill (crop)', stretch: 'Stretch', '16:9': '16:9', '4:3': '4:3' };

function usePlayable(kind?: string, id?: string): { playable?: Playable; loading: boolean; notFound: boolean; channels: Channel[] } {
  const channels = useChannels();
  const media = useMedia();
  return useMemo(() => {
    const decoded = id ? decodeURIComponent(id) : '';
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
      if (m?.url) p = { id: m.id, title: m.title, subtitle: `${m.year} · ${m.genres.join(' · ')}`, url: m.url, live: false };
    } else if (kind === 'episode') {
      for (const s of all) {
        const e = s.episodes?.find((x) => x.id === decoded);
        if (e) p = { id: e.id, title: s.title, subtitle: `S${e.season} · E${e.episode} — ${e.title}`, url: e.url, live: false };
      }
    }
    return { playable: p, loading: !media.data && media.status !== 'error', notFound: !!media.data && !p, channels: [] };
  }, [kind, id, channels.data, channels.status, media.data, media.status]);
}

export function PlayerScreen() {
  const { kind, id } = useParams();
  const navigate = useNavigate();
  const { playable, loading, notFound, channels: catalogue } = usePlayable(kind, id);
  const par = useParental();
  // Parental controls are enforced here, where every route into playback ends up.
  const blocked = !!playable?.channel && par.restricted(playable.channel);
  // Zapping, numeric entry, the channel list and the native player only ever see channels that may be played.
  // …and stay inside the list the viewer chose in Live TV (e.g. only Brazil), when the channel came from it.
  const scope = playbackList();
  const channels = useMemo(() => {
    let list = catalogue;
    if (scope && playable && scope.keys.includes(playable.id)) {
      const byKey = new Map(catalogue.map((c) => [c.key, c]));
      list = scope.keys.map((k) => byKey.get(k)).filter((c): c is Channel => !!c);
    }
    return list.filter((c) => c.key === playable?.id || !par.restricted(c));
  }, [catalogue, par, playable, scope]);
  const epg = useEpg();
  const now = useNow(15_000);

  const videoRef = useRef<HTMLVideoElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const [engine, setEngine] = useState<WebPlayerEngine | null>(null);
  const snap = useSyncExternalStore(engine?.subscribe ?? noopSubscribe, engine?.getSnapshot ?? initialSnapshot);

  const [controlsVisible, setControlsVisible] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const [digits, setDigits] = useState('');
  const digitTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [aspect, setAspect] = useState<AspectMode>(() => (localStorage.getItem('nexus.player.aspect') as AspectMode) || 'fit');
  const hideTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const back = useCallback(() => (window.history.length > 1 ? navigate(-1) : navigate(playable?.live ? '/live' : '/cinema')), [navigate, playable?.live]);

  // Android shell: playback is handed to the native Media3 player; the web player is not mounted.
  const native = nativeBridge();
  const [nativeRefused, setNativeRefused] = useState(false);
  useEffect(() => {
    if (!native || !playable || blocked) return;
    setNativeRefused(false);
    const list = playable.channel ? channels : [];
    const items = list.length ? list.map((c) => ({ key: c.key, title: c.name, url: c.url, number: c.number })) : [{ key: playable.id, title: playable.title, url: playable.url }];
    const saved = !playable.live ? library.get().progress[playable.id] : undefined;
    // The shell refuses streams it cannot open (only http/https); say so instead of silently going back.
    const accepted = native.play(JSON.stringify(buildPlayRequest(items, playable.id, { live: playable.live, startAt: saved?.position, hints: playable.channel?.hints, listName: playable.channel ? scope?.label : undefined })));
    if (!accepted) { setNativeRefused(true); return; }
    if (playable.live) library.markChannelWatched(playable.id);
    back();
  }, [native, playable?.id, blocked]); // eslint-disable-line react-hooks/exhaustive-deps

  // Engine lifecycle: one engine per mounted <video> (the element mounts once the item resolves).
  const hasVideo = !!playable && !native && !blocked;
  useEffect(() => {
    if (!hasVideo || !videoRef.current) return;
    const e = new WebPlayerEngine(videoRef.current);
    setEngine(e);
    return () => { e.destroy(); setEngine(null); };
  }, [hasVideo]);

  // Load the stream whenever the playable changes (incl. channel zapping).
  useEffect(() => {
    if (!engine || !playable) return;
    const saved = !playable.live ? library.get().progress[playable.id] : undefined;
    engine.load(playable.url, { live: playable.live, startAt: saved?.position });
    if (playable.live) {
      library.markChannelWatched(playable.id);
      if (currentChannelKey !== playable.id) { lastChannelKey = currentChannelKey; currentChannelKey = playable.id; }
    }
  }, [engine, playable?.id, playable?.url]); // eslint-disable-line react-hooks/exhaustive-deps

  // Channel health: remember streams that fail so Live TV can warn before zapping.
  useEffect(() => {
    if (!playable?.live) return;
    if (snap.status === 'playing') health.reportOk(playable.id);
    else if (snap.status === 'error' && snap.error) health.reportFailure(playable.id, snap.error.kind);
  }, [snap.status, snap.error, playable?.id, playable?.live]);

  // Persist VOD progress periodically and on exit.
  useEffect(() => {
    if (!engine || !playable || playable.live) return;
    const save = () => { const s = engine.getSnapshot(); library.saveProgress(playable.id, s.currentTime, s.duration); };
    const t = setInterval(save, 5000);
    return () => { clearInterval(t); save(); };
  }, [engine, playable]);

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

  const zap = useCallback((delta: number) => {
    if (!playable?.channel || channels.length < 2) return;
    const i = channels.findIndex((c) => c.key === playable.channel!.key);
    const next = channels[(i + delta + channels.length) % channels.length]!;
    navigate(`/player/live/${encodeURIComponent(next.key)}`, { replace: true });
  }, [channels, playable, navigate]);

  const goToChannel = useCallback((key: string) => navigate(`/player/live/${encodeURIComponent(key)}`, { replace: true }), [navigate]);
  const previousChannel = channels.some((c) => c.key === lastChannelKey && c.key !== playable?.id) ? lastChannelKey : undefined;

  // Numeric entry (remote keypads, keyboards): type a channel number, it tunes after a short pause.
  const pressDigit = useCallback((d: string) => {
    setDigits((cur) => {
      const next = (cur + d).slice(-4);
      clearTimeout(digitTimer.current);
      digitTimer.current = setTimeout(() => {
        setDigits('');
        const target = channels.find((c) => c.number === Number(next));
        if (target) goToChannel(target.key);
      }, 1500);
      return next;
    });
  }, [channels, goToChannel]);
  useEffect(() => () => clearTimeout(digitTimer.current), []);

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

  // Keyboard / remote shortcuts (desktop demo, TV remotes map similarly).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (settingsOpen || listOpen || !engine) return;
      poke();
      if (snap.isLive && /^[0-9]$/.test(e.key)) { pressDigit(e.key); return; }
      switch (e.key) {
        case 'Backspace': case 'Last': if (previousChannel) goToChannel(previousChannel); break;
        case 'Enter': if (snap.isLive && !digits) setListOpen(true); break;
        case ' ': case 'k': e.preventDefault(); togglePlay(); break;
        case 'ArrowLeft': if (!snap.isLive) engine.seek(snap.currentTime - 10); break;
        case 'ArrowRight': if (!snap.isLive) engine.seek(snap.currentTime + 10); break;
        case 'ArrowUp': case 'ChannelUp': if (snap.isLive) { e.preventDefault(); zap(-1); } break;
        case 'ArrowDown': case 'ChannelDown': if (snap.isLive) { e.preventDefault(); zap(1); } break;
        case 'f': toggleFullscreen(); break;
        case 'Escape': if (!document.fullscreenElement) back(); break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [engine, snap, settingsOpen, listOpen, togglePlay, zap, toggleFullscreen, back, poke, pressDigit, previousChannel, goToChannel, digits]);

  const setAspectMode = (m: AspectMode) => { setAspect(m); try { localStorage.setItem('nexus.player.aspect', m); } catch { /* ignore */ } };

  if (loading) return <div className="player player--center"><Spinner size={40} label="Loading" /></div>;
  if (blocked && playable) {
    return (
      <div className="player player--center">
        <div className="player__gate" role="dialog" aria-modal="true" aria-label="Protected channel">
          <h1 className="nx-title2">{playable.title} is protected</h1>
          <ParentalPinForm prompt={`Enter your parental PIN to watch ${playable.title}.`} submitLabel="Unlock & watch"
            onVerified={() => grantChannelPass(playable.id)} />
          <Button variant="ghost" block onClick={back}>Go back</Button>
        </div>
      </div>
    );
  }
  // In the Android shell the native player takes over; render nothing heavy meanwhile.
  if (native && playable && !nativeRefused) return <div className="player player--center"><Spinner size={40} label="Opening player" /></div>;
  if (nativeRefused && playable) {
    const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(playable.url)?.[1]?.toLowerCase();
    return (
      <div className="player player--center">
        <StateView kind="error" title="Can't play this stream"
          message={`${playable.title}: ${scheme ? `${scheme}:// streams are` : 'this stream address is'} not supported by the NEXUS Android player, which opens http:// and https:// stream addresses only.`}
          action={<Button variant="secondary" onClick={back}>Go back</Button>} />
      </div>
    );
  }
  if (notFound || !playable) {
    return (
      <div className="player player--center">
        <StateView kind="error" title="Not available" message="This item could not be found in your library." action={<Button variant="secondary" onClick={back}>Go back</Button>} />
      </div>
    );
  }

  const nn = playable.channel && epg.data ? epg.data.nowNext(playable.channel.epgId, now) : undefined;
  // Credit only for the bundled demo catalogue: a user's own source is never labelled as demo,
  // even if it happens to point at the same public test stream.
  const credit = !playable.channel?.sourceId ? STREAM_BY_URL[playable.url]?.credit : undefined;
  const busy = snap.status === 'loading' || snap.status === 'buffering' || snap.status === 'recovering';
  const seekable = !snap.isLive && Number.isFinite(snap.duration) && snap.duration > 0;

  return (
    <div ref={rootRef} className={`player${controlsVisible ? ' controls-visible' : ''}`}
      onPointerMove={poke} onClick={(e) => { if (e.target === e.currentTarget || (e.target as HTMLElement).classList.contains('player__tap')) { if (controlsVisible && snap.status === 'playing') setControlsVisible(false); else poke(); } }}>
      <div className={`player__video aspect-${aspect.replace(':', 'x')}`}>
        <video ref={videoRef} playsInline aria-label={`${playable.title} video`} />
      </div>
      <div className="player__tap" aria-hidden="true" />

      {/* Keep navigation available even after playback controls auto-hide. */}
      <div className="player__persistent-back">
        <IconButton icon="back" label="Back to previous screen" variant="glass" onClick={back} />
      </div>

      {busy && (
        <div className="player__status" role="status">
          <Spinner size={44} />
          {snap.offline && <p>No network connection · playback resumes when you’re back online</p>}
          {!snap.offline && snap.status === 'recovering' && snap.retry && (
            <p>Connection lost · reconnecting (attempt {snap.retry.attempt}/{snap.retry.max})</p>
          )}
          {!snap.offline && snap.status === 'recovering' && !snap.retry && <p>Recovering playback…</p>}
        </div>
      )}

      {digits && <div className="player__digits" role="status" aria-label={`Channel ${digits}`}>{digits}<span className="player__digits-caret">_</span></div>}

      {snap.status === 'error' && snap.error && (
        <div className="player__error">
          <StateView kind="error" title="Playback stopped" message={snap.error.message} onRetry={() => engine?.retry()}
            action={<Button variant="ghost" onClick={back}>Back</Button>} />
        </div>
      )}

      <div className="player__chrome" aria-hidden={!controlsVisible}>
        <header className="player__top">
          <div className="player__titles">
            <p className="player__title">{playable.title}</p>
            <p className="player__subtitle">{nn?.now ? `${nn.now.title} · ${formatTimeOfDay(nn.now.start)}–${formatTimeOfDay(nn.now.stop)}` : playable.subtitle}</p>
          </div>
          {snap.isLive && <Badge tone="live">Live</Badge>}
          <IconButton icon="settings" label="Playback settings" variant="glass" onClick={() => setSettingsOpen(true)} />
        </header>

        {snap.status !== 'error' && (
          <div className="player__center">
            {snap.isLive && channels.length > 1
              ? <IconButton icon="prev" label="Previous channel" variant="glass" size="md" onClick={() => zap(-1)} />
              : <IconButton icon="rewind" label="Back 10 seconds" variant="glass" disabled={!seekable} onClick={() => engine?.seek(snap.currentTime - 10)} />}
            <IconButton icon={snap.status === 'playing' || snap.status === 'buffering' ? 'pause' : 'play'} label={snap.status === 'playing' ? 'Pause' : 'Play'}
              variant="glass" size="lg" className="player__play" onClick={togglePlay} disabled={snap.status === 'loading'} />
            {snap.isLive && channels.length > 1
              ? <IconButton icon="next" label="Next channel" variant="glass" size="md" onClick={() => zap(1)} />
              : <IconButton icon="forward" label="Forward 10 seconds" variant="glass" disabled={!seekable} onClick={() => engine?.seek(snap.currentTime + 10)} />}
          </div>
        )}

        <footer className="player__bottom">
          {seekable ? (
            <div className="seek">
              <span className="seek__time">{formatClock(snap.currentTime)}</span>
              <input type="range" className="seek__bar" aria-label="Seek" min={0} max={snap.duration} step={1} value={Math.min(snap.currentTime, snap.duration)}
                style={{ '--pct': `${(snap.currentTime / snap.duration) * 100}%`, '--buf': `${((snap.currentTime + snap.bufferedAhead) / snap.duration) * 100}%` } as CSSProperties}
                onChange={(e) => engine?.seek(Number(e.target.value))} />
              <span className="seek__time">-{formatClock(snap.duration - snap.currentTime)}</span>
            </div>
          ) : snap.isLive ? (
            <div className="live-bar">
              {nn?.now && <ProgressBar value={nn.progress} label="Programme progress" />}
              <div className="live-bar__row">
                <span>{nn?.next ? `Next · ${formatTimeOfDay(nn.next.start)} ${nn.next.title}` : 'Live'}</span>
                <Button variant="ghost" onClick={() => engine?.goLive()}>Go live</Button>
              </div>
            </div>
          ) : <span />}
          <div className="player__meta-row">
            <span className="player__tech">
              {[snap.activeQuality?.label, snap.quality === -1 && snap.activeQuality ? 'Auto' : undefined,
                snap.bufferedAhead > 0 ? `buffer ${Math.round(snap.bufferedAhead)}s` : undefined].filter(Boolean).join(' · ')}
            </span>
            <span className="row player__actions">
              {snap.isLive && previousChannel && <Button variant="ghost" onClick={() => goToChannel(previousChannel)}>Last channel</Button>}
              {snap.isLive && channels.length > 1 && <IconButton icon="grid" label="Channel list" size="sm" onClick={() => setListOpen(true)} />}
              <IconButton icon="fullscreen" label="Fullscreen" size="sm" onClick={toggleFullscreen} />
            </span>
          </div>
          {credit && <p className="player__credit">Demo stream: {credit}</p>}
        </footer>
      </div>

      <Sheet open={listOpen} title="Channels" onClose={() => setListOpen(false)}>
        <div className="player-channels">
          <VirtualList label="Channel list" items={channels} rowHeight={64} getKey={(c) => c.key}
            render={(c) => {
              const cn = epg.data?.nowNext(c.epgId, now);
              return (
                <ChannelRow number={c.number} name={c.name} logo={c.logo} nowTitle={cn?.now?.title} active={c.key === playable.id}
                  unavailable={health.isUnavailable(c.key)} onSelect={() => { setListOpen(false); goToChannel(c.key); }} />
              );
            }} />
        </div>
      </Sheet>

      <Sheet open={settingsOpen} title="Playback settings" onClose={() => setSettingsOpen(false)}>
        <div className="settings">
          <section>
            <h3 className="nx-overline">Quality</h3>
            {snap.qualities.length ? (
              <OptionList label="Quality" value={snap.quality} onChange={(v) => engine?.setQuality(v)}
                options={[{ value: -1, label: 'Auto', detail: snap.activeQuality ? `currently ${snap.activeQuality.label}` : undefined },
                  ...snap.qualities.map((q) => ({ value: q.id, label: q.label, detail: q.bitrate ? `${(q.bitrate / 1e6).toFixed(1)} Mbps` : undefined }))]} />
            ) : <p className="nx-muted settings__empty">Single quality stream.</p>}
          </section>
          <section>
            <h3 className="nx-overline">Audio</h3>
            {snap.audioTracks.length > 1 ? (
              <OptionList label="Audio track" value={snap.audioTrack} onChange={(v) => engine?.setAudioTrack(v)}
                options={snap.audioTracks.map((t) => ({ value: t.id, label: t.label }))} />
            ) : <p className="nx-muted settings__empty">{snap.audioTracks[0]?.label ?? 'Default'} — only one audio track.</p>}
          </section>
          <section>
            <h3 className="nx-overline">Subtitles</h3>
            {snap.subtitleTracks.length ? (
              <OptionList label="Subtitles" value={snap.subtitleTrack} onChange={(v) => engine?.setSubtitleTrack(v)}
                options={[{ value: -1, label: 'Off' }, ...snap.subtitleTracks.map((t) => ({ value: t.id, label: t.label }))]} />
            ) : <p className="nx-muted settings__empty">No subtitles in this stream.</p>}
          </section>
          <section>
            <h3 className="nx-overline">Aspect ratio</h3>
            <OptionList label="Aspect ratio" value={aspect} onChange={setAspectMode} options={ASPECT_MODES.map((m) => ({ value: m, label: ASPECT_LABEL[m] }))} />
          </section>
        </div>
      </Sheet>
    </div>
  );
}

const noopSubscribe = () => () => {};
const initialSnapshot = () => INITIAL_SNAPSHOT;
