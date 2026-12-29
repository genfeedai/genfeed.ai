import { findActionInputViolation } from '@api/collections/workflows/utils/action-input-violation.util';
import { nameWritingRulesContentType } from '@api/services/agent-orchestrator/tools/agent-writing-rules-content-type.util';
import { describe, expect, it } from 'vitest';

describe('nameWritingRulesContentType', () => {
  it.each([
    ['video', { contentType: 'video-script', platform: 'tiktok' }],
    ['reel', { contentType: 'video-script', platform: 'tiktok' }],
    ['social_post', { contentType: 'post', platform: 'tiktok' }],
    ['caption', { contentType: 'post', platform: 'tiktok' }],
    ['image', { platform: 'tiktok' }],
  ])(
    'reads %s as the copy it needs, inside the contract',
    (contentType, expected) => {
      const sent = { contentType, platform: 'tiktok' };
      expect(findActionInputViolation('get_brand_context', sent)).toBeDefined();

      const parameters = nameWritingRulesContentType('get_brand_context', sent);

      expect(parameters).toEqual(expected);
      expect(
        findActionInputViolation('get_brand_context', parameters),
      ).toBeUndefined();
    },
  );

  it.each([
    ['get_brand_context', 'article'],
    ['get_brand_context', 'song'],
    ['generate_content', 'video'],
  ])('leaves %s with %s alone', (tool, contentType) => {
    const parameters = { contentType };
    expect(nameWritingRulesContentType(tool, parameters)).toBe(parameters);
  });
});
