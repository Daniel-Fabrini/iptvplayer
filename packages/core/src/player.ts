import type { PlaybackErrorKind } from './recovery';

/**
 * Cross-platform PlayerEngine contract.
 * Implemented by: Web (hls.js / native <video>) — apps/mobile/src/player/WebPlayerEngine.ts
 * Planned: Android (Media3 ExoPlayer), Apple (AVPlayer). Native implementations mirror these names.
 */
export interface Track {
  id: number;
  label: string;
  language?: string;
}

export interface QualityLevel {
  id: number;
  height?: number;
  bitrate?: number;
  label: string;
}

/** auto = fit, but fill when the video and the screen have the same shape (native player; web: fit); fit = letterbox, fill = crop to fill, stretch = distort, 16:9 / 4:3 = forced frame. */
export type AspectMode = 'auto' | 'fit' | 'fill' | 'stretch' | '16:9' | '4:3';
export const ASPECT_MODES: readonly AspectMode[] = ['auto', 'fit', 'fill', 'stretch', '16:9', '4:3'];

export type PlayerStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'buffering' | 'recovering' | 'ended' | 'error';

export interface PlayerSnapshot {
  status: PlayerStatus;
  currentTime: number;
  duration: number; // Infinity for live
  bufferedAhead: number; // seconds buffered past currentTime
  isLive: boolean;
  audioTracks: Track[];
  audioTrack: number;
  subtitleTracks: Track[];
  subtitleTrack: number; // -1 = off
  qualities: QualityLevel[];
  quality: number; // -1 = auto
  activeQuality?: QualityLevel;
  error?: { kind: PlaybackErrorKind; message: string };
  retry?: { attempt: number; max: number; inMs: number };
  /** The device has no network connection (playback continues from buffer, resumes when back). */
  offline?: boolean;
}

export interface PlayerEngine {
  load(url: string, opts?: { startAt?: number; live?: boolean }): void;
  play(): Promise<void>;
  pause(): void;
  seek(seconds: number): void;
  setAudioTrack(id: number): void;
  setSubtitleTrack(id: number): void;
  setQuality(id: number): void;
  retry(): void;
  getSnapshot(): PlayerSnapshot;
  subscribe(listener: () => void): () => void;
  destroy(): void;
}

export const INITIAL_SNAPSHOT: PlayerSnapshot = {
  status: 'idle', currentTime: 0, duration: 0, bufferedAhead: 0, isLive: false,
  audioTracks: [], audioTrack: -1, subtitleTracks: [], subtitleTrack: -1, qualities: [], quality: -1,
};
