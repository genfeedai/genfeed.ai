import type { SocialReplyNotice } from '@/features/workflows/utils/social-reply-notices.types';

const LINK_PATTERN = /https?:\/\/|www\.[^\s.]+\./i;
const REPLY_ACTION_IDS = new Set(['postReply', 'sendDm']);

/**
 * What a member should know before a reply step posts on their behalf. A
 * link in a YouTube reply can sit in "held for review" in YouTube Studio, and
 * an Instagram comment never makes a link clickable: the link belongs in a
 * Send DM step, which Instagram delivers as a private reply.
 */
export function getSocialReplyNotices(
  actionId: string,
  parameters: Record<string, unknown>,
): SocialReplyNotice[] {
  if (!REPLY_ACTION_IDS.has(actionId)) return [];

  const notices: SocialReplyNotice[] = [
    { key: 'namePlaceholder', variant: 'note' },
  ];
  const text = typeof parameters.text === 'string' ? parameters.text : '';
  if (actionId !== 'postReply' || !LINK_PATTERN.test(text)) return notices;

  if (parameters.platform === 'youtube') {
    notices.push({ key: 'youtubeLinkHeld', variant: 'warning' });
  }
  if (parameters.platform === 'instagram') {
    notices.push({ key: 'instagramLinkNotClickable', variant: 'warning' });
  }
  return notices;
}
