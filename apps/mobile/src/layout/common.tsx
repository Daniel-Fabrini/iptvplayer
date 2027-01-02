import { useEffect, useState, type ReactNode } from 'react';
import { Badge, Icon, type IconName } from '@nexus/ui';
import { useNavigate } from 'react-router-dom';
import { useSources } from '../sources/useSources';
import { DEMO_SOURCE_ID } from '../sources/SourceManager';
import { formatNumber, useT } from '../i18n';
import { GripIcon, useReorderKeys, type ReorderHandlers } from './categoryOrder';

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

/**
 * One category-rail entry (Live, Movies, Series): its own Carbon pill with a hairline divider, an optional
 * real item count (omitted when unknown, never estimated) and a selected state distinct from focus.
 */
export function RailItem({ className, active, count, onClick, reorder, icon, children }: { className: string; active: boolean; count?: number; onClick: () => void; reorder?: ReorderHandlers; icon?: IconName; children: ReactNode }) {
  const { ref, props } = useReorderKeys(reorder);
  const label = typeof children === 'string' ? children : undefined;
  return (
    <button ref={ref} type="button" className={`${className} nx-rail-item${active ? ' is-active' : ''}${reorder?.editing ? ' is-reordering' : ''}`} aria-pressed={active} onClick={onClick} title={label} {...props}>
      {reorder?.editing && <GripIcon />}
      {icon && !reorder?.editing && <Icon name={icon} size={17} className="nx-rail-item__icon" />}
      <span className={`nx-rail-item__label${label && label.length > 16 ? ' is-long' : ''}`}>{children}</span>
      {count !== undefined && <span className="nx-rail-item__count" aria-hidden="true">{formatNumber(count)}</span>}
    </button>
  );
}
