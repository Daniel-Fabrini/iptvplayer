import type { ReactNode } from 'react';
import { Icon } from './Icon';
import { Button } from './Button';
import { useUiStrings } from './Strings';

export function Spinner({ size = 28, label }: { size?: number; label?: string }) {
  return (
    <span className="nx-spinner" role={label ? 'status' : undefined} aria-label={label} style={{ width: size, height: size }} />
  );
}

export function Skeleton({ width, height, radius, className = '' }: { width?: number | string; height?: number | string; radius?: number; className?: string }) {
  return <span className={`nx-skeleton ${className}`} aria-hidden="true" style={{ width, height, borderRadius: radius }} />;
}

export function ProgressBar({ value, label, className = '' }: { value: number; label?: string; className?: string }) {
  const strings = useUiStrings();
  const pct = Math.round(Math.min(1, Math.max(0, value)) * 100);
  return (
    <span className={`nx-progress ${className}`} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={label ?? strings.progress}>
      <span className="nx-progress__fill" style={{ width: `${pct}%` }} />
    </span>
  );
}

type BadgeTone = 'live' | 'gold' | 'neutral' | 'demo';
export function Badge({ tone = 'neutral', children }: { tone?: BadgeTone; children: ReactNode }) {
  return <span className={`nx-badge nx-badge--${tone}`}>{tone === 'live' && <span className="nx-badge__dot" />}{children}</span>;
}

export interface StateViewProps {
  kind: 'loading' | 'error' | 'empty';
  title?: string;
  message?: string;
  onRetry?: () => void;
  action?: ReactNode;
  compact?: boolean;
}

/** Shared loading / error / empty state. */
export function StateView({ kind, title, message, onRetry, action, compact }: StateViewProps) {
  const strings = useUiStrings();
  return (
    <div className={`nx-state${compact ? ' nx-state--compact' : ''}`} role={kind === 'error' ? 'alert' : 'status'}>
      {kind === 'loading' ? <Spinner size={32} /> : <Icon name={kind === 'error' ? 'alert' : 'grid'} size={32} className="nx-state__icon" />}
      {title && <p className="nx-title3">{title}</p>}
      {message && <p className="nx-state__msg">{message}</p>}
      {onRetry && <Button variant="secondary" icon="refresh" onClick={onRetry}>{strings.retry}</Button>}
      {action}
    </div>
  );
}
