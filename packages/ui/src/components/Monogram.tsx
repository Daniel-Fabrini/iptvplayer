import { useId } from 'react';

export interface MonogramProps {
  size?: number;
  /** Draws the stroke progressively (splash). Respects prefers-reduced-motion via CSS. */
  animated?: boolean;
  title?: string;
}

/**
 * Geometric golden "P" monogram (PIPO identity) inside the premium diamond frame.
 */
export function Monogram({ size = 64, animated = false, title = 'PIPO' }: MonogramProps) {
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
      <path className="nx-monogram__n" d="M23 47V17h11a9 9 0 0 1 0 18H23" fill="none" stroke={`url(#${id}-g)`} strokeWidth="4.6" strokeLinecap="square" strokeLinejoin="miter" />
    </svg>
  );
}

export function Wordmark({ size = 18 }: { size?: number }) {
  return <span className="nx-wordmark" style={{ fontSize: size }}>PIPO</span>;
}
