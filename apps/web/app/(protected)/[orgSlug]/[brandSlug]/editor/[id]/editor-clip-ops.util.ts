import type {
  IEditorClip,
  IEditorTrack,
} from '@genfeedai/contracts/interfaces';

const MIN_SPLIT_PART_FRAMES = 1;

export function computeTotalDurationFrames(
  tracks: readonly IEditorTrack[],
  minDurationFrames: number,
): number {
  let maxFrame = 0;
  for (const track of tracks) {
    for (const clip of track.clips) {
      const endFrame = clip.startFrame + clip.durationFrames;
      if (endFrame > maxFrame) {
        maxFrame = endFrame;
      }
    }
  }
  return Math.max(maxFrame, minDurationFrames);
}

export function canSplitClipAtFrame(
  tracks: readonly IEditorTrack[],
  trackId: string | null,
  clipId: string | null,
  frame: number,
): boolean {
  if (!trackId || !clipId) {
    return false;
  }
  const track = tracks.find((t) => t.id === trackId);
  if (!track || track.isLocked) {
    return false;
  }
  const clip = track.clips.find((c) => c.id === clipId);
  if (!clip) {
    return false;
  }
  const offset = frame - clip.startFrame;
  return (
    offset >= MIN_SPLIT_PART_FRAMES &&
    clip.durationFrames - offset >= MIN_SPLIT_PART_FRAMES
  );
}

/**
 * Splits a selected clip at `splitFrame` into two adjacent clips, advancing
 * `sourceStartFrame` / `sourceEndFrame` so video/audio continuity stays seamless.
 */
export function splitClipAtFrame(
  tracks: readonly IEditorTrack[],
  trackId: string,
  clipId: string,
  splitFrame: number,
  createClipId: () => string,
): { rightClipId: string; tracks: IEditorTrack[] } | null {
  if (!canSplitClipAtFrame(tracks, trackId, clipId, splitFrame)) {
    return null;
  }
  const rightClipId = createClipId();
  const nextTracks = tracks.map((track) => {
    if (track.id !== trackId) {
      return track;
    }
    const nextClips: IEditorClip[] = [];
    for (const clip of track.clips) {
      if (clip.id !== clipId) {
        nextClips.push(clip);
        continue;
      }
      const leftDuration = splitFrame - clip.startFrame;
      const rightDuration = clip.durationFrames - leftDuration;
      const baseSourceStart = clip.sourceStartFrame ?? 0;
      const splitSourceFrame = baseSourceStart + leftDuration;
      const leftClip: IEditorClip = {
        ...clip,
        durationFrames: leftDuration,
        sourceEndFrame: splitSourceFrame,
        transitionIn: clip.transitionIn
          ? {
              ...clip.transitionIn,
              duration: Math.min(clip.transitionIn.duration, leftDuration),
            }
          : undefined,
        transitionOut: undefined,
      };
      const rightClip: IEditorClip = {
        ...clip,
        durationFrames: rightDuration,
        id: rightClipId,
        sourceStartFrame: splitSourceFrame,
        startFrame: splitFrame,
        transitionIn: undefined,
        transitionOut: clip.transitionOut
          ? {
              ...clip.transitionOut,
              duration: Math.min(clip.transitionOut.duration, rightDuration),
            }
          : undefined,
      };
      nextClips.push(leftClip, rightClip);
    }
    return { ...track, clips: nextClips };
  });
  return { rightClipId, tracks: nextTracks };
}

/**
 * Removes a selected clip from an unlocked track and returns updated tracks.
 */
export function deleteClipFromTracks(
  tracks: readonly IEditorTrack[],
  trackId: string,
  clipId: string,
): IEditorTrack[] | null {
  const track = tracks.find((t) => t.id === trackId);
  if (!track || track.isLocked) {
    return null;
  }
  if (!track.clips.some((clip) => clip.id === clipId)) {
    return null;
  }
  return tracks.map((candidate) =>
    candidate.id === trackId
      ? {
          ...candidate,
          clips: candidate.clips.filter((clip) => clip.id !== clipId),
        }
      : candidate,
  );
}
