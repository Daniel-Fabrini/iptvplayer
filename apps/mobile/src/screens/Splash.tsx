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
/** User Timing marks for start-up measurements (DevTools / scripted perf runs). */
const mark = (name: string) => { try { performance.mark(name); } catch { /* no User Timing */ } };

export function Splash({ minDurationMs = tokens.motion.duration.splash }: { minDurationMs?: number }) {
  const t = useT();
  const navigate = useNavigate();
  const preload = usePreload();
  const manager = useSourceManager();
  // Explicit start-up states: reading the saved sources, then loading their content. An error is shown
  // only once every read has finished (never while one is pending), with its technical cause logged.
  const [state, setState] = useState<{ step: 'restoring' | 'loading' } | { step: 'error'; cause: FailureCause }>({ step: 'restoring' });
  const started = useRef(false);

  const run = useCallback(async () => {
    setState({ step: 'restoring' });
    mark('nexus:splash-start');
    const minimum = new Promise((r) => setTimeout(r, minDurationMs));
    let sources;
    try { sources = manager ? await manager.list() : undefined; } catch (e) {
      // The list of sources itself cannot be read (storage already retried once on a fresh connection).
      console.warn('[nexus/splash] sources could not be read', e);
      await minimum;
      return setState({ step: 'error', cause: failureCause(e) });
    }
    setState({ step: 'loading' });
    const [result] = await Promise.all([preload().finally(() => mark('nexus:preloaded')), minimum]);
    mark('nexus:splash-done');
    if (manager && ownSources(sources).length === 0) return navigate('/welcome', { replace: true });
    if (result.ok) return navigate('/home', { replace: true });
    console.warn('[nexus/splash] library load failed', result.error);
    setState({ step: 'error', cause: failureCause(result.error, sources) });
  }, [preload, navigate, minDurationMs, manager]);

  useEffect(() => {
    if (started.current) return; // StrictMode double-invoke guard
    started.current = true;
    void run();
  }, [run]);

  return (
    <div className="splash" aria-busy={state.step !== 'error'}>
      <div className="splash__glow" aria-hidden="true" />
      <div className="splash__brand">
        <Monogram size={112} animated />
        <Wordmark size={22} />
        {/* Author credit, as requested by the author: a signature, so it is not translated. */}
        <p className="splash__credit" lang="en">By Daniel Aleixo</p>
      </div>
      <div className="splash__footer">
        {state.step !== 'error' ? (
          <Spinner size={22} label={t(state.step === 'restoring' ? 'splash.restoring' : 'splash.loadingSources')} />
        ) : (
          // A failing source or guide must never lock the viewer out: they can always continue.
          <LoadErrorPanel cause={state.cause} onRetry={() => void run()} onContinue={() => navigate('/home', { replace: true })} />
        )}
      </div>
    </div>
  );
}
