import type { PlayerSnapshot } from '@nexus/core';

/**
 * What the player shows over the video, as ONE state (Auditoria TV 3, #3). Before, a single centred
 * spinner was used for loading, buffering and reconnecting, under the centred play/pause control.
 *
 *  - loading     first frame not there yet (opening, switching channel): centred loader with the title,
 *                NO playback controls (nothing to pause yet).
 *  - playing     nothing over the video.
 *  - buffering   playback started and stalls: a discreet chip at the top, controls stay usable.
 *  - reconnecting / offline  after playback started: discreet chip; before it: the centred loader.
 *  - paused      a discreet "paused" chip (the controls show the play button when visible).
 *  - error       the error panel only (specific message + Retry), no loader, no controls.
 *  - ended       nothing (Up next / the controls take over).
 */
export type OverlayKind = 'loading' | 'playing' | 'buffering' | 'reconnecting' | 'offline' | 'paused' | 'error' | 'ended';

export interface Overlay {
  kind: OverlayKind;
  /** Centred loader (spinner + title + optional detail). */
  loader: boolean;
  /** Discreet status chip at the top of the screen. */
  chip: boolean;
  /** The centred playback controls (play/pause, ±10 s / channel) may be shown. */
  controls: boolean;
}

export function playerOverlay(snap: Pick<PlayerSnapshot, 'status' | 'offline'>, started: boolean): Overlay {
  const o = (kind: OverlayKind, loader: boolean, chip: boolean, controls: boolean): Overlay => ({ kind, loader, chip, controls });
  switch (snap.status) {
    case 'error': return o('error', false, false, false);
    case 'playing': return snap.offline ? o('offline', false, true, true) : o('playing', false, false, true);
    case 'paused': return o('paused', false, true, true);
    case 'ended': return o('ended', false, false, true);
    case 'buffering': return started ? o(snap.offline ? 'offline' : 'buffering', false, true, true) : o('loading', true, false, false);
    case 'recovering': return started ? o(snap.offline ? 'offline' : 'reconnecting', false, true, true) : o(snap.offline ? 'offline' : 'reconnecting', true, false, false);
    default: return o('loading', true, false, false); // idle / loading
  }
}
