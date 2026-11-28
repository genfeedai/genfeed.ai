import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import {
  CURATED_ACTION_CATALOG,
  isPublishingApprovalRequired,
} from '@genfeedai/actions';
import { ApiKeyScope, TargetExecutionState } from '@genfeedai/contracts';

import { BadRequestException, ForbiddenException } from '@nestjs/common';

export type PublishingCapability = 'approve' | 'draft' | 'publish' | 'schedule';

export type ApiKeyPublishingContext = Pick<
  AuthenticatedUser,
  'isApiKey' | 'scopes' | 'apiKeyId'
>;

export const API_KEY_POSTING_CONFIGURATION_SCOPES = [
  ApiKeyScope.POSTS_DRAFT,
  ApiKeyScope.POSTS_SCHEDULE,
] as const;

export const API_KEY_POST_CREATION_SCOPES = [
  ...API_KEY_POSTING_CONFIGURATION_SCOPES,
  ApiKeyScope.POSTS_PUBLISH,
] as const;

/**
 * Drafting and generating post content: any scope that creates a post, plus
 * `admin`, which keys minted for the desktop shell and server tooling carry.
 */
export const API_KEY_POST_DRAFTING_SCOPES = [
  ...API_KEY_POST_CREATION_SCOPES,
  ApiKeyScope.ADMIN,
] as const;

/** Every scope that publishes on a channel; each implies reading its posts and accounts. */
const API_KEY_PUBLISHING_WRITE_SCOPES = [
  ApiKeyScope.POSTS_DRAFT,
  ApiKeyScope.POSTS_SCHEDULE,
  ApiKeyScope.POSTS_APPROVE,
  ApiKeyScope.POSTS_PUBLISH,
] as const;

/**
 * Reading posts: `posts:read`, or any scope that drafts, schedules or
 * publishes them. Server-minted `admin` keys keep the access they had.
 */
export const API_KEY_POST_READ_SCOPES = [
  ApiKeyScope.POSTS_READ,
  ...API_KEY_PUBLISHING_WRITE_SCOPES,
  ApiKeyScope.ADMIN,
] as const;

/**
 * Reading connected accounts: `credentials:read`, or any publishing scope,
 * since drafting or publishing needs to see which accounts a post can use.
 */
export const API_KEY_CONNECTED_ACCOUNT_READ_SCOPES = [
  ApiKeyScope.CREDENTIALS_READ,
  ...API_KEY_PUBLISHING_WRITE_SCOPES,
  ApiKeyScope.ADMIN,
] as const;

const PUBLISHING_CAPABILITY_SCOPES = {
  approve: [ApiKeyScope.POSTS_APPROVE],
  draft: [ApiKeyScope.POSTS_DRAFT],
  publish: [ApiKeyScope.POSTS_PUBLISH],
  schedule: [ApiKeyScope.POSTS_SCHEDULE],
} as const satisfies Record<PublishingCapability, readonly ApiKeyScope[]>;

const PUBLISHING_MCP_APPROVAL_TOOLS: ReadonlySet<string> = new Set(
  CURATED_ACTION_CATALOG.filter(isPublishingApprovalRequired).map(
    (entry) => entry.name,
  ),
);

export function assertApiKeyPublishingScope(
  context: ApiKeyPublishingContext,
  capability: PublishingCapability,
): void {
  if (context.isApiKey !== true) {
    return;
  }

  const acceptedScopes = PUBLISHING_CAPABILITY_SCOPES[capability];
  const grantedScopes = Array.isArray(context.scopes) ? context.scopes : [];
  if (acceptedScopes.some((scope) => grantedScopes.includes(scope))) {
    return;
  }

  throw new ForbiddenException({
    code: 'API_KEY_PUBLISHING_SCOPE_REQUIRED',
    detail: `This publishing action requires ${acceptedScopes.join(' or ')}.`,
    requiredScopes: acceptedScopes,
    title: 'Insufficient API key publishing scope',
  });
}

export function assertApiKeyPostStatusPublishingScope(
  context: ApiKeyPublishingContext,
  executionState: TargetExecutionState | undefined,
): void {
  assertApiKeyPublishingScope(
    context,
    executionState === TargetExecutionState.DRAFT
      ? 'draft'
      : executionState === undefined ||
          executionState === TargetExecutionState.SCHEDULED
        ? 'schedule'
        : 'publish',
  );
}

export function assertApiKeyAgentPublishingScope(
  context: ApiKeyPublishingContext,
  toolName: string,
  parameters: Record<string, unknown>,
): void {
  if (
    toolName === 'track_post_link' ||
    toolName === 'record_external_publication' ||
    toolName === 'link_external_publication_credential'
  ) {
    assertApiKeyPublishingScope(context, 'draft');
    return;
  }

  if (toolName === 'schedule_post') {
    assertApiKeyPublishingScope(context, 'schedule');
    return;
  }

  if (toolName !== 'create_post') {
    return;
  }

  const isConfirmedPublish = parameters.confirmed === true;
  const isScheduled =
    typeof parameters.scheduledAt === 'string' &&
    parameters.scheduledAt.trim().length > 0;

  assertApiKeyPublishingScope(
    context,
    !isConfirmedPublish ? 'draft' : isScheduled ? 'schedule' : 'publish',
  );
}

export function isPublishingMcpApprovalTool(toolName: string): boolean {
  return PUBLISHING_MCP_APPROVAL_TOOLS.has(toolName);
}

/**
 * Only the publisher moves a post to published, once the channel has accepted
 * it. An edit that did the same would mark unsent content as published and pay
 * out the first-post reward.
 */
export function assertEditDoesNotPublish(
  existing: TargetExecutionState,
  next: TargetExecutionState,
): void {
  if (
    next === TargetExecutionState.PUBLISHED &&
    existing !== TargetExecutionState.PUBLISHED
  ) {
    throw new BadRequestException(
      'A post is marked published by the publisher once it is sent, not by an edit.',
    );
  }
}
