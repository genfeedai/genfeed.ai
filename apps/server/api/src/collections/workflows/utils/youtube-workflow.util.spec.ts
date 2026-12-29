import { isYoutubeWorkflow } from '@api/collections/workflows/utils/youtube-workflow.util';
import { describe, expect, it } from 'vitest';

describe('isYoutubeWorkflow', () => {
  it.each([
    ['a step on YouTube', { platform: 'youtube' }],
    ['a list of channels with YouTube', { platforms: ['tiktok', 'YOUTUBE'] }],
    [
      'nested parameters',
      { parameters: { targets: [{ platform: 'youtube' }] } },
    ],
  ])('recognizes %s', (_name, config) => {
    expect(isYoutubeWorkflow({ nodes: [{}, { config }] })).toBe(true);
  });

  it.each([
    ['no configuration', undefined],
    ['another channel', { platform: 'tiktok', platforms: ['instagram'] }],
    ['copy that mentions YouTube', { prompt: 'Compare with youtube' }],
  ])('leaves %s alone', (_name, config) => {
    expect(isYoutubeWorkflow({ nodes: [{ config }] })).toBe(false);
  });
});
