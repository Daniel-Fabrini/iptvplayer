import { useEffect, useLayoutEffect, useState, type RefObject } from 'react';
import type { Channel } from '@nexus/core';
import { useSourceManager } from '../data/DataContext';
import { DEMO_CHANNELS } from '../data/demo';
import { DEMO_SOURCE_ID } from './SourceManager';

/**
 * The raw (not customised) channel list of one source, as imported: hidden channels included.
 * For management screens; every other screen reads the customised list from the repository.
 */
export function useSourceChannels(id: string): { channels?: Channel[]; error?: Error } {
  const manager = useSourceManager();
  const [state, setState] = useState<{ channels?: Channel[]; error?: Error }>({});
  useEffect(() => {
    if (id === DEMO_SOURCE_ID) { setState({ channels: DEMO_CHANNELS }); return; }
    if (!manager) return;
    let alive = true;
    const load = () => manager.channels(id).then((channels) => { if (alive) setState({ channels }); }, (error: Error) => { if (alive) setState({ error }); });
    void load();
    const off = manager.subscribe(() => void load());
    return () => { alive = false; off(); };
  }, [manager, id]);
  return state;
}

/** Debounced copy of a value (search fields over large lists). */
export function useDebounced<T>(value: T, ms = 200): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const h = setTimeout(() => setV(value), ms);
    return () => clearTimeout(h);
  }, [value, ms]);
  return v;
}

const scrollMemory = new Map<string, number>();

function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const o = getComputedStyle(p).overflowY;
    if (o === 'auto' || o === 'scroll') return p;
  }
  return null;
}

/**
 * Keeps the scroll position of a long list per `memoryKey` for this session: coming back to a
 * management screen (e.g. after opening a source page) returns to where the user was.
 * `ready`: restore only once the list has rendered its full height.
 */
export function useScrollMemory(ref: RefObject<HTMLElement | null>, memoryKey: string, ready: boolean) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !ready) return;
    const scroller = scrollParent(el);
    if (!scroller) return;
    const saved = scrollMemory.get(memoryKey);
    if (saved !== undefined) scroller.scrollTop = saved;
    const onScroll = () => { scrollMemory.set(memoryKey, scroller.scrollTop); };
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => scroller.removeEventListener('scroll', onScroll);
  }, [ref, memoryKey, ready]);
}

/** Session memory of a screen's view state (tab, filter), kept while the app is open. */
const viewMemory = new Map<string, unknown>();
export function useRemembered<T>(key: string, initial: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => (viewMemory.has(key) ? (viewMemory.get(key) as T) : initial));
  return [v, (next: T) => { viewMemory.set(key, next); setV(next); }];
}

/**
 * Raw channels (hidden ones included) of every enabled source, for the cleanup tool. Without a
 * SourceManager (demo-only builds) the built-in demo channels are returned.
 */
export function useAllRawChannels(): { channels?: Channel[]; error?: Error } {
  const manager = useSourceManager();
  const [state, setState] = useState<{ channels?: Channel[]; error?: Error }>({});
  useEffect(() => {
    if (!manager) { setState({ channels: DEMO_CHANNELS }); return; }
    let alive = true;
    const load = async () => {
      try {
        const recs = (await manager.list()).filter((s) => s.enabled);
        const lists = await Promise.allSettled(recs.map((r) => (r.type === 'demo' ? Promise.resolve(DEMO_CHANNELS) : manager.channels(r.id))));
        const channels = lists.flatMap((l) => (l.status === 'fulfilled' ? l.value : []));
        if (alive) setState({ channels });
      } catch (error) {
        if (alive) setState({ error: error as Error });
      }
    };
    void load();
    const off = manager.subscribe(() => void load());
    return () => { alive = false; off(); };
  }, [manager]);
  return state;
}
