import { EditorTrackType } from '@genfeedai/contracts';
import type { IEditorTrack } from '@genfeedai/contracts/interfaces';
import { describe, expect, it } from 'vitest';
import {
  canSplitClipAtFrame,
  computeTotalDurationFrames,
  deleteClipFromTracks,
  splitClipAtFrame,
} from './editor-clip-ops.util';

const sampleTracks: IEditorTrack[] = [
  {
    clips: [
      {
        durationFrames: 120,
        effects: [],
        id: 'clip-1',
        ingredientId: 'ing-1',
        ingredientUrl: 'https://cdn.example/video.mp4',
        sourceEndFrame: 130,
        sourceStartFrame: 10,
        startFrame: 30,
      },
    ],
    id: 'track-1',
    isLocked: false,
    isMuted: false,
    name: 'Video 1',
    type: EditorTrackType.VIDEO,
    volume: 100,
  },
];

describe('editor-clip-ops.util', () => {
  it('splits a clip at the playhead and preserves media continuity via sourceStartFrame/sourceEndFrame', () => {
    expect(canSplitClipAtFrame(sampleTracks, 'track-1', 'clip-1', 30)).toBe(
      false,
    );
    expect(canSplitClipAtFrame(sampleTracks, 'track-1', 'clip-1', 150)).toBe(
      false,
    );
    expect(canSplitClipAtFrame(sampleTracks, 'track-1', 'clip-1', 90)).toBe(
      true,
    );

    const result = splitClipAtFrame(
      sampleTracks,
      'track-1',
      'clip-1',
      90,
      () => 'clip-2',
    );
    expect(result).not.toBeNull();
    expect(result?.rightClipId).toBe('clip-2');
    expect(result?.tracks[0].clips).toEqual([
      {
        durationFrames: 60,
        effects: [],
        id: 'clip-1',
        ingredientId: 'ing-1',
        ingredientUrl: 'https://cdn.example/video.mp4',
        sourceEndFrame: 70,
        sourceStartFrame: 10,
        startFrame: 30,
        transitionOut: undefined,
      },
      {
        durationFrames: 60,
        effects: [],
        id: 'clip-2',
        ingredientId: 'ing-1',
        ingredientUrl: 'https://cdn.example/video.mp4',
        sourceEndFrame: 130,
        sourceStartFrame: 70,
        startFrame: 90,
        transitionIn: undefined,
      },
    ]);
  });

  it('refuses split or delete on a locked track', () => {
    const locked = [{ ...sampleTracks[0], isLocked: true }];
    expect(splitClipAtFrame(locked, 'track-1', 'clip-1', 90, () => 'x')).toBe(
      null,
    );
    expect(deleteClipFromTracks(locked, 'track-1', 'clip-1')).toBe(null);
  });

  it('deletes a selected clip and recomputes total duration frames', () => {
    const updated = deleteClipFromTracks(sampleTracks, 'track-1', 'clip-1');
    expect(updated?.[0].clips).toEqual([]);
    expect(computeTotalDurationFrames(updated ?? [], 150)).toBe(150);
  });
});
