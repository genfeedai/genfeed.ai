import {
  alignScriptWords,
  readAlignedWords,
} from '@api/services/whisper/speech-words.util';
import { describe, expect, it } from 'vitest';

const heard = (...words: [string, number, number][]) =>
  words.map(([text, startSeconds, endSeconds]) => ({
    endSeconds,
    startSeconds,
    text,
  }));

describe('readAlignedWords', () => {
  it('reads every timed word across segments', () => {
    expect(
      readAlignedWords([
        { end: 1, words: [{ end: 0.4, start: 0.1, word: ' Hello ' }] },
        { end: 2, words: [{ end: 1.9, start: 1.2, word: 'there.' }] },
      ]),
    ).toEqual(heard(['Hello', 0.1, 0.4], ['there.', 1.2, 1.9]));
  });

  it('shares the gap between timed neighbours with words that have no time', () => {
    expect(
      readAlignedWords([
        {
          end: 4,
          words: [
            { end: 1, start: 0, word: 'In' },
            { word: '20' },
            { word: '26' },
            { end: 3.5, start: 3, word: 'we' },
            { word: 'ship' },
          ],
        },
      ]),
    ).toEqual(
      heard(
        ['In', 0, 1],
        ['20', 1, 2],
        ['26', 2, 3],
        ['we', 3, 3.5],
        ['ship', 3.5, 4],
      ),
    );
  });

  it.each([
    ['no segments', []],
    ['segments without words', [{ end: 2, start: 0, text: 'Bonjour' }]],
    ['words without any time', [{ end: 2, words: [{ word: 'Bonjour' }] }]],
    ['something else', { segments: [] }],
  ])('returns nothing for %s', (_label, segments) => {
    expect(readAlignedWords(segments)).toBeUndefined();
  });
});

describe('alignScriptWords', () => {
  it('keeps the script spelling on the times that were heard', () => {
    expect(
      alignScriptWords(
        'Meet Genfeed, today!',
        heard(['meet', 0, 0.3], ['genfeed', 0.4, 1], ['today', 1.2, 1.6]),
      ),
    ).toEqual(
      heard(['Meet', 0, 0.3], ['Genfeed,', 0.4, 1], ['today!', 1.2, 1.6]),
    );
  });

  it('times a word the transcript split from the words heard in its place', () => {
    expect(
      alignScriptWords(
        'I built Genfeed for my team',
        heard(
          ['I', 0, 0.1],
          ['built', 0.2, 0.5],
          ['gen', 0.6, 0.8],
          ['feed', 0.9, 1.2],
          ['for', 1.3, 1.4],
          ['my', 1.5, 1.6],
          ['team', 1.7, 2],
        ),
      )[2],
    ).toEqual({ endSeconds: 1.2, startSeconds: 0.6, text: 'Genfeed' });
  });

  it('never loses a script word the transcript missed', () => {
    const words = alignScriptWords(
      'So getting people to really care is harder now',
      heard(
        ['getting', 0.5, 0.8],
        ['people', 0.9, 1.2],
        ['to', 1.3, 1.4],
        ['care', 2, 2.3],
        ['is', 2.4, 2.5],
        ['harder', 2.6, 3],
      ),
    );
    expect(words.map((word) => word.text)).toEqual(
      'So getting people to really care is harder now'.split(' '),
    );
    expect(words[0]).toMatchObject({ endSeconds: 0.5, startSeconds: 0 });
    expect(words[4]).toMatchObject({ endSeconds: 2, startSeconds: 1.4 });
    expect(words[8]).toMatchObject({ endSeconds: 3, startSeconds: 3 });
    for (const [index, word] of words.entries())
      expect(word.startSeconds).toBeGreaterThanOrEqual(
        words[index - 1]?.endSeconds ?? 0,
      );
  });

  it('returns what was heard when the script is not what was said', () => {
    const spoken = heard(['Something', 0, 0.5], ['else', 0.6, 1]);
    expect(alignScriptWords('A different script here', spoken)).toEqual(spoken);
  });
});
