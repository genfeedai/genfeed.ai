import { describe, expect, it } from 'vitest';
import { getSocialReplyNotices } from '@/features/workflows/utils/social-reply-notices';

function keys(actionId: string, parameters: Record<string, unknown>) {
  return getSocialReplyNotices(actionId, parameters).map(
    (notice) => notice.key,
  );
}

describe('getSocialReplyNotices', () => {
  it('says nothing for steps that do not reply', () => {
    expect(keys('generateImage', { text: 'https://genfeed.ai' })).toEqual([]);
  });

  it('offers the {{name}} placeholder on reply and DM steps', () => {
    expect(keys('postReply', { platform: 'x' })).toEqual(['namePlaceholder']);
    expect(keys('sendDm', { platform: 'instagram' })).toEqual([
      'namePlaceholder',
    ]);
  });

  it('warns that YouTube may hold a reply that carries a link', () => {
    expect(
      keys('postReply', {
        platform: 'youtube',
        text: 'Here you go: https://genfeed.ai/guide',
      }),
    ).toEqual(['namePlaceholder', 'youtubeLinkHeld']);
    expect(
      keys('postReply', { platform: 'youtube', text: 'see www.genfeed.ai' }),
    ).toEqual(['namePlaceholder', 'youtubeLinkHeld']);
  });

  it('warns that an Instagram comment link is not clickable', () => {
    expect(
      keys('postReply', {
        platform: 'instagram',
        text: 'Grab it at https://genfeed.ai',
      }),
    ).toEqual(['namePlaceholder', 'instagramLinkNotClickable']);
  });

  it('does not warn without a link, on other platforms, or in a DM', () => {
    expect(
      keys('postReply', { platform: 'youtube', text: 'Thanks, {{name}}!' }),
    ).toEqual(['namePlaceholder']);
    expect(
      keys('postReply', { platform: 'linkedin', text: 'https://genfeed.ai' }),
    ).toEqual(['namePlaceholder']);
    expect(
      keys('sendDm', { platform: 'instagram', text: 'https://genfeed.ai' }),
    ).toEqual(['namePlaceholder']);
  });
});
