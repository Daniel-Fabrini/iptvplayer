import { useEffect, useState, type ReactNode } from 'react';
import { Badge, Button, Sheet } from '@nexus/ui';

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
