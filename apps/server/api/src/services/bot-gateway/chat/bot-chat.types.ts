import type {
  BotAccountOwner,
  BotChatIdentity,
  ResolvedBotAccountLink,
} from '@api/services/bot-account-links/interfaces/bot-account-link.interface';
import type { CredentialPlatform } from '@genfeedai/contracts';
import type { IBotReplyLink } from '@genfeedai/contracts/interfaces';

/**
 * A private chat with the bot. The person's id in the chat app is also the
 * address the bot answers to, so one id serves both.
 */
export interface BotChatMessage extends BotChatIdentity {
  messageId: string;
  /** Empty when the message carries no text, such as a voice note. */
  text: string;
}

/** A press on a button under one of the bot's own messages */
export interface BotChatPress {
  data: string;
  /** The message that carried the button, when the chat app still names it. */
  messageId?: string;
  platform: CredentialPlatform;
  pressId: string;
  remoteUserId: string;
}

export interface BotChatButton {
  data: string;
  label: string;
}

export interface BotChatTextOptions {
  buttons?: BotChatButton[];
  link?: IBotReplyLink;
}

export interface BotChatNotice {
  /**
   * Nothing else tells the person this. An app that cannot show a notice on the
   * button itself writes it as a message then, and leaves every other one out.
   */
  isOnlyReply: boolean;
  text: string;
}

/** One chat app, as far as the agent conversation needs it */
export interface BotChatTransport {
  readonly platform: CredentialPlatform;
  acknowledgePress(press: BotChatPress, notice?: BotChatNotice): Promise<void>;
  removeButtons(press: BotChatPress): Promise<void>;
  sendMedia(
    remoteUserId: string,
    media: { caption?: string; kind: 'photo' | 'video'; url: string },
  ): Promise<void>;
  sendText(
    remoteUserId: string,
    text: string,
    options?: BotChatTextOptions,
  ): Promise<void>;
  /** `inboundId` is the message or press being answered. */
  showTyping(remoteUserId: string, inboundId: string): Promise<void>;
}

/** What one button does, kept on the server: the chat only carries a token */
export type BotChatCardAction =
  | {
      action: string;
      kind: 'ui_action';
      label: string;
      payload: Record<string, unknown>;
    }
  | {
      kind: 'answer';
      label: string;
      optionId: string;
      requestId: string;
      /** The option's whole label, which is what the answer is checked by. */
      text: string;
    };

/** What a person answers to a question of the agent */
export interface BotChatAnswer {
  answer: string;
  contextVersion: number;
  /** Set when they pressed an option instead of writing. */
  optionId?: string;
  requestId: string;
  threadId: string;
}

/** One agent card, written out for a chat */
export interface BotChatCard {
  actions: BotChatCardAction[];
  /** A finished asset the card shows, sent as the file itself. */
  mediaId?: string;
  text: string;
  /** After this moment the buttons no longer act. */
  validUntil?: string;
}

/** The buttons of one sent message, waiting for a press */
export interface BotChatPendingCard extends BotAccountOwner {
  actions: BotChatCardAction[];
  contextVersion: number;
  linkId: string;
  threadId: string;
  validUntil?: string;
}

export interface BotChatThread {
  contextVersion: number;
}

/** Where a run that started in a chat answers */
export interface BotChatAddress {
  platform: CredentialPlatform;
  remoteUserId: string;
}

/** The chat a run was started from, with the account that started it. */
export interface BotChatRun {
  link: ResolvedBotAccountLink;
  remoteUserId: string;
  threadId?: string;
  transport: BotChatTransport;
}
