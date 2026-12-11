import { describe, expect, it } from 'vitest';
import {
  analyzeVideoQaSignals,
  isIntentionalSegment,
} from './video-qa-signals';

const base = {
  durationSeconds: 5,
  hasAudio: true,
  detectLog: 'n: 0 pts: 24 pts_time:1\nn: 1 pts: 72 pts_time:3',
  loudnessLog:
    'silence_start: 1.5\nsilence_end: 3.5\nTrue peak:\n Peak: -0.5 dBFS',
};
describe('export signal evidence', () => {
  it('measures cuts, shot duration and beat offsets without inventing an editorial rhythm verdict', () => {
    const result = analyzeVideoQaSignals({
      ...base,
      policy: { beatTimestamps: [0.98, 3.04] },
    });
    expect(result.sceneCuts).toEqual([1, 3]);
    expect(result.shotDurations).toEqual([1, 2, 2]);
    expect(result.beatCutOffsetsMs?.[0]).toBeCloseTo(20);
    expect(result.rhythmVerdict).toBe('not_assessed');
    expect(result.failures).toEqual([]);
  });
  it('enforces only the supplied peak and silence policies', () => {
    const result = analyzeVideoQaSignals({
      ...base,
      policy: { maximumTruePeakDbfs: -1, maximumSilenceSeconds: 1 },
    });
    expect(result.failures.map((failure) => failure.code)).toEqual([
      'TRUE_PEAK_EXCEEDED',
      'SILENCE_TOO_LONG',
    ]);
    expect(result.failures[1].timestamp).toBe(1.5);
  });
  it('does not silently pass an unavailable required audio measurement', () => {
    expect(
      analyzeVideoQaSignals({
        ...base,
        loudnessLog: null,
        policy: { maximumTruePeakDbfs: -1 },
      }).failures[0].code,
    ).toBe('AUDIO_ANALYSIS_UNAVAILABLE');
  });
  it('requires an intentional window to cover the whole detected segment', () => {
    expect(
      isIntentionalSegment({ start: 1, end: 3 }, [{ start: 1, end: 3 }]),
    ).toBe(true);
    expect(
      isIntentionalSegment({ start: 1, end: 3 }, [{ start: 1, end: 2 }]),
    ).toBe(false);
  });
  it('flags declared caption overlaps, short dwell and out-of-range cues', () => {
    const result = analyzeVideoQaSignals({
      ...base,
      policy: {
        minimumCaptionSeconds: 0.5,
        captionCues: [
          { start: 0, end: 2, text: 'one' },
          { start: 1, end: 1.1, text: 'two' },
          { start: 4, end: 6, text: 'three' },
        ],
      },
    });
    expect(result.failures).toHaveLength(2);
    expect(result.captionEvidence).toBe('declared-cues');
  });
});
