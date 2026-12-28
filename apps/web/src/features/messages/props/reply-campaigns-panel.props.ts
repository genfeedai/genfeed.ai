import type { SocialPlatform } from '@genfeedai/contracts/interfaces';
/** Draft state of the inline campaign form, before it becomes an API payload. */
export interface ReplyCampaignDraft {
  bodyTemplate: string;
  maxPerDay: string;
  maxPerHour: string;
  messageType: 'dm' | 'reply';
  minDelaySeconds: string;
  name: string;
  platform: SocialPlatform;
}
