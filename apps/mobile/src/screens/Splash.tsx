import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Monogram, Wordmark, Spinner } from '@nexus/ui';
import { tokens } from '@nexus/design-tokens';
import { usePreload, useSourceManager } from '../data/DataContext';
import { LoadErrorPanel, failureCause, ownSources, type FailureCause } from '../layout/LibraryStates';
import { useT } from '../i18n';

/**
 * Splash: brand reveal while the catalogue preloads, then one of three outcomes (never confused):
 *  - no source of the viewer's own → the welcome screen (an empty library is not an error);
 *  - loaded → Home;
 *  - a source exists but loading failed → what failed, the likely cause and that nothing was deleted,
 *    with Try again / Manage sources / Continue without loading.
 */
export function Splash({ minDurationMs = tokens.motion.duration.splash }: { minDurationMs?: number }) {
  const t = useT();
  const navigate = useNavigate();
  const preload = usePreload();
  const manager = useSourceManager();
  const [state, setState] = useState<{ step: 'loading' } | { step: 'error'; cause: FailureCause }>({ step: 'loading' });
  const started = useRef(false);

  const run = useCallback(async () => {
    setState({ step: 'loading' });
    const [result] = await Promise.all([preload(), new Promise((r) => setTimeout(r, minDurationMs))]);
    let sources;
    try { sources = manager ? await manager.list() : undefined; } catch (e) {
      // The list of sources itself cannot be read: a storage problem, not an empty library.
      return setState({ step: 'error', cause: failureCause(e) });
    }
    if (manager && ownSources(sources).length === 0) return navigate('/welcome', { replace: true });
    if (result.ok) navigate('/home', { replace: true });
    else setState({ step: 'error', cause: failureCause(result.error, sources) });
  }, [preload, navigate, minDurationMs, manager]);

  useEffect(() => {
    if (started.current) return; // StrictMode double-invoke guard
    started.current = true;
    void run();
  }, [run]);

  return (
    <div className="splash" aria-busy={state.step === 'loading'}>
      <div className="splash__glow" aria-hidden="true" />
      <div className="splash__brand">
        <Monogram size={112} animated />
        <Wordmark size={22} />
        {/* Author credit, as requested by the author: a signature, so it is not translated. */}
        <p className="splash__credit" lang="en">By Daniel Aleixo</p>
      </div>
      <div className="splash__footer">
        {state.step === 'loading' ? (
          <Spinner size={22} label={t('splash.loading')} />
        ) : (
          // A failing source or guide must never lock the viewer out: they can always continue.
          <LoadErrorPanel cause={state.cause} onRetry={() => void run()} onContinue={() => navigate('/home', { replace: true })} />
        )}
      </div>
    </div>
  );
}
