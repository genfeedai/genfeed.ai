import type { CredentialPlatform } from '@genfeedai/contracts';

/** The person writing in the chat app, as its signed webhook named them */
export interface BotChatIdentity {
  platform: CredentialPlatform;
  /** Unique across the whole chat app. Slack's is `team:user`. */
  remoteUserId: string;
  remoteLabel?: string;
}

/** The signed-in person a link belongs to */
export interface BotAccountOwner {
  organizationId: string;
  userId: string;
}

/** The account one verified chat identity acts for */
export interface ResolvedBotAccountLink extends BotAccountOwner {
  linkId: string;
  /** The brand picked in the chat, else the one open in the person's Genfeed. */
  brandId: string;
  /** The conversation the chat continues; none means the next message opens one. */
  threadId?: string;
}

/** What a chat works on from now on */
export interface BotChatConversation {
  /** null leaves the current conversation; the next message opens a new one. */
  threadId: string | null;
  brandId?: string;
}

/** A brand the linked person may work in */
export interface LinkedAccountBrand {
  id: string;
  label: string;
}

/** What a one-time code stands for while it waits */
export interface BotLinkChallenge {
  platform: CredentialPlatform;
  /** Set when the code was issued in Genfeed: only this person may use it. */
  issuer?: BotAccountOwner;
  /** Set when the chat issued the code, or once a chat has answered it. */
  sender?: Pick<BotChatIdentity, 'remoteUserId' | 'remoteLabel'>;
  expiresAt: string;
}

export type BotLinkClaimResult =
  | { status: 'claimed'; organizationLabel: string }
  | { status: 'expired' }
  | { status: 'connected-elsewhere' };
