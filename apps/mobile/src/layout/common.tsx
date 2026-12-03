import { useEffect, useState, type ReactNode } from 'react';
import { Badge, Button, Icon, Sheet } from '@nexus/ui';
import { useNavigate } from 'react-router-dom';
import { useSources } from '../sources/useSources';
import { DEMO_SOURCE_ID } from '../sources/SourceManager';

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
  return <Badge tone="demo">Demo data</Badge>;
}

/**
 * Explains a feature that is a UI mockup in this prototype (not implemented).
 * Keeps the "implemented vs mockup" distinction visible during demos.
 */
export function MockupSheet({ open, onClose, title, phase, children }: { open: boolean; onClose: () => void; title: string; phase: string; children: ReactNode }) {
  return (
    <Sheet open={open} title={title} onClose={onClose}>
      <div className="mockup">
        <Badge tone="demo">Mockup · {phase}</Badge>
        <div className="mockup__body">{children}</div>
        <Button variant="secondary" block onClick={onClose}>Got it</Button>
      </div>
    </Sheet>
  );
}

/**
 * Shown while the only enabled source is the fictional demo: points the user to adding their own
 * playlist (M3U URL, M3U file or Xtream). Same visual language as the Home action rows.
 */
export function AddPlaylistPrompt() {
  const navigate = useNavigate();
  const { sources } = useSources();
  const enabled = (sources ?? []).filter((s) => s.enabled);
  if (!sources || enabled.some((s) => s.id !== DEMO_SOURCE_ID)) return null;
  const button = (
    <button type="button" className="ai-search add-playlist" onClick={() => navigate(sources.length > 1 ? '/sources' : '/sources/new')}>
      <Icon name="plus" size={20} />
      <span>{sources.some((s) => s.id !== DEMO_SOURCE_ID) ? 'Your sources are disabled — manage sources' : 'Add your playlist — M3U link, file or Xtream'}</span>
      <Icon name="chevronRight" size={18} />
    </button>
  );
  return button;
}
