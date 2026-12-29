import type { ModelScanReport } from '../models/model-scan-report.interface';

/**
 * Channel message payloads the notifications service renders. Messages are
 * recorded in the durable outbox by the activity recording API (#5197) and
 * handed to the notifications service by the delivery worker.
 */

export type INotificationPayloadTypes =
  | ITelegramMessagePayload
  | IEmailPayload
  | IDiscordCardPayload
  | IStreakNotificationPayload
  | IArticleNotificationPayload
  | IPostPublishedNotificationPayload
  | IVercelNotificationPayload
  | IUserCreatedPayload
  | IIngredientNotificationPayload
  | ModelScanReport
  | IReviewGatePendingEmailPayload
  | ILowCreditsAlertPayload
  | IRevenueNotificationPayload
  | IBillingEventNotificationPayload;

/** Channels a rendered message is delivered on through the outbox (#5197). */
export const CHANNEL_MESSAGE_TYPES = [
  'discord',
  'email',
  'slack',
  'telegram',
] as const;
export type ChannelMessageType = (typeof CHANNEL_MESSAGE_TYPES)[number];

/** A rendered channel message: the notifications service's render vocabulary. */
export interface IChannelMessage {
  type: ChannelMessageType;
  action: string;
  payload: INotificationPayloadTypes;
}

/** Internal request from the delivery worker to the notifications service. */
export interface IChannelDeliveryRequest {
  idempotencyKey: string;
  /** Email address, chat or channel id; null for the operator's channel. */
  destination: string | null;
  message: IChannelMessage;
}

/**
 * `delivered` once the provider accepted the message; `skipped` when the
 * channel is not configured on this deployment (for example no operator
 * Discord). Provider failures are HTTP errors with `{ message, retryable }`.
 */
export type IChannelDeliveryResponse =
  | { status: 'delivered'; messageId: string }
  | { status: 'skipped'; reason: string };

export interface ITelegramMessagePayload {
  chatId: string;
  message: string;
  options?: ITelegramMessageOptions;
}

export interface ITelegramMessageOptions {
  parse_mode?: 'HTML' | 'Markdown' | 'MarkdownV2';
  disable_web_page_preview?: boolean;
  disable_notification?: boolean;
  reply_to_message_id?: number;
}

export interface IEmailPayload {
  to: string;
  subject: string;
  html: string;
  from?: string;
}

export interface IEmailDeliveryRequest extends IEmailPayload {
  /** One inline JPEG for a single message. Raw base64 only, never a remote path. */
  attachments?: [
    {
      content: string;
      contentId: string;
      contentType: 'image/jpeg';
      filename: string;
    },
  ];
  /**
   * Display name for the configured sending address, so a newsletter arrives
   * from "Brand" on the shared Genfeed domain. Ignored when `from` is set.
   */
  fromName?: string;
  /** Extra MIME headers, e.g. `List-Unsubscribe` for newsletters. */
  headers?: Record<string, string>;
  idempotencyKey?: string;
  replyTo?: string;
  text?: string;
}

/** Batch bodies can exceed the default JSON parser's 100 KB limit. */
export const EMAIL_BATCH_CONTENT_TYPE =
  'application/vnd.genfeed.email-batch+json';
export const EMAIL_BATCH_LIMIT = 100;

export interface IEmailBatchDeliveryRequest {
  idempotencyKey: string;
  messages: Omit<IEmailDeliveryRequest, 'idempotencyKey' | 'attachments'>[];
}

export type EmailBatchDeliveryResult =
  | IEmailDeliveryResponse
  | IEmailDeliveryErrorResponse;

export interface IEmailBatchDeliveryResponse {
  /** Exactly one result per input message, in request order. */
  results: EmailBatchDeliveryResult[];
}

export interface IEmailDeliveryResponse {
  emailId: string;
}

/**
 * Whether the notifications service has an email provider (`RESEND_API_KEY`).
 * Only that service holds the key, so the API asks rather than reading env.
 */
export interface IEmailDeliveryStatusResponse {
  isConfigured: boolean;
}

export interface IEmailDeliveryErrorResponse {
  message: string;
  retryable: boolean;
}

/** Single Expo push message with privacy-safe title, body and opaque routing data (#6313). */
export interface IPushDeliveryMessage {
  to: string;
  title: string;
  body: string;
  data?: Record<string, string>;
  sound?: string;
  /** Unread count shown on the app icon (iOS). */
  badge?: number;
}

export interface IPushDeliveryRequest {
  idempotencyKey?: string;
  messages: IPushDeliveryMessage[];
}

export interface IPushDeliveryResponse {
  deliveredCount: number;
  invalidTokens: string[];
  /** False when the server has no Apple push key, so nothing was sent. */
  isConfigured: boolean;
  /** Apple's id for each delivered message. */
  messageIds: string[];
}

export interface IReviewGatePendingEmailPayload {
  to: string;
  workflowId: string;
  workflowLabel: string;
  executionId: string;
  nodeId: string;
  reviewUrl?: string;
  captionPreview?: string;
  organizationId?: string;
  userId?: string;
}

export interface IDiscordCardPayload {
  card: IDiscordEmbed;
  /** Copyable prompt for an operator's coding agent, shown in a code block. */
  prompt?: string;
}

/** Operator streak card: names the organization and user it is about. */
export interface IStreakNotificationPayload extends IDiscordCardPayload {
  organizationId: string;
  organizationLabel?: string;
  userId: string;
  userLabel?: string;
}

export interface IDiscordEmbed {
  title?: string;
  description?: string;
  url?: string;
  color?: number;
  fields?: IDiscordEmbedField[];
  thumbnail?: { url: string };
  image?: { url: string };
  footer?: { text: string; icon_url?: string };
  timestamp?: string;
}

export interface IDiscordEmbedField {
  name: string;
  value: string;
  inline?: boolean;
}

/** The one shape every operator Discord card is built from. */
export interface IOperatorCardInput {
  title: string;
  /** One line saying what happened. */
  summary?: string;
  color: number;
  fields?: IDiscordEmbedField[];
  /** The single link button under the card, and the title link. */
  action?: { label: string; url: string };
  /**
   * Copyable prompt for an operator's coding agent, rendered as a fenced code
   * block in the card description so Discord shows its native one-click copy
   * icon.
   */
  prompt?: string;
  footer?: string;
  thumbnailUrl?: string;
  imageUrl?: string;
}

export interface IArticleNotificationPayload {
  label: string;
  slug: string;
  summary?: string;
  category?: string;
  publicUrl?: string;
}

/** Operator alert for a social post a provider confirmed live. */
export interface IPostPublishedNotificationPayload {
  postId: string;
  /** `CredentialPlatform` value, e.g. `instagram`. */
  platform: string;
  /** Handle of the connected account the post went out on, e.g. `@genfeedai`. */
  accountHandle?: string;
  /** Caption as plain text, cut to a preview. */
  caption?: string;
  brandLabel?: string;
  organizationLabel?: string;
  /** The live post on the platform; the card links to it. */
  url?: string;
  /**
   * Still of the post's first image, or the cover of its first video. Must
   * load without a session: Discord fetches it when the card is sent.
   */
  imageUrl?: string;
}

export interface IVercelNotificationPayload {
  embed: IDiscordEmbed;
}

export interface IUserCreatedPayload {
  id: string;
  email?: string;
  /** Full display name; wins over `firstName` and `lastName`. */
  name?: string;
  /** The workspace created for the user, shown instead of its id. */
  organizationLabel?: string;
  /** Approximate signup location, "City, Region, Country". */
  location?: string;
  firstName?: string;
  lastName?: string;
  avatar?: string;
  isInvited?: boolean;
}

export interface IIngredientNotificationPayload {
  category: string;
  cdnUrl: string;
  ingredient: IIngredientNotificationData;
  storyboard?: IStoryboardNotificationContext;
}

/** The storyboard a generated still belongs to; its Discord posts share a thread. */
export interface IStoryboardNotificationContext {
  runId: string;
  title: string;
  /** Path of the storyboard layout in the app, without the app origin. */
  layoutPath?: string;
}

/** Who a generation ran for, so the operator feed can tell accounts apart. */
export interface IIngredientNotificationOwner {
  /** Credits left in the organization wallet after the generation. */
  creditBalance?: number;
  organizationId?: string;
  organizationLabel?: string;
  /** Scopes the app link to the organization the asset lives in. */
  organizationSlug?: string;
  userEmail?: string;
  /** Opens the user's admin profile from the card. */
  userId?: string;
  userName?: string;
}

export interface IIngredientNotificationBrand {
  id?: string;
  label?: string;
  slug?: string;
}

export interface IIngredientNotificationData {
  id: string;
  brand?: IIngredientNotificationBrand;
  owner?: IIngredientNotificationOwner;
  label?: string;
  metadata?: {
    duration?: number;
    externalProvider?: string;
    height?: number;
    model?: string;
    width?: number;
  };
  prompt?: { original?: string };
  type?: string;
  status?: string;
  thumbnailUrl?: string;
  [key: string]: unknown;
}

export interface ILowCreditsAlertPayload {
  organizationId: string;
  /** Shown instead of the id when known. */
  organizationLabel?: string;
  balance: number;
}

/** Operator alert for a completed Stripe checkout or paid invoice. */
export interface IRevenueNotificationPayload {
  organizationId: string;
  /** Shown instead of the id when known. */
  organizationLabel?: string;
  /** `BillingRevenueSource` value, e.g. `subscription_invoice`. */
  source: string;
  /** Human-readable plan/product name when known, e.g. `Scale`. */
  planLabel?: string;
  amountMinor: number;
  currency: string;
  userId?: string | null;
}

/** Subscription and payment events the operator Discord billing channel announces. */
export const BILLING_EVENT_KINDS = [
  'subscription_created',
  'subscription_canceled',
  'payment_failed',
  'refund',
  'dispute',
] as const;
export type BillingEventKind = (typeof BILLING_EVENT_KINDS)[number];

export interface IBillingEventNotificationPayload {
  kind: BillingEventKind;
  organizationId: string;
  /** Shown instead of the id when known. */
  organizationLabel?: string;
  /** Product tier, e.g. `Scale`, when known. */
  planLabel?: string;
  /** Minor currency units: what failed, was refunded or was disputed. */
  amountMinor?: number;
  currency?: string;
  /** Failed payments: which Stripe attempt this was. */
  attemptCount?: number;
}
