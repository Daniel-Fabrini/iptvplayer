import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Monogram, Wordmark } from '@nexus/ui';
import { tokens } from '@nexus/design-tokens';
import { usePreload, useSourceManager } from '../data/DataContext';
import { LoadErrorPanel, failureCause, ownSources, type FailureCause } from '../layout/LibraryStates';
import { useT } from '../i18n';
import { prepareTitles } from './titleVersions';
import './splash.css';

/**
 * Splash: brand reveal while the catalogue preloads, then one of three outcomes (never confused):
 *  - no source of the viewer's own → the welcome screen (an empty library is not an error);
 *  - loaded → Home;
 *  - a source exists but loading failed → what failed, the likely cause and that nothing was deleted,
 *    with Try again / Manage sources / Continue without loading.
 *
 * Look (Module 10): the monogram sits still at the centre of the screen — where the Android launch screen shows the
 * app icon and where index.html's boot splash draws it before the code has loaded — so the hand-over from the system
 * to the page is one continuous image; the wordmark, the author credit and a thin Champagne progress line with the
 * current step rise in under it. On a failure the brand settles at the top and the load error takes the centre, its
 * primary action focused for the remote (the shell's remote controller is not running on this screen).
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
    // The catalogue's titles (language versions gathered) are prepared in small slices while the rest loads, so
    // Home opens without gathering tens of thousands of titles in one long task.
    const [result] = await Promise.all([preload({ prepareCatalogue: (c) => prepareTitles(c, { idle: false, sliceMs: 30, pauseOnInput: false }) }).finally(() => mark('nexus:preloaded')), minimum]);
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

  const status = state.step === 'restoring' ? t('splash.restoring') : t('splash.loadingSources');
  return (
    <div className={`splash splash--${state.step === 'error' ? 'error' : 'busy'}`} aria-busy={state.step !== 'error'}>
      <div className="splash__glow" aria-hidden="true" />
      <div className="splash__brand">
        <Monogram size={112} />
        <span className="splash__reveal">
          <Wordmark size={22} />
          {/* Author credit, as requested by the author: a signature, so it is not translated. */}
          <span className="splash__credit" lang="en">By Daniel Aleixo</span>
        </span>
      </div>
      {state.step !== 'error' ? (
        <div className="splash__status" role="status">
          <span className="progress-line" aria-hidden="true"><span /></span>
          <span className="splash__label">{status}</span>
        </div>
      ) : (
        // A failing source or guide must never lock the viewer out: they can always continue.
        <div className="splash__error">
          <LoadErrorPanel standalone cause={state.cause} onRetry={() => void run()} onContinue={() => navigate('/home', { replace: true })} />
        </div>
      )}
    </div>
  );
}
