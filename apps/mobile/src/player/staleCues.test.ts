import { clearStaleCues } from './PlayerScreen';

/** jsdom has no TextTrack implementation: a minimal stand-in with the parts clearStaleCues uses. */
function fakeTrack(texts: string[] | null) {
  const cues = texts?.map((text) => ({ text }));
  return {
    get cues() { return cues ? [...cues] : null; },
    removeCue: vi.fn((cue: { text: string }) => { cues!.splice(cues!.indexOf(cue), 1); }),
    left: () => cues?.map((c) => c.text) ?? null,
  };
}

describe('web player: subtitle lines of the previous stream on a source change', () => {
  it('removes every cue left on the video element\'s text tracks; disabled tracks (no cues) are skipped', () => {
    const captions = fakeTrack(['Previous channel line', 'Another line']);
    const subtitles = fakeTrack(['Old subtitle']);
    const disabled = fakeTrack(null);
    const video = { textTracks: Object.assign([captions, subtitles, disabled], {}) } as unknown as HTMLVideoElement;
    clearStaleCues(video);
    expect(captions.left()).toEqual([]);
    expect(subtitles.left()).toEqual([]);
    expect(disabled.removeCue).not.toHaveBeenCalled();
  });

  it('a cue the browser refuses to remove does not stop the others; no text tracks at all is fine', () => {
    const stubborn = fakeTrack(['In-band line']);
    stubborn.removeCue.mockImplementation(() => { throw new DOMException('not removable', 'NotFoundError'); });
    const normal = fakeTrack(['Line']);
    expect(() => clearStaleCues({ textTracks: [stubborn, normal] } as unknown as HTMLVideoElement)).not.toThrow();
    expect(normal.left()).toEqual([]);
    expect(() => clearStaleCues({} as HTMLVideoElement)).not.toThrow();
  });
});
