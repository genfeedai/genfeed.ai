import { readSpeechLines } from '@api/services/whisper/speech-lines.util';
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
    const lines = readSpeechLines([
      {
        end: 4.8,
        start: 0,
        text: ' We sold them. And bought them again',
        words,
      },
    ]);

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
    const lines = readSpeechLines([
      { end: 30, start: 0, text, words: timed(text, 0) },
    ]);

    expect(lines.map((line) => line.text).join(' ')).toBe(text);
    for (const line of lines) {
      expect(line.text.length).toBeLessThanOrEqual(60);
      expect(line.end - line.start).toBeLessThanOrEqual(5.001);
    }
  });

  it('times a word WhisperX could not align from its own segment', () => {
    const [line] = readSpeechLines([
      {
        end: 11,
        start: 10,
        text: '2027 starts',
        words: [{ word: '2027' }, { end: 11, start: 10.5, word: 'starts' }],
      },
    ]);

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
      readSpeechLines([{ end: 4, start: 2, text: 'Bongu. Kollox' }]),
    ).toEqual([
      { end: 3, start: 2, text: 'Bongu.' },
      { end: 4, start: 3, text: 'Kollox' },
    ]);
  });

  it('keeps a script without spaces whole instead of passing characters off as words', () => {
    const words = [...'今日は。元気'].map((word, index) => ({
      end: (index + 1) * 0.2,
      start: index * 0.2,
      word,
    }));
    const lines = readSpeechLines([
      { end: 1.2, start: 0, text: '今日は。元気', words },
    ]);

    expect(lines.map(({ text }) => text)).toEqual(['今日は。', '元気']);
    expect(lines.every((line) => line.words === undefined)).toBe(true);
  });

  it('drops empty and malformed segments', () => {
    expect(readSpeechLines(undefined)).toEqual([]);
    expect(
      readSpeechLines([null, { end: 1, start: 0, text: ' ' }, { text: 'x' }]),
    ).toEqual([]);
  });
});
