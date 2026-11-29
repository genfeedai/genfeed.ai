import { describe, expect, it } from 'vitest';
import { readableTextColor } from './event-contrast';

describe('readableTextColor', () => {
  it.each([
    ['#E1306C', '#ffffff'],
    ['#0A66C2', '#ffffff'],
    ['#FF0000', '#ffffff'],
    ['#000000', '#ffffff'],
  ])('uses white text on the dark color %s', (color, expected) => {
    expect(readableTextColor(color)).toBe(expected);
  });

  it.each([
    ['#FCD34D', '#0a0a0a'],
    ['#ffffff', '#0a0a0a'],
    ['FFFFFF', '#0a0a0a'],
  ])('uses near-black text on the light color %s', (color, expected) => {
    expect(readableTextColor(color)).toBe(expected);
  });

  it('falls back to white for a color that is not a six digit hex', () => {
    expect(readableTextColor('hsl(10 20% 30%)')).toBe('#ffffff');
    expect(readableTextColor('#fff')).toBe('#ffffff');
  });
});
