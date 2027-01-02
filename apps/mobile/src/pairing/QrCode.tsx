import { useMemo } from 'react';
import { encode } from 'uqr';

/** QR code as crisp SVG (one path), dark modules on an ivory quiet zone so phone cameras read it from the sofa. */
export function qrPath(text: string): { size: number; d: string } {
  const { data, size } = encode(text, { ecc: 'M', border: 0 });
  let d = '';
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (data[y]?.[x]) d += `M${x} ${y}h1v1h-1z`;
  return { size, d };
}

export function QrCode({ text, label, size = 320 }: { text: string; label: string; size?: number }) {
  const { size: n, d } = useMemo(() => qrPath(text), [text]);
  const q = 4; // quiet zone, in modules
  return (
    <svg className="pair-qr" role="img" aria-label={label} width={size} height={size} viewBox={`${-q} ${-q} ${n + 2 * q} ${n + 2 * q}`} shapeRendering="crispEdges">
      <rect x={-q} y={-q} width={n + 2 * q} height={n + 2 * q} fill="#F4F0E7" />
      <path d={d} fill="#090909" />
    </svg>
  );
}
