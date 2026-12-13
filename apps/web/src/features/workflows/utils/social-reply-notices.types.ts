/** Keys under `pages.workflows.actionInspector.notices`. */
export type SocialReplyNoticeKey =
  | 'instagramLinkNotClickable'
  | 'namePlaceholder'
  | 'youtubeLinkHeld';

export interface SocialReplyNotice {
  key: SocialReplyNoticeKey;
  variant: 'note' | 'warning';
}
