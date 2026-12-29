import { useCallback, useEffect, useRef, useState } from 'react';
import type { SourceRecord } from '@nexus/core';
import { useSourceManager } from '../data/DataContext';

export interface SourcesState {
  sources?: SourceRecord[];
  error?: Error;
  reload: () => void;
}

/** Live list of sources (re-reads whenever the manager reports a change). */
export function useSources(): SourcesState {
  const manager = useSourceManager();
  const [state, setState] = useState<{ sources?: SourceRecord[]; error?: Error }>({});
  // A read still pending when the hook unmounts must not set state (it may settle after the page is gone).
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const reload = useCallback(() => {
    manager?.list().then(
      (sources) => { if (mounted.current) setState({ sources }); },
      (error: Error) => { if (mounted.current) setState((s) => ({ ...s, error })); },
    );
  }, [manager]);
  useEffect(() => {
    if (!manager) return;
    reload();
    return manager.subscribe(reload);
  }, [manager, reload]);
  return { ...state, reload };
}
