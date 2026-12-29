import type {
  AccountPublishingContext,
  PublishingReadinessState,
  PublishingSetupCheckStatus,
} from '@genfeedai/contracts/interfaces';
import { redactSensitiveString } from '@genfeedai/helpers';

/** The checks behind an account's readiness, and their message keys. */
export const READINESS_CHECKS = [
  ['tokenFreshness', 'token'],
  ['callbackUrlStatus', 'callback'],
  ['permissionScopeStatus', 'permissions'],
  ['appReviewStatus', 'appReview'],
  ['quotaStatus', 'quota'],
] as const;

const MAX_EXPORTED_DIAGNOSTICS = 5;

function formatReadinessState(state: PublishingReadinessState): string {
  return state
    .split('_')
    .map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`)
    .join(' ');
}

function formatCheckStatus(status: PublishingSetupCheckStatus): string {
  return `${status.charAt(0).toUpperCase()}${status.slice(1)}`;
}

/**
 * True for a working account on a platform Genfeed never schedules posts to,
 * such as Google Ads: the platform blocks publishing, not the connection.
 */
export function isConnectedWithoutScheduling(
  readiness: AccountPublishingContext['readiness'],
): boolean {
  return readiness.diagnostics.some(
    ({ code, details }) =>
      code === 'scheduler_channel_unavailable' &&
      details?.credentialCanSchedule === true,
  );
}

/** What the next step for an account is, redacted for display. */
export function describeNextStep(context: AccountPublishingContext): string {
  const { readiness } = context;
  if (readiness.requiredAction) {
    return redactSensitiveString(readiness.requiredAction);
  }
  const [diagnostic] = readiness.diagnostics;
  if (!diagnostic) {
    return '';
  }
  const message = redactSensitiveString(diagnostic.message);
  return diagnostic.correctiveAction
    ? `${message} ${redactSensitiveString(diagnostic.correctiveAction)}`
    : message;
}

export function buildPublishingReadinessSummary(
  context: AccountPublishingContext,
): string {
  const { account, readiness } = context;
  const lines = [
    'Genfeed publishing readiness',
    `Account: ${redactSensitiveString(account.label)}`,
    `Provider: ${account.platform}`,
    `State: ${formatReadinessState(readiness.state)}`,
    `Can schedule: ${readiness.canSchedule ? 'yes' : 'no'}`,
    `Token: ${formatCheckStatus(readiness.tokenFreshness)}`,
    `Callback: ${formatCheckStatus(readiness.callbackUrlStatus)}`,
    `Permissions: ${formatCheckStatus(readiness.permissionScopeStatus)}`,
    `App review: ${formatCheckStatus(readiness.appReviewStatus)}`,
    `Quota: ${formatCheckStatus(readiness.quotaStatus)}`,
  ];

  if (readiness.requiredAction) {
    lines.push(
      `Required action: ${redactSensitiveString(readiness.requiredAction)}`,
    );
  }

  for (const diagnostic of readiness.diagnostics.slice(
    0,
    MAX_EXPORTED_DIAGNOSTICS,
  )) {
    lines.push(
      `[${diagnostic.severity}] ${redactSensitiveString(
        diagnostic.code,
      )}: ${redactSensitiveString(diagnostic.message)}`,
    );

    if (diagnostic.correctiveAction) {
      lines.push(
        `Next step: ${redactSensitiveString(diagnostic.correctiveAction)}`,
      );
    }
  }

  if (readiness.diagnostics.length > MAX_EXPORTED_DIAGNOSTICS) {
    lines.push(
      `${readiness.diagnostics.length - MAX_EXPORTED_DIAGNOSTICS} additional diagnostics omitted`,
    );
  }

  return lines.join('\n');
}
