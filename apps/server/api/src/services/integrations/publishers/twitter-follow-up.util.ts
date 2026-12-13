import type { FollowUpPublishContext } from '@api/services/integrations/publishers/interfaces/publisher.interface';
import type { TwitterService } from '@api/services/integrations/twitter/services/twitter.service';
import {
  describeTwitterPublishError,
  isTwitterPostNotFound,
  isTwitterScopeOrTierError,
} from '@api/services/integrations/twitter/utils/twitter-api-error.util';
import {
  PostFollowUpAction,
  X_QUOTE_REFUSED_CODE,
  X_QUOTED_POST_UNAVAILABLE_CODE,
} from '@genfeedai/contracts/api-types/contracts';
import { traced } from '@libs/tracing/traced';

const MENTION_REQUIRED = /\bmentioned\b/i;
const AUTHOR_REQUIRED = /\bauthor\b/i;

export function describeQuoteRefusal(error: unknown): string {
  const reason = describeTwitterPublishError(error);
  if (MENTION_REQUIRED.test(reason) && AUTHOR_REQUIRED.test(reason)) {
    return 'X refused this quote. Choose a post that mentions the connected account or was written by it.';
  }
  return `X refused this quote post. X documents quote posts as available only on Enterprise API plans. X said: ${reason}`;
}

export const X_FOLLOW_UP_ACTIONS = [
  PostFollowUpAction.REPOST,
  PostFollowUpAction.QUOTE,
] as const;

class UnsupportedXFollowUpError extends Error {
  constructor(action: string) {
    super(`X does not take a ${action} follow-up`);
  }
}

interface XFollowUpSent {
  externalId: string;
  /** A repost has no post of its own: the receipt is the reposted post. */
  isRepost: boolean;
}

/**
 * Sends an X repost or quote of a live post. Resolves with `null` when X took
 * a quote but returned no id, so its outcome is unknown and must not be retried.
 */
export const sendXFollowUp = traced(
  'sendXFollowUp',
  async (
    twitter: TwitterService,
    context: FollowUpPublishContext,
    credentialId: string,
  ): Promise<XFollowUpSent | null> => {
    const { action, brandId, commentary, organizationId, source } = context;
    if (action === PostFollowUpAction.REPOST) {
      await twitter.repostTweet(
        organizationId,
        brandId,
        source.externalId,
        credentialId,
      );
      return { externalId: source.externalId, isRepost: true };
    }
    if (action !== PostFollowUpAction.QUOTE) {
      throw new UnsupportedXFollowUpError(action);
    }
    const tweetId = await twitter.quoteTweet(
      organizationId,
      brandId,
      commentary,
      source.externalId,
      context.settings,
      credentialId,
    );
    return tweetId ? { externalId: tweetId, isRepost: false } : null;
  },
);

/** Why X refused a follow-up, when the reason is the follow-up itself. */
export function describeXFollowUpRefusal(
  error: unknown,
  action: PostFollowUpAction,
  sourceExternalId: string,
): { code: string; message: string } | null {
  if (error instanceof UnsupportedXFollowUpError) {
    return { code: 'follow_up_action_unsupported', message: error.message };
  }
  if (action === PostFollowUpAction.QUOTE && isTwitterScopeOrTierError(error)) {
    return {
      code: X_QUOTE_REFUSED_CODE,
      message: describeQuoteRefusal(error),
    };
  }
  if (isTwitterPostNotFound(error)) {
    return {
      code: X_QUOTED_POST_UNAVAILABLE_CODE,
      message: `The X post ${sourceExternalId} no longer exists (it may have been deleted), so the ${action} was not published.`,
    };
  }
  return null;
}
