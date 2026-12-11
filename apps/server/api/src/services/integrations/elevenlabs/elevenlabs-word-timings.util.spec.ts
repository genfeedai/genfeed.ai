import {
  packSpeechWordTimings,
  readSpeechWordTimings,
  speechWordTimings,
} from '@api/services/integrations/elevenlabs/elevenlabs-word-timings.util';
import { describe, expect, it } from 'vitest';

/** Alignment of "Hi you" with 0.1 s per character. */
const alignment = {
  characters: ['H', 'i', ' ', 'y', 'o', 'u'],
  characterStartTimesSeconds: [0, 0.1, 0.2, 0.3, 0.4, 0.5],
  characterEndTimesSeconds: [0.1, 0.2, 0.3, 0.4, 0.5, 0.6],
};

describe('speechWordTimings', () => {
  it('runs each word from its first character to its last', () => {
    expect(speechWordTimings(alignment)).toEqual([
      { startSeconds: 0, endSeconds: 0.2 },
      { startSeconds: 0.3, endSeconds: 0.6 },
    ]);
  });

  it('treats newlines and repeated spaces as one break', () => {
    expect(
      speechWordTimings({
        characters: ['a', '\n', ' ', 'b'],
        characterStartTimesSeconds: [0, 0.1, 0.2, 0.3],
        characterEndTimesSeconds: [0.1, 0.2, 0.3, 0.4],
      }),
    ).toEqual([
      { startSeconds: 0, endSeconds: 0.1 },
      { startSeconds: 0.3, endSeconds: 0.4 },
    ]);
  });

  it('returns nothing when the alignment is missing or does not line up', () => {
    expect(speechWordTimings(undefined)).toBeUndefined();
    expect(speechWordTimings({ characters: ['a'] })).toBeUndefined();
    expect(
      speechWordTimings({
        ...alignment,
        characterEndTimesSeconds: [0.1, 0.2],
      }),
    ).toBeUndefined();
    expect(
      speechWordTimings({
        characters: ['a'],
        characterStartTimesSeconds: [Number.NaN],
        characterEndTimesSeconds: [0.1],
      }),
    ).toBeUndefined();
  });
});

describe('stored speech word timings', () => {
  it('reads back what was packed', () => {
    const words = speechWordTimings(alignment) ?? [];
    expect(readSpeechWordTimings(packSpeechWordTimings(words))).toEqual(words);
  });

  it('drops malformed stored timings', () => {
    expect(readSpeechWordTimings(undefined)).toBeUndefined();
    expect(readSpeechWordTimings([])).toBeUndefined();
    expect(readSpeechWordTimings([[0.1]])).toBeUndefined();
    expect(readSpeechWordTimings([[0.5, 0.1]])).toBeUndefined();
    expect(readSpeechWordTimings([['a', 'b']])).toBeUndefined();
  });
});
