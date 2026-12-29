import {
  getSocialCardUrl,
  metadata,
} from '@helpers/media/metadata/metadata.helper';
import { describe, expect, it } from 'vitest';

describe('metadata', () => {
  it('has a non-empty name', () => {
    expect(typeof metadata.name).toBe('string');
    expect(metadata.name.length).toBeGreaterThan(0);
  });

  it('has a valid url string', () => {
    expect(metadata.url).toMatch(/^https?:\/\//);
  });

  it('has a non-empty description', () => {
    expect(typeof metadata.description).toBe('string');
    expect(metadata.description.length).toBeGreaterThan(0);
  });

  it('has a keywords array with at least one entry', () => {
    expect(Array.isArray(metadata.keywords)).toBe(true);
    expect(metadata.keywords.length).toBeGreaterThan(0);
  });

  it('shares the composed website card across consumers with different bases', () => {
    expect(metadata.cards.default).toBe('https://genfeed.ai/og?v=giants-1');
  });

  it('versions dedicated cards with the default card', () => {
    expect(getSocialCardUrl('home')).toBe(
      'https://genfeed.ai/og/home?v=giants-1',
    );
  });
});
