const REPO_LINE = 'Repository: genfeedai/genfeed.ai.';
const READ_FIRST_RULE =
  'Read first, prepare second. Wait for the operator to confirm before any production write, refund, credit adjustment or customer-facing action.';

function appendAdminLink(lines: string[], adminUrl?: string | null): string[] {
  if (adminUrl) lines.push('', `Admin page: ${adminUrl}`);
  return lines;
}

/**
 * Default copyable agent prompt for any actionable `#alerts` card that did not
 * supply a tailored prompt, so no operator failure alert lands without one.
 */
export function buildGenericAlertPrompt(input: {
  adminUrl?: string | null;
  description: string;
  title: string;
}): string {
  const lines = [
    `# Investigate: ${input.title}`,
    '',
    REPO_LINE,
    '',
    '## Alert',
    input.description.trim() || input.title,
    '',
    '## Verify',
    '1. Inspect the relevant logs, queues, and recent failures for this alert.',
    '2. Identify the root cause and confirm whether the issue is ongoing or self-resolved.',
    '3. Prepare the minimal fix or operator action and report back before writing to production.',
    '',
    '## Rules',
    `- ${READ_FIRST_RULE}`,
  ];
  return appendAdminLink(lines, input.adminUrl).join('\n');
}

/**
 * Copyable agent prompt for actionable billing failure alerts (`Payment Failed`
 * and `Dispute Opened`).
 */
export function buildBillingFailurePrompt(input: {
  adminUrl?: string | null;
  amount?: string;
  attemptCount?: number;
  kind: 'dispute' | 'payment_failed';
  organization: string;
  organizationId: string;
  planLabel?: string;
}): string {
  const heading =
    input.kind === 'dispute'
      ? `Investigate Stripe dispute for ${input.organization}`
      : `Investigate failed payment for ${input.organization}`;
  const context = [
    `- Organization: ${input.organization} (${input.organizationId})`,
    ...(input.planLabel ? [`- Plan: ${input.planLabel}`] : []),
    ...(input.amount ? [`- Amount: ${input.amount}`] : []),
    ...(input.attemptCount ? [`- Attempt: ${input.attemptCount}`] : []),
  ];
  const verify =
    input.kind === 'dispute'
      ? [
          '1. Inspect the dispute, charge, and evidence deadline in Stripe and check the organization status in admin.',
          '2. Check whether the workspace still has active entitlements or credit grants tied to the disputed payment.',
          '3. Prepare the evidence summary or account action and report back.',
        ]
      : [
          '1. Inspect the failed invoice and decline code in Stripe and check subscription status in admin.',
          '2. Check webhook delivery logs to confirm the billing state in Genfeed matches Stripe.',
          '3. Summarize the failure reason, retry schedule, and any needed follow-up.',
        ];
  const lines = [
    `# ${heading}`,
    '',
    REPO_LINE,
    '',
    '## Context',
    ...context,
    '',
    '## Verify',
    ...verify,
    '',
    '## Rules',
    `- ${READ_FIRST_RULE}`,
  ];
  return appendAdminLink(lines, input.adminUrl).join('\n');
}

/** Copyable agent prompt for a `Credits Depleted` alert (`balance <= 0`). */
export function buildCreditsDepletedPrompt(input: {
  adminUrl?: string | null;
  balance: string;
  organization: string;
  organizationId: string;
}): string {
  const lines = [
    `# Investigate depleted credits for ${input.organization}`,
    '',
    REPO_LINE,
    '',
    '## Context',
    `- Organization: ${input.organization} (${input.organizationId})`,
    `- Balance: ${input.balance} credits`,
    '',
    '## Verify',
    '1. Check recent credit ledger entries, active reservations/holds, and failed jobs for this organization.',
    '2. Verify whether the depletion is expected usage, a stuck credit hold, or a missed subscription/top-up grant.',
    '3. Report the root cause and any recommended credit or billing action.',
    '',
    '## Rules',
    `- ${READ_FIRST_RULE}`,
  ];
  return appendAdminLink(lines, input.adminUrl).join('\n');
}
