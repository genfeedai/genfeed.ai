import type {
  BotCommandType,
  BotInteractionType,
  BotResponseType,
  CredentialPlatform,
} from '../..';

/**
 * Normalized message from any bot platform
 */
export interface IBotMessage {
  platform: CredentialPlatform;
  /** Unique across the whole chat app. Slack's is `team:user`. */
  platformUserId: string;
  /** The name the chat app shows for the sender. Display only. */
  platformUserLabel?: string;
  chatId: string;
  command: BotCommandType;
  prompt?: string;
  brandName?: string;
  /** Code from a Genfeed settings QR code, carried by the chat app. */
  linkCode?: string;
  /** True when a reply in this chat would be read by other people. */
  isSharedChat?: boolean;
  interactionId?: string;
  interactionToken?: string;
  applicationId?: string;
  rawPayload?: unknown;
}

/** A button that opens a page outside the chat */
export interface IBotReplyLink {
  label: string;
  url: string;
}

/** How a text reply is shown in the chat */
export interface IBotReplyOptions {
  /** Show the reply to the sender only, where the chat app can do that. */
  isPrivate?: boolean;
  link?: IBotReplyLink;
}

/**
 * Response to send back to the bot platform
 */
export interface IBotResponse extends IBotReplyOptions {
  type: 'text' | 'media' | 'error' | 'deferred';
  message?: string;
  mediaUrl?: string;
  mediaType?: 'image' | 'video';
}

/**
 * Platform adapter interface - each platform implements this
 */
export interface IBotPlatformAdapter {
  platform: CredentialPlatform;

  /**
   * Validate the request signature/authenticity
   */
  validateSignature(
    body: Buffer | string,
    signature: string,
    timestamp?: string,
  ): boolean | Promise<boolean>;

  /**
   * Parse platform-specific request into normalized BotMessage
   * Returns null if not a command interaction
   */
  parseMessage(body: unknown): IBotMessage | null | Promise<IBotMessage | null>;

  /**
   * Get the interaction type for immediate response handling
   */
  getInteractionType(body: unknown): BotInteractionType | null;

  /**
   * Build immediate response payload (for Discord interaction ACK)
   */
  buildImmediateResponse(
    type: BotResponseType,
    message?: string,
    options?: IBotReplyOptions,
  ): Record<string, unknown>;

  /**
   * Send a follow-up text message
   */
  sendFollowupMessage(
    applicationId: string,
    interactionToken: string,
    message: string,
    link?: IBotReplyLink,
  ): Promise<void>;

  /**
   * Send media (image/video) as a follow-up. `url` is a short-lived grant:
   * an adapter may fetch or upload it while posting but must not link it from
   * a message; `viewUrl` is the durable page to link instead.
   */
  sendFollowupMedia(
    applicationId: string,
    interactionToken: string,
    url: string,
    type: 'image' | 'video',
    caption?: string,
    viewUrl?: string,
  ): Promise<void>;
}

/**
 * The Genfeed account behind a verified chat link
 */
export interface IBotResolvedUser {
  userId: string;
  organizationId: string;
  brandId: string;
}

/**
 * Bot generation callback context stored for async completion
 */
export interface IBotCallbackContext {
  platform: CredentialPlatform;
  applicationId: string;
  interactionToken: string;
  chatId: string;
  ingredientId?: string;
}
