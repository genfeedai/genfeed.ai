import { CredentialPlatform } from '@genfeedai/contracts';
import type { IBotResponse } from '@genfeedai/contracts/interfaces';

const PLATFORM_LABELS: Partial<Record<CredentialPlatform, string>> = {
  [CredentialPlatform.DISCORD]: 'Discord',
  [CredentialPlatform.SLACK]: 'Slack',
  [CredentialPlatform.TELEGRAM]: 'Telegram',
  [CredentialPlatform.WHATSAPP]: 'WhatsApp',
};

/** Whoever opens the link may connect this chat account: show no one else. */
export function buildBotConnectResponse(
  platform: CredentialPlatform,
  url: string,
): IBotResponse & Required<Pick<IBotResponse, 'link' | 'message'>> {
  return {
    isPrivate: true,
    link: { label: 'Connect to Genfeed', url },
    message: `Connect your ${PLATFORM_LABELS[platform] ?? 'chat'} account to Genfeed to continue. The link works once, for 10 minutes. Do not share it.`,
    type: 'text',
  };
}
