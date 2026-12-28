import { useEffect, useRef } from 'react';

/**
 * The app header's search button opens the search of the screen being shown (Home: everything; Live:
 * channels; Movies / Series: titles), so results and filters stay where the viewer is. A screen with its
 * own search registers its "open" action here; the last one mounted wins. Without one (or while the screen
 * cannot show its search, e.g. Home's welcome panel) the header opens its own search over the whole library.
 */
const handlers: (() => boolean)[] = [];

export function useShellSearch(open: () => void, enabled = true): void {
  const latest = useRef({ open, enabled });
  latest.current = { open, enabled };
  useEffect(() => {
    const h = () => { if (!latest.current.enabled) return false; latest.current.open(); return true; };
    handlers.push(h);
    return () => { const i = handlers.lastIndexOf(h); if (i >= 0) handlers.splice(i, 1); };
  }, []);
}

/** Opens the current screen's search; false when no screen can show one. */
export function openShellSearch(): boolean {
  const h = handlers.at(-1);
  return !!h && h();
}
