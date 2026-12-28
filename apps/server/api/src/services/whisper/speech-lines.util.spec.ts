import {
  readSpeechLines,
  readSpeechPassages,
} from '@api/services/whisper/speech-lines.util';
import { describe, expect, it } from 'vitest';

const timed = (text: string, start: number, secondsPerWord = 0.4) =>
  text.split(' ').map((word, index) => ({
    end: start + (index + 1) * secondsPerWord,
    score: 0.9,
    start: start + index * secondsPerWord,
    word,
  }));

describe('readSpeechLines', () => {
  it('cuts one long segment at sentence ends and pauses, keeping word times', () => {
    const words = [
      ...timed('We sold them. And bought', 0),
      ...timed('them again', 4),
    ];
    const lines = readSpeechLines(
      [
        {
          end: 4.8,
          start: 0,
          text: ' We sold them. And bought them again',
          words,
        },
      ],
      'en',
    );

    expect(lines.map(({ text }) => text)).toEqual([
      'We sold them.',
      'And bought',
      'them again',
    ]);
    expect(lines[2]).toEqual({
      end: 4.8,
      start: 4,
      text: 'them again',
      words: [
        { end: 4.4, start: 4, word: 'them' },
        { end: 4.8, start: 4.4, word: 'again' },
      ],
    });
  });

  it('never lets speech without punctuation grow past a readable caption', () => {
    const text = Array.from({ length: 75 }, () => 'speaking').join(' ');
    const lines = readSpeechLines(
      [{ end: 30, start: 0, text, words: timed(text, 0) }],
      'en',
    );

    expect(lines.map((line) => line.text).join(' ')).toBe(text);
    for (const line of lines) {
      expect(line.text.length).toBeLessThanOrEqual(60);
      expect(line.end - line.start).toBeLessThanOrEqual(5.001);
    }
  });

  it('times a word WhisperX could not align from its own segment', () => {
    const [line] = readSpeechLines(
      [
        {
          end: 11,
          start: 10,
          text: '2027 starts',
          words: [{ word: '2027' }, { end: 11, start: 10.5, word: 'starts' }],
        },
      ],
      'en',
    );

    expect(line).toMatchObject({
      start: 10,
      words: [
        { end: 10.5, start: 10, word: '2027' },
        { end: 11, start: 10.5, word: 'starts' },
      ],
    });
  });

  it('estimates line times without claiming word times for a language it cannot align', () => {
    expect(
      readSpeechLines([{ end: 4, start: 2, text: 'Bongu. Kollox' }], 'mt'),
    ).toEqual([
      { end: 3, start: 2, text: 'Bongu.' },
      { end: 4, start: 3, text: 'Kollox' },
    ]);
  });

  it.each(['今日は。元気', '今日は。 元 気'])(
    'keeps the spacing of %s without passing characters off as words',
    (text) => {
      const words = [...text.replace(/\s/gu, '')].map((word, index) => ({
        end: (index + 1) * 0.2,
        start: index * 0.2,
        word,
      }));
      const lines = readSpeechLines(
        [{ end: 1.2, start: 0, text, words }],
        'ja',
      );

      expect(lines.map((line) => line.text)).toEqual([
        '今日は。',
        text.slice(4).trim(),
      ]);
      expect(lines.every((line) => line.words === undefined)).toBe(true);
    },
  );

  it.each([
    ['a script without spaces', '今日は新しい動画を作ります'.repeat(8), 30],
    ['one long run of letters', 'a'.repeat(105), 30],
    ['one fast run of letters', 'a'.repeat(150), 6],
    ['accents written as separate marks', 'e\u0301'.repeat(60), 30],
  ])('cuts %s into readable lines', (_name, text, end) => {
    const lines = readSpeechLines([{ end, start: 0, text }], 'mt');

    expect(lines.map((line) => line.text).join('')).toBe(text);
    for (const line of lines) {
      expect(line.text.length).toBeLessThanOrEqual(60);
      expect(line.end - line.start).toBeLessThanOrEqual(5.001);
      expect(line.text).not.toMatch(/^\p{M}/u);
    }
  });

  it('keeps a long word whole when it fits on a line', () => {
    const word = 'Donaudampfschifffahrtsgesellschaft';
    const lines = readSpeechLines(
      [{ end: 6, start: 0, text: `${'speaking '.repeat(5)}${word}` }],
      'mt',
    );

    expect(lines.at(-1)?.text).toBe(word);
  });

  it('drops empty and malformed segments', () => {
    expect(readSpeechLines(undefined, 'en')).toEqual([]);
    expect(
      readSpeechLines(
        [null, { end: 1, start: 0, text: ' ' }, { text: 'x' }],
        'en',
      ),
    ).toEqual([]);
  });
});

describe('readSpeechPassages', () => {
  it('keeps whole segments with only their timed text', () => {
    expect(
      readSpeechPassages([
        {
          avg_logprob: -0.1,
          end: 20,
          start: 0,
          text: ' One. Two. ',
          words: [],
        },
        { end: 21, start: 20, text: '' },
      ]),
    ).toEqual([{ end: 20, start: 0, text: 'One. Two.' }]);
  });
});
