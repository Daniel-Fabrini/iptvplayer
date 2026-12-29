import type { SVGProps } from 'react';

/** Stroke icon set (24px grid, 1.6 stroke). Placeholder set pending the PIPO icon spec. */
const PATHS = {
  home: 'M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-5v-6h-4v6H5a1 1 0 0 1-1-1z',
  live: 'M3 7h18v12H3zM8 3l4 4 4-4',
  cinema: 'M4 5h16v14H4zM4 9h16M4 15h16M8 5v4M12 5v4M16 5v4M8 15v4M12 15v4M16 15v4',
  search: 'M11 4a7 7 0 1 1 0 14 7 7 0 0 1 0-14zM20 20l-4-4',
  play: 'M8 5v14l11-7z',
  pause: 'M7 5h3.5v14H7zM13.5 5H17v14h-3.5z',
  back: 'M15 5l-7 7 7 7',
  chevronRight: 'M9 5l7 7-7 7',
  close: 'M6 6l12 12M18 6 6 18',
  star: 'M12 3.5l2.6 5.3 5.9.9-4.25 4.1 1 5.8L12 16.9 6.75 19.6l1-5.8L3.5 9.7l5.9-.9z',
  settings: 'M12 9a3 3 0 1 1 0 6 3 3 0 0 1 0-6zM19.4 13.5l1.6 1.2-1.8 3.1-1.9-.7a7 7 0 0 1-1.7 1l-.3 2H10.7l-.3-2a7 7 0 0 1-1.7-1l-1.9.7L5 14.7l1.6-1.2a7 7 0 0 1 0-2L5 10.3l1.8-3.1 1.9.7a7 7 0 0 1 1.7-1l.3-2h3.6l.3 2a7 7 0 0 1 1.7 1l1.9-.7 1.8 3.1-1.6 1.2a7 7 0 0 1 0 2z',
  rewind: 'M11 7 6 12l5 5M18 7l-5 5 5 5',
  forward: 'M13 7l5 5-5 5M6 7l5 5-5 5',
  prev: 'M7 5v14M19 5 9 12l10 7z',
  next: 'M17 5v14M5 5l10 7-10 7z',
  subtitles: 'M3 6h18v12H3zM7 11h3M12 11h5M7 14h6M15 14h2',
  audio: 'M4 10v4h4l5 4V6L8 10zM16 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11',
  aspect: 'M3 6h18v12H3zM7 9H6v2M17 15h1v-2',
  quality: 'M4 6h16v12H4zM8 10v4M8 12h3M11 10v4M14 10h2.5a1.5 1.5 0 0 1 0 4H14z',
  fullscreen: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  plus: 'M12 5v14M5 12h14',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6',
  upload: 'M12 16V4M7 9l5-5 5 5M4 16v4h16v-4',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  server: 'M4 4h16v6H4zM4 14h16v6H4zM8 7h.01M8 17h.01',
  filter: 'M4 5h16l-6 7v6l-4 2v-8z',
  globe: 'M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18zM3 12h18M12 3c2.5 2.6 3.7 5.6 3.7 9s-1.2 6.4-3.7 9c-2.5-2.6-3.7-5.6-3.7-9S9.5 5.6 12 3z',
  signalOff: 'M2 8.5a15 15 0 0 1 20 0M5.5 12a10 10 0 0 1 13 0M9 15.5a5 5 0 0 1 6 0M12 19h.01M3 3l18 18',
  refresh: 'M20 11a8 8 0 1 0-2.3 5.7M20 5v6h-6',
  sparkle: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z',
  grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  alert: 'M12 4 2.5 20h19zM12 10v4M12 17h.01',
  user: 'M12 4a4 4 0 1 1 0 8 4 4 0 0 1 0-8zM4 21a8 8 0 0 1 16 0',
  lock: 'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3',
  lockOpen: 'M5 10h14v11H5zM8 10V7a4 4 0 0 1 7.5-2',
  more: 'M5 11a1 1 0 1 1 0 2 1 1 0 0 1 0-2zM12 11a1 1 0 1 1 0 2 1 1 0 0 1 0-2zM19 11a1 1 0 1 1 0 2 1 1 0 0 1 0-2z',
  bell: 'M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20.5a2 2 0 0 0 4 0',
  /** TV guide (EPG grid: channels down, time across). */
  guide: 'M3 5h18v14H3zM3 10h18M8 10v9M8 14.5h13',
  /** Details (information). */
  info: 'M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18zM12 11v6M12 7.6v.2',
  /** Recently watched (clock). */
  clock: 'M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18zM12 7.5V12l3 2',
  /** A group / collection of channels (folder). */
  folder: 'M3 6.5h6.5l2 2H21V19H3z',
  /** Sports (ball). */
  sports: 'M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18zM12 7.6l3.4 2.5-1.3 4h-4.2l-1.3-4zM12 3v4.6M15.4 10.1l4.9-1.7M14.1 14.1l3 4.1M9.9 14.1l-3 4.1M8.6 10.1 3.7 8.4',
  /** Sort order (arrows up / down). */
  sort: 'M8 4v16M4 8l4-4 4 4M16 20V4M12 16l4 4 4-4',
  /** Rename (pencil). */
  edit: 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4',
  /** A list of titles (lines with a plus). */
  listAdd: 'M4 6h11M4 11h11M4 16h7M18 13v8M14 17h8',
  /** Trailer (film frame with play). */
  trailer: 'M3 5h18v14H3zM10 9v6l5-3z',
  /** Photos (picture). */
  image: 'M3 5h18v14H3zM3 16l5-5 4 4 3-3 6 6M15.5 8.5h.01',
  /** Incognito mode (hat and glasses). */
  incognito: 'M2.5 11h19M5.5 11l1.7-6.2a1 1 0 0 1 1-.8h7.6a1 1 0 0 1 1 .8l1.7 6.2M4.5 16.5a3 3 0 1 0 6 0 3 3 0 1 0-6 0M13.5 16.5a3 3 0 1 0 6 0 3 3 0 1 0-6 0M10.5 16.2c1-.6 2-.6 3 0',
  /** Delete the last character (on-screen keyboard). */
  backspace: 'M8.5 5.5H20a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H8.5L3 12zM11.5 9.5l5 5M16.5 9.5l-5 5',
  /** Show a password (open eye). */
  eye: 'M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12zM12 9a3 3 0 1 1 0 6 3 3 0 0 1 0-6z',
  /** Hide a password again (crossed-out eye). */
  eyeOff: 'M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12zM12 9a3 3 0 1 1 0 6 3 3 0 0 1 0-6zM4 4l16 16',
  /** Several people (profiles). */
  users: 'M9 4.5a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7zM2.5 20a6.5 6.5 0 0 1 13 0M16 5a3.2 3.2 0 0 1 0 6.2M18 14.2a6 6 0 0 1 3.5 5.8',
} as const;

export type IconName = keyof typeof PATHS;

export interface IconProps extends SVGProps<SVGSVGElement> {
  name: IconName;
  size?: number;
  filled?: boolean;
}

export function Icon({ name, size = 24, filled = false, ...rest }: IconProps) {
  const solid = filled || name === 'play' || name === 'pause' || name === 'prev' || name === 'next';
  return (
    <svg
      width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false"
      fill={solid ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={solid && name !== 'star' ? 0 : 1.6}
      strokeLinecap="round" strokeLinejoin="round" {...rest}
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
