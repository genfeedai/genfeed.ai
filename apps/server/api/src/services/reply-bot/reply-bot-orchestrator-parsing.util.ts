/**
 * Pure request/state parsing helpers for `ReplyBotOrchestratorService`.
 * Extracted from the service class (none of these touch `this`) to keep the
 * service file from growing past its runtime-complexity ratchet baseline.
 */

import type { ReplyBotConfigDocument } from '@api/collections/reply-bot-configs/schemas/reply-bot-config.schema';
import type { ReplyCandidate } from '@api/services/reply-bot/reply-candidate-prefilter.service';
import { getReplyIntentPersona } from '@api/services/reply-bot/reply-intent.util';
import {
  type BotActivitySkipReason,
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
