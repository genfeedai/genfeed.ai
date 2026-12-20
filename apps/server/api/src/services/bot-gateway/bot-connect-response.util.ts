import {
  type CredentialPlatform,
  formatChatAppLabel,
} from '@genfeedai/contracts';
import type { IBotResponse } from '@genfeedai/contracts/interfaces';

/** Whoever opens the link may connect this chat account: show no one else. */
export function buildBotConnectResponse(
  platform: CredentialPlatform,
  url: string,
): IBotResponse & Required<Pick<IBotResponse, 'link' | 'message'>> {
  return {
    isPrivate: true,
    link: { label: 'Connect to Genfeed', url },
    message: `Connect your ${formatChatAppLabel(platform) ?? 'chat'} account to Genfeed to continue. The link works once, for 10 minutes. Do not share it.`,
    type: 'text',
  };
}
