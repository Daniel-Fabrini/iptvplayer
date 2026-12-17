import { useEffect, useState } from 'react';

/**
 * The channel list the viewer was looking at when they started playback (e.g. "Brazil · News"), so the
 * player's zapping and channel list stay inside it instead of jumping to the whole catalogue.
 * Memory only: a fresh app start or a deep link plays within the full catalogue.
 */
export interface PlaybackList { keys: readonly string[]; label?: string }
let current: PlaybackList | null = null;
export function setPlaybackList(list: PlaybackList | null): void { current = list; }
export function playbackList(): PlaybackList | null { return current; }

/** useState that survives leaving the screen (sessionStorage) or the app (localStorage). */
export function usePersistentState<T>(key: string, initial: T, storage: 'local' | 'session' = 'local'): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = (storage === 'local' ? localStorage : sessionStorage).getItem(key);
      return raw == null ? initial : (JSON.parse(raw) as T);
    } catch { return initial; }
  });
  useEffect(() => {
    try { (storage === 'local' ? localStorage : sessionStorage).setItem(key, JSON.stringify(value)); } catch { /* not persisted */ }
  }, [key, value, storage]);
  return [value, setValue];
}
