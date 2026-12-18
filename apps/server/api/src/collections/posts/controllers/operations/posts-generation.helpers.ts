import type { TextDispatch } from '@api/collections/posts/services/text-dispatch.types';
import type { CreditsGuardRequest } from '@api/helpers/guards/credits/credits.guard';
import { isTwitterPlatform } from '@genfeedai/contracts';
import { HttpException, HttpStatus } from '@nestjs/common';
import type { Request } from 'express';

export function isAccountThreadFormat(format: string | undefined): boolean {
  return format === 'thread';
}

// #5375: the guard-resolved BYOK key is read from creditsConfig, never
// re-resolved here, so the credit decision and dispatch key can't disagree.
export function resolveByokApiKeyOverride(
  request: Request,
): string | undefined {
  return (request as CreditsGuardRequest).creditsConfig?.byokApiKeyOverride;
}

/** The model the guard priced and the key it runs on; a route dispatches both. */
export function resolveTextDispatch(request: Request): TextDispatch {
  const { creditsConfig } = request as CreditsGuardRequest;
  if (!creditsConfig?.modelKey) {
    throw new Error('Text generation reached its route without a priced model');
  }
  return {
    byokApiKey: creditsConfig.byokApiKeyOverride,
    modelKey: creditsConfig.modelKey,
  };
}

const MAX_RECEIPTED_THREAD_POSTS = 9;

export function invalidThreadCountMessage(
  count: number,
): { detail: string; title: string } | undefined {
  if (count < 2) {
    return {
      detail: 'Thread generation requires at least two posts',
      title: 'Invalid thread count',
    };
  }

  // A receipt binds the whole thread, and one artifact holds at most nine posts.
  if (count > MAX_RECEIPTED_THREAD_POSTS) {
    return {
      detail: `Thread generation supports at most ${MAX_RECEIPTED_THREAD_POSTS} posts`,
      title: 'Invalid thread count',
    };
  }

  return undefined;
}

export function createPostsGenerationHttpException(
  detail: string,
  title: string,
  status: HttpStatus,
  cause?: unknown,
): HttpException {
  // `cause` keeps the original failure on the wrapper so Sentry reports it.
  return new HttpException({ detail, title }, status, { cause });
}

export function isOwnedPost(
  post: { organizationId?: string } | null,
  organizationId: string,
): boolean {
  return Boolean(post && post.organizationId === organizationId);
}

export { isTwitterPlatform };

const THREAD_EXPANSION_REASONS = {
  alreadyThread: {
    detail: 'This post already has thread children. Cannot expand further.',
    status: HttpStatus.BAD_REQUEST,
    title: 'Already a thread',
  },
  forbidden: {
    detail: 'You do not have access to this post',
    status: HttpStatus.FORBIDDEN,
    title: 'Access denied',
  },
  missing: {
    detail: 'The specified post does not exist',
    status: HttpStatus.NOT_FOUND,
    title: 'Post not found',
  },
  platform: {
    detail: 'Thread expansion is only available for Twitter/X posts',
    status: HttpStatus.BAD_REQUEST,
    title: 'Platform not supported',
  },
} as const;

export function threadExpansionBlockReason(input: {
  existingChildren: number;
  isOwned: boolean;
  isTwitter: boolean;
  postExists: boolean;
}): { detail: string; status: HttpStatus; title: string } | undefined {
  const checks: Array<
    [boolean, { detail: string; status: HttpStatus; title: string }]
  > = [
    [!input.postExists, THREAD_EXPANSION_REASONS.missing],
    [!input.isOwned, THREAD_EXPANSION_REASONS.forbidden],
    [input.existingChildren > 0, THREAD_EXPANSION_REASONS.alreadyThread],
    [!input.isTwitter, THREAD_EXPANSION_REASONS.platform],
  ];

  return checks.find(([failed]) => failed)?.[1];
}

export function postAccessBlockReason(
  post: { organizationId?: string } | null,
  organizationId: string,
  postId: string,
): { detail: string; status: HttpStatus; title: string } | undefined {
  if (!post) {
    return {
      detail: 'Post not found',
      status: HttpStatus.NOT_FOUND,
      title: `Post ${postId} not found`,
    };
  }

  if (post.organizationId !== organizationId) {
    return {
      detail: 'You do not have access to this post',
      status: HttpStatus.FORBIDDEN,
      title: 'Access denied',
    };
  }

  return undefined;
}

export function generationFailureMessage(
  error: unknown,
  fallback: string,
): string {
  const message = (error as Error)?.message;
  return message || fallback;
}
