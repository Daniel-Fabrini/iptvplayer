import { useEffect, useState } from 'react';
import { Badge, Icon } from '@nexus/ui';
import { useNavigate } from 'react-router-dom';
import { useSources } from '../sources/useSources';
import { DEMO_SOURCE_ID } from '../sources/SourceManager';
import { useT } from '../i18n';

/** Current time, refreshed on an interval (EPG progress, now/next). */
export function useNow(intervalMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

/** Marks screens backed by demonstration data. */
export function DemoBadge() {
  const t = useT();
  return <Badge tone="demo">{t('common.demoData')}</Badge>;
}

/**
 * Shown while the only enabled source is the fictional demo: points the user to adding their own
 * playlist (M3U URL, M3U file or Xtream). Same visual language as the Home action rows.
 */
export function AddPlaylistPrompt() {
  const navigate = useNavigate();
  const t = useT();
  const { sources } = useSources();
  const enabled = (sources ?? []).filter((s) => s.enabled);
  if (!sources || enabled.some((s) => s.id !== DEMO_SOURCE_ID)) return null;
  const button = (
    <button type="button" className="ai-search add-playlist" onClick={() => navigate(sources.length > 1 ? '/sources' : '/sources/new')}>
      <Icon name="plus" size={20} />
      <span>{sources.some((s) => s.id !== DEMO_SOURCE_ID) ? t('prompt.sourcesDisabled') : t('prompt.addPlaylist')}</span>
      <Icon name="chevronRight" size={18} />
    </button>
  );
  return button;
}
