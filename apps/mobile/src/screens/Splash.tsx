import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Monogram, StateView, Wordmark, Spinner } from '@nexus/ui';
import { tokens } from '@nexus/design-tokens';
import { usePreload } from '../data/DataContext';

/** Splash: brand reveal while the catalogue preloads; error state with retry if loading fails. */
export function Splash({ minDurationMs = tokens.motion.duration.splash }: { minDurationMs?: number }) {
  const navigate = useNavigate();
  const preload = usePreload();
  const [state, setState] = useState<'loading' | 'error'>('loading');
  const started = useRef(false);

  const run = useCallback(async () => {
    setState('loading');
    const [ok] = await Promise.all([preload(), new Promise((r) => setTimeout(r, minDurationMs))]);
    if (ok) navigate('/home', { replace: true });
    else setState('error');
  }, [preload, navigate, minDurationMs]);

  useEffect(() => {
    if (started.current) return; // StrictMode double-invoke guard
    started.current = true;
    void run();
  }, [run]);

  return (
    <div className="splash" aria-busy={state === 'loading'}>
      <div className="splash__glow" aria-hidden="true" />
      <div className="splash__brand">
        <Monogram size={112} animated />
        <Wordmark size={22} />
      </div>
      <div className="splash__footer">
        {state === 'loading' ? (
          <Spinner size={22} label="Loading library" />
        ) : (
          <StateView kind="error" compact title="Couldn't load your library" message="Check your connection and try again." onRetry={run} />
        )}
      </div>
    </div>
  );
}
