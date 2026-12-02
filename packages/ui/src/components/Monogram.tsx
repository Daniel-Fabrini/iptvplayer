import { useId } from 'react';

export interface MonogramProps {
  size?: number;
  /** Draws the stroke progressively (splash). Respects prefers-reduced-motion via CSS. */
  animated?: boolean;
  title?: string;
}

/**
 * Geometric golden "N" monogram following the NEXUS identity direction.
 * PLACEHOLDER VECTOR — swap for the official monogram asset once delivered by design.
 */
export function Monogram({ size = 64, animated = false, title = 'NEXUS' }: MonogramProps) {
  const id = useId();
  return (
    <svg className={`nx-monogram${animated ? ' nx-monogram--animated' : ''}`} width={size} height={size} viewBox="0 0 64 64" role="img" aria-label={title}>
      <defs>
        <linearGradient id={`${id}-g`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="var(--nx-color-brand-champagne)" />
          <stop offset="0.55" stopColor="#E8CF95" />
          <stop offset="1" stopColor="var(--nx-color-brand-antique)" />
        </linearGradient>
      </defs>
      <path className="nx-monogram__frame" d="M32 2 62 32 32 62 2 32Z" fill="none" stroke={`url(#${id}-g)`} strokeWidth="1.2" />
      <path className="nx-monogram__n" d="M20 46V18l24 28V18" fill="none" stroke={`url(#${id}-g)`} strokeWidth="4.2" strokeLinecap="square" strokeLinejoin="miter" />
    </svg>
  );
}

export function Wordmark({ size = 18 }: { size?: number }) {
  return <span className="nx-wordmark" style={{ fontSize: size }}>NEXUS</span>;
}
