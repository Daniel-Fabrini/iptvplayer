import { useCallback, useEffect, useState } from 'react';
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
  const reload = useCallback(() => {
    manager?.list().then((sources) => setState({ sources }), (error: Error) => setState((s) => ({ ...s, error })));
  }, [manager]);
  useEffect(() => {
    if (!manager) return;
    reload();
    return manager.subscribe(reload);
  }, [manager, reload]);
  return { ...state, reload };
}
