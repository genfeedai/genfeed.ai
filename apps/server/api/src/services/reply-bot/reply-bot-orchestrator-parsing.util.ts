/**
 * Pure request/state parsing helpers for `ReplyBotOrchestratorService`.
 * Extracted from the service class (none of these touch `this`) to keep the
 * service file from growing past its runtime-complexity ratchet baseline.
 */

import type { BotActivityCreateInput } from '@api/collections/bot-activities/services/bot-activities.service';
import type { ReplyBotConfigDocument } from '@api/collections/reply-bot-configs/schemas/reply-bot-config.schema';
import type { ReplyBotPerson } from '@api/services/reply-bot/rate-limit.service';
import { requireBotOwnerUserId } from '@api/services/reply-bot/reply-bot-sender.util';
import type { ReplyCandidate } from '@api/services/reply-bot/reply-candidate-prefilter.service';
import { getReplyIntentPersona } from '@api/services/reply-bot/reply-intent.util';
import {
  BotActivitySkipReason,
  BotActivityStatus,
  ReplyBotType,
  ReplyLength,
  ReplyTone,
} from '@genfeedai/contracts';
import type { ReplyIntent } from '@genfeedai/contracts/interfaces';
import { readRecord } from '@genfeedai/utils/data/extract.util';

export function requiredString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`Reply bot action requires ${field}`);
  }
  return value;
}

export function numberValue(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

export function mergeReplyContext(
  botContext: string | undefined,
  candidateContext: string | undefined,
): string | undefined {
  return (
    [botContext, candidateContext].filter(Boolean).join('\n\n') || undefined
  );
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

export type SerializedReplyCandidate = Omit<ReplyCandidate, 'createdAt'> & {
  createdAt: string;
};
export type ReplyBotRequest = {
  botConfigId: string;
  credentialId: string;
  organizationId: string;
};
export type ReplyBotContentRequest = ReplyBotRequest & {
  content: SerializedReplyCandidate;
};
export type ReplyBotContentResult = {
  dmSent: boolean;
  error?: boolean;
  replySent: boolean;
  skipped: boolean;
};
export type ReplyBotContentState = ReplyBotContentRequest & {
  activityId?: string;
  /** Names the person's cooldown slot this run holds. */
  cooldownReservedAt?: string;
  dmDelayMs: number;
  dmItems: ReplyBotDmRequest[];
  dmText?: string;
  error?: string;
  intent?: ReplyIntent;
  /** Reply drafted for a person to post; nothing was sent to the platform. */
  isAwaitingApproval?: boolean;
  replyContentId?: string;
  replyContentUrl?: string;
  replySent: boolean;
  replyText?: string;
  /** The reply as stored in `SocialMessage`. */
  socialMessageId?: string;
  /** Why the reply was queued for a person instead of sent. */
  reviewNote?: string;
  skipReason?: BotActivitySkipReason;
  skipped: boolean;
  test?: boolean;
};
export type ReplyBotDmRequest = ReplyBotRequest & {
  activityId: string;
  dmText: string;
  recipientId: string;
  commentId?: string;
  replyContentId?: string;
  replyContentUrl?: string;
  replyText?: string;
};
export type ReplyBotDmState = ReplyBotDmRequest & {
  dmContentId?: string;
  error?: string;
  success: boolean;
};
export type ForEachResult<T> = {
  count: number;
  results: Array<{ index: number; result: T }>;
};

export function readBotRequest(value: unknown): ReplyBotRequest {
  const request = readRecord(value);
  return {
    botConfigId: requiredString(request.botConfigId, 'botConfigId'),
    credentialId: requiredString(request.credentialId, 'credentialId'),
    organizationId: requiredString(request.organizationId, 'organizationId'),
  };
}

export function readContentRequest(value: unknown): ReplyBotContentRequest {
  const request = readRecord(value);
  return {
    ...readBotRequest(request),
    content: request.content as SerializedReplyCandidate,
  };
}

export function readContentState(
  input: Record<string, unknown>,
): ReplyBotContentState {
  const state = readRecord(input.state);
  return (
    Object.keys(state).length > 0 ? state : input
  ) as ReplyBotContentState;
}

export function readDmRequest(value: unknown): ReplyBotDmRequest {
  const request = readRecord(value);
  const replyContentId = optionalString(request.replyContentId);
  const replyContentUrl = optionalString(request.replyContentUrl);
  const replyText = optionalString(request.replyText);
  return {
    ...readBotRequest(request),
    activityId: requiredString(request.activityId, 'activityId'),
    dmText: requiredString(request.dmText, 'dmText'),
    recipientId: requiredString(request.recipientId, 'recipientId'),
    commentId: optionalString(request.commentId),
    ...(replyContentId === undefined ? {} : { replyContentId }),
    ...(replyContentUrl === undefined ? {} : { replyContentUrl }),
    ...(replyText === undefined ? {} : { replyText }),
  };
}

export function readDmState(input: Record<string, unknown>): ReplyBotDmState {
  const state = readRecord(input.state);
  return (Object.keys(state).length > 0 ? state : input) as ReplyBotDmState;
}

export function readForEachResult<T>(value: unknown): ForEachResult<T> {
  const result = readRecord(value);
  return {
    count: numberValue(result.count),
    results: Array.isArray(result.results)
      ? (result.results as ForEachResult<T>['results'])
      : [],
  };
}

export function serializeCandidate(
  candidate: ReplyCandidate,
): SerializedReplyCandidate {
  // Candidates travel between actions as JSON documents, where an optional field
  // a monitor left unset must be absent rather than `undefined`.
  return JSON.parse(JSON.stringify(candidate)) as SerializedReplyCandidate;
}

export function deserializeCandidate(
  candidate: SerializedReplyCandidate,
): ReplyCandidate {
  return { ...candidate, createdAt: new Date(candidate.createdAt) };
}

/** Who the bot would answer, as the cooldown tells people apart. */
export function replyRecipient(
  request: Pick<ReplyBotContentRequest, 'content'>,
): ReplyBotPerson {
  return {
    handle: request.content.authorUsername,
    id: request.content.authorId,
  };
}

export function skippedContentState(
  request: ReplyBotContentRequest,
  skipReason: BotActivitySkipReason,
): ReplyBotContentState {
  return {
    ...request,
    dmDelayMs: 0,
    dmItems: [],
    replySent: false,
    skipReason,
    skipped: true,
  };
}

/** What people see of a comment the bot held back for now. */
export function rateLimitedActivity(
  request: ReplyBotContentRequest,
  botConfig: ReplyBotConfigDocument,
  reason: string | undefined,
): BotActivityCreateInput {
  return {
    replyBotConfigId: botConfig.id,
    botType: botConfig.type,
    ...(typeof botConfig.brandId === 'string'
      ? { brandId: botConfig.brandId }
      : {}),
    errorMessage: reason,
    organizationId: request.organizationId,
    skipReason: BotActivitySkipReason.RATE_LIMITED,
    status: BotActivityStatus.SKIPPED,
    triggerTweetAuthorId: request.content.authorId,
    triggerTweetAuthorUsername: request.content.authorUsername,
    triggerTweetId: request.content.id,
    triggerTweetText: request.content.text,
    userId: requireBotOwnerUserId(botConfig, request.botConfigId),
  };
}

export function matchesBotKeywords(
  text: string,
  filters: ReplyBotConfigDocument['filters'],
): boolean {
  const lowered = text.toLowerCase();
  const hasKeyword = (keyword: string) =>
    lowered.includes(keyword.toLowerCase());
  const isIncluded =
    !filters?.includeKeywords?.length ||
    filters.includeKeywords.some(hasKeyword);
  return isIncluded && !filters?.excludeKeywords?.some(hasKeyword);
}

export function dmInstructionsFor(
  botConfig: ReplyBotConfigDocument,
): string | undefined {
  const { ctaLink, customInstructions, offer } = botConfig.dmConfig ?? {};
  return (
    [
      customInstructions,
      offer ? `The offer: ${offer}` : '',
      ctaLink ? `Include this link: ${ctaLink}` : '',
    ]
      .filter(Boolean)
      .join('\n') || undefined
  );
}

/** The DM to schedule after a handled comment, if the bot wrote one. */
export function dmItemsFor(state: ReplyBotContentState): ReplyBotDmRequest[] {
  if (!state.dmText || !state.activityId) return state.dmItems;
  return [
    {
      activityId: state.activityId,
      botConfigId: state.botConfigId,
      credentialId: state.credentialId,
      dmText: state.dmText,
      organizationId: state.organizationId,
      recipientId: state.content.authorId,
      ...(state.content.parentContentId || state.content.inReplyToId
        ? { commentId: state.content.id }
        : {}),
      ...(state.replyContentId ? { replyContentId: state.replyContentId } : {}),
      ...(state.replyContentUrl
        ? { replyContentUrl: state.replyContentUrl }
        : {}),
      ...(state.replyText ? { replyText: state.replyText } : {}),
    },
  ];
}

const OWN_POST_TONES: Partial<Record<ReplyIntent, ReplyTone>> = {
  question: ReplyTone.INFORMATIVE,
  thanks: ReplyTone.FRIENDLY,
  troll: ReplyTone.HUMOROUS,
};

/**
 * How a bot writes its reply: its own instructions, plus the intent's persona
 * and tone when it answers a comment on its owner's own post.
 */
export function replyStyleFor(
  botConfig: ReplyBotConfigDocument,
  intent: ReplyIntent,
): { customInstructions: string; length: ReplyLength; tone: ReplyTone } {
  const isOwnPost = botConfig.type === ReplyBotType.COMMENT_RESPONDER;
  const persona = getReplyIntentPersona(intent);
  return {
    customInstructions: [
      botConfig.replyInstructions,
      ...(isOwnPost
        ? [persona.instructions, `Tone: ${persona.toneHint}.`]
        : []),
    ]
      .filter(Boolean)
      .join(' '),
    length:
      isOwnPost && (intent === 'thanks' || intent === 'troll')
        ? ReplyLength.SHORT
        : (botConfig.replyLength as ReplyLength) || ReplyLength.MEDIUM,
    tone: isOwnPost
      ? (OWN_POST_TONES[intent] ?? ReplyTone.ENGAGING)
      : (botConfig.replyTone as ReplyTone) || ReplyTone.FRIENDLY,
  };
}
