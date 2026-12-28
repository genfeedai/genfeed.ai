import { describe, expect, it } from 'vitest';
import { classifyCaptionOpening } from './caption-opening.helper';

describe('classifyCaptionOpening', () => {
  it.each([
    ['POV: you have 3 tools?', 'pov'],
    ['🤔 Why use AI?', 'question'],
    ['3 ways to save time?', 'question'],
    ['5 AI tools for editing', 'list'],
    ['Top 10 tips', 'list'],
    ['30 days later', 'number'],
    ['Try this trick', 'command'],
    ['Manual vs. automatic', 'versus'],
    ['One quiet day.\nWhy change it?', null],
    ['A day in the studio. What next?', null],
    ['✨\nIs this your caption?', null],
    ['#fyp #ai', null],
    ['povember', null],
    ['', null],
    [null, null],
  ])('classifies only the first opening in %s', (text, type) => {
    const opening = classifyCaptionOpening(text);
    expect(opening?.type ?? null).toBe(type);
    if (type) expect(opening?.formula).toMatch(/\[.+\]/);
  });
});
