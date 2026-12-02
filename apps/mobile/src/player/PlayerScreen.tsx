import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ASPECT_MODES, INITIAL_SNAPSHOT, formatClock, formatTimeOfDay, nowNext, type AspectMode, type Channel, type MediaItem } from '@nexus/core';
import { Badge, Button, IconButton, OptionList, Sheet, Spinner, StateView, ProgressBar } from '@nexus/ui';
import { useChannels, useEpg, useMedia } from '../data/DataContext';
import { library } from '../state/library';
import { STREAM_BY_URL } from '../data/demo';
import { useNow } from '../layout/common';
import { WebPlayerEngine } from './WebPlayerEngine';

interface Playable {
  id: string;
  title: string;
  subtitle: string;
  url: string;
  live: boolean;
  channel?: Channel;
}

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
  const { playable, loading, notFound, channels } = usePlayable(kind, id);
  const epg = useEpg();
  const now = useNow(15_000);

  const videoRef = useRef<HTMLVideoElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const [engine, setEngine] = useState<WebPlayerEngine | null>(null);
  const snap = useSyncExternalStore(engine?.subscribe ?? noopSubscribe, engine?.getSnapshot ?? initialSnapshot);

  const [controlsVisible, setControlsVisible] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [aspect, setAspect] = useState<AspectMode>(() => (localStorage.getItem('nexus.player.aspect') as AspectMode) || 'fit');
  const hideTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const back = useCallback(() => (window.history.length > 1 ? navigate(-1) : navigate(playable?.live ? '/live' : '/cinema')), [navigate, playable?.live]);

  // Engine lifecycle: one engine per mounted <video> (the element mounts once the item resolves).
  const hasVideo = !!playable;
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
    if (playable.live) library.markChannelWatched(playable.id);
  }, [engine, playable?.id, playable?.url]); // eslint-disable-line react-hooks/exhaustive-deps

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
      if (settingsOpen || !engine) return;
      poke();
      switch (e.key) {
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
  }, [engine, snap, settingsOpen, togglePlay, zap, toggleFullscreen, back, poke]);

  const setAspectMode = (m: AspectMode) => { setAspect(m); try { localStorage.setItem('nexus.player.aspect', m); } catch { /* ignore */ } };

  if (loading) return <div className="player player--center"><Spinner size={40} label="Loading" /></div>;
  if (notFound || !playable) {
    return (
      <div className="player player--center">
        <StateView kind="error" title="Not available" message="This item could not be found in your library." action={<Button variant="secondary" onClick={back}>Go back</Button>} />
      </div>
    );
  }

  const nn = playable.channel && epg.data ? nowNext(epg.data, playable.channel.epgId, now) : undefined;
  const credit = STREAM_BY_URL[playable.url]?.credit;
  const busy = snap.status === 'loading' || snap.status === 'buffering' || snap.status === 'recovering';
  const seekable = !snap.isLive && Number.isFinite(snap.duration) && snap.duration > 0;

  return (
    <div ref={rootRef} className={`player${controlsVisible ? ' controls-visible' : ''}`}
      onPointerMove={poke} onClick={(e) => { if (e.target === e.currentTarget || (e.target as HTMLElement).classList.contains('player__tap')) { if (controlsVisible && snap.status === 'playing') setControlsVisible(false); else poke(); } }}>
      <div className={`player__video aspect-${aspect.replace(':', 'x')}`}>
        <video ref={videoRef} playsInline aria-label={`${playable.title} video`} />
      </div>
      <div className="player__tap" aria-hidden="true" />

      {busy && (
        <div className="player__status" role="status">
          <Spinner size={44} />
          {snap.status === 'recovering' && snap.retry && (
            <p>Connection lost · reconnecting (attempt {snap.retry.attempt}/{snap.retry.max})</p>
          )}
          {snap.status === 'recovering' && !snap.retry && <p>Recovering playback…</p>}
        </div>
      )}

      {snap.status === 'error' && snap.error && (
        <div className="player__error">
          <StateView kind="error" title="Playback stopped" message={snap.error.message} onRetry={() => engine?.retry()}
            action={<Button variant="ghost" onClick={back}>Back</Button>} />
        </div>
      )}

      <div className="player__chrome" aria-hidden={!controlsVisible}>
        <header className="player__top">
          <IconButton icon="back" label="Back" variant="glass" onClick={back} />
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
              {snap.activeQuality?.label ?? ''}{snap.quality === -1 && snap.activeQuality ? ' · Auto' : ''}
              {snap.bufferedAhead > 0 ? ` · buffer ${Math.round(snap.bufferedAhead)}s` : ''}
            </span>
            <IconButton icon="fullscreen" label="Fullscreen" size="sm" onClick={toggleFullscreen} />
          </div>
          {credit && <p className="player__credit">Demo stream: {credit}</p>}
        </footer>
      </div>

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
