/**
 * The weekly platform recap the operator receives: sign-ups, content, publishing,
 * credits, revenue, failures and email health for one UTC week, each against the
 * week before. Operations mail, not product mail: it carries cross-organization
 * totals, so it only ever goes to platform superadmins.
 *
 * The report is plain data; `deriveAdminRecapFlags` turns it into the "needs
 * attention" list and `buildAdminRecapEmail` renders it with the shared system
 * email blocks.
 */
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import {
  buildSystemEmailHtml,
  escapeSystemEmailHtml,
} from './system-email.helper';
import {
  buildEmailCallout,
  buildEmailEyebrow,
  buildEmailKeyValueRows,
  buildEmailStatRow,
  EMAIL_BLOCK_COLORS,
  type EmailStat,
  type EmailTone,
} from './system-email-blocks.helper';

/** One metric for the report week and the week before it. */
export interface AdminRecapDelta {
  current: number;
  previous: number;
}

export interface AdminRecapContentRow {
  category: string;
  count: number;
}

export interface AdminRecapBrandRow {
  brand: string;
  count: number;
  organization: string;
}

export interface AdminRecapPlatformRow {
  failed: number;
  platform: string;
  published: number;
}

export interface AdminRecapSpenderRow {
  credits: number;
  organization: string;
}

export interface AdminRecapFailureReasonRow {
  count: number;
  reason: string;
}

export interface AdminRecapReport {
  content: {
    failedGenerations: AdminRecapDelta;
    generated: AdminRecapDelta;
    byCategory: AdminRecapContentRow[];
    topBrands: AdminRecapBrandRow[];
  };
  credits: {
    spent: AdminRecapDelta;
    topSpenders: AdminRecapSpenderRow[];
  };
  emails: {
    bounced: AdminRecapDelta;
    complained: AdminRecapDelta;
    sent: AdminRecapDelta;
  };
  failures: {
    byReason: AdminRecapFailureReasonRow[];
    /** Failed runs nobody has marked handled, across all time. */
    openWorkflowFailures: number;
    workflowFailures: AdminRecapDelta;
  };
  publishing: {
    byPlatform: AdminRecapPlatformRow[];
    failed: AdminRecapDelta;
    published: AdminRecapDelta;
  };
  revenue: {
    activeSubscriptions: number;
    cancelledSubscriptions: AdminRecapDelta;
    grossMarginPercent: number | null;
    grossMarginUsd: AdminRecapDelta;
    newSubscriptions: AdminRecapDelta;
    pastDueSubscriptions: number;
    providerCostUsd: AdminRecapDelta;
    revenueUsd: AdminRecapDelta;
  };
  signups: {
    latestOrganizations: string[];
    onboardedUsers: AdminRecapDelta;
    organizations: AdminRecapDelta;
    users: AdminRecapDelta;
  };
  /** First instant of the week (UTC, Monday 00:00). */
  weekStart: string;
  /** First instant after the week. */
  weekEnd: string;
}

export interface AdminRecapFlag {
  body: string;
  title: string;
  tone: Exclude<EmailTone, 'neutral' | 'success'>;
}

const DEFAULT_APP_URL = 'https://app.genfeed.ai';
const TRAILING_SLASHES_PATTERN = /\/+$/;
const ADMIN_UNIT_ECONOMICS_PATH = APP_ROUTES.ADMIN.ECONOMICS.UNIT_ECONOMICS;
const ADMIN_AGENT_FAILURES_PATH = APP_ROUTES.ADMIN.AUTOMATION.AGENT_FAILURES;
const ADMIN_SYSTEM_EMAILS_PATH = APP_ROUTES.ADMIN.PLATFORM.SYSTEM_EMAILS;

const PUBLISH_FAILURE_MIN = 3;
const PUBLISH_FAILURE_WARN_RATE = 0.1;
const PUBLISH_FAILURE_DANGER_RATE = 0.25;
const GENERATION_FAILURE_MIN = 10;
const GENERATION_FAILURE_WARN_RATE = 0.1;
const OPEN_FAILURES_DANGER = 10;
const EMAIL_BOUNCE_WARN_RATE = 0.05;
const EMAIL_BOUNCE_MIN = 5;
const TOP_ROWS = 5;

const NUMBER_FORMAT = new Intl.NumberFormat('en-US', {
  maximumFractionDigits: 0,
});
const USD_FORMAT = new Intl.NumberFormat('en-US', {
  currency: 'USD',
  maximumFractionDigits: 2,
  minimumFractionDigits: 2,
  style: 'currency',
});
const DATE_FORMAT = new Intl.DateTimeFormat('en-US', {
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});

function formatCount(value: number): string {
  return NUMBER_FORMAT.format(Math.round(value));
}

function formatUsd(value: number): string {
  return value < 0 ? `-${USD_FORMAT.format(-value)}` : USD_FORMAT.format(value);
}

function formatPercent(value: number): string {
  return `${(value * 100).toFixed(value >= 0.995 ? 0 : 1)}%`;
}

function rate(part: number, whole: number): number {
  return whole > 0 ? part / whole : 0;
}

/** "+12%", "-8%", "new" when last week was zero, "flat" when unchanged. */
export function formatAdminRecapChange(delta: AdminRecapDelta): string {
  if (delta.current === delta.previous) {
    return 'flat';
  }
  if (delta.previous === 0) {
    return delta.current > 0 ? 'new' : 'flat';
  }
  const change = ((delta.current - delta.previous) / delta.previous) * 100;
  const rounded = Math.round(change);
  return `${rounded > 0 ? '+' : ''}${rounded}%`;
}

function weekOverWeekHint(
  delta: AdminRecapDelta,
  format: (value: number) => string,
): string {
  return `${formatAdminRecapChange(delta)} vs ${format(delta.previous)} last week`;
}

function changeTone(
  delta: AdminRecapDelta,
  direction: 'higher-is-better' | 'lower-is-better',
): EmailTone {
  if (delta.current === delta.previous) {
    return 'neutral';
  }
  const isUp = delta.current > delta.previous;
  const isGood = direction === 'higher-is-better' ? isUp : !isUp;
  return isGood ? 'success' : 'warning';
}

/**
 * What needs the operator's attention this week, worst first. Thresholds are
 * deliberately coarse: a flag that fires every week stops being read.
 */
export function deriveAdminRecapFlags(
  report: AdminRecapReport,
): AdminRecapFlag[] {
  const flags: AdminRecapFlag[] = [];
  const { content, emails, failures, publishing, revenue, signups } = report;

  const publishAttempts =
    publishing.published.current + publishing.failed.current;
  const publishFailureRate = rate(publishing.failed.current, publishAttempts);
  if (
    publishing.failed.current >= PUBLISH_FAILURE_MIN &&
    publishFailureRate >= PUBLISH_FAILURE_WARN_RATE
  ) {
    flags.push({
      body: `${formatCount(publishing.failed.current)} of ${formatCount(publishAttempts)} publishes failed (${formatPercent(publishFailureRate)}), ${formatAdminRecapChange(publishing.failed)} vs last week.`,
      title: 'Publishing is failing',
      tone:
        publishFailureRate >= PUBLISH_FAILURE_DANGER_RATE
          ? 'danger'
          : 'warning',
    });
  }

  if (revenue.grossMarginUsd.current < 0) {
    flags.push({
      body: `Provider cost ${formatUsd(revenue.providerCostUsd.current)} against revenue ${formatUsd(revenue.revenueUsd.current)}.`,
      title: 'Gross margin is negative',
      tone: 'danger',
    });
  }

  if (failures.openWorkflowFailures > 0) {
    flags.push({
      body: `${formatCount(failures.openWorkflowFailures)} failed runs are not marked handled; ${formatCount(failures.workflowFailures.current)} failed this week (${formatAdminRecapChange(failures.workflowFailures)}).`,
      title: 'Open agent failures',
      tone:
        failures.openWorkflowFailures >= OPEN_FAILURES_DANGER
          ? 'danger'
          : 'warning',
    });
  }

  const generationAttempts =
    content.generated.current + content.failedGenerations.current;
  const generationFailureRate = rate(
    content.failedGenerations.current,
    generationAttempts,
  );
  if (
    content.failedGenerations.current >= GENERATION_FAILURE_MIN &&
    generationFailureRate >= GENERATION_FAILURE_WARN_RATE
  ) {
    flags.push({
      body: `${formatCount(content.failedGenerations.current)} of ${formatCount(generationAttempts)} generations failed (${formatPercent(generationFailureRate)}).`,
      title: 'Generations are failing',
      tone: 'warning',
    });
  }

  if (emails.complained.current > 0) {
    flags.push({
      body: `${formatCount(emails.complained.current)} spam complaint(s) on system email this week. Complaints hurt sender reputation fastest.`,
      title: 'Spam complaints',
      tone: 'danger',
    });
  }
  const bounceRate = rate(emails.bounced.current, emails.sent.current);
  if (
    emails.bounced.current >= EMAIL_BOUNCE_MIN &&
    bounceRate >= EMAIL_BOUNCE_WARN_RATE
  ) {
    flags.push({
      body: `${formatCount(emails.bounced.current)} of ${formatCount(emails.sent.current)} system emails bounced (${formatPercent(bounceRate)}).`,
      title: 'Email bounce rate is high',
      tone: 'warning',
    });
  }

  if (revenue.pastDueSubscriptions > 0) {
    flags.push({
      body: `${formatCount(revenue.pastDueSubscriptions)} subscription(s) are past due.`,
      title: 'Payments past due',
      tone: 'warning',
    });
  }
  if (
    revenue.cancelledSubscriptions.current > revenue.newSubscriptions.current &&
    revenue.cancelledSubscriptions.current > 0
  ) {
    flags.push({
      body: `${formatCount(revenue.cancelledSubscriptions.current)} cancelled against ${formatCount(revenue.newSubscriptions.current)} new.`,
      title: 'More cancellations than new subscriptions',
      tone: 'warning',
    });
  }

  if (signups.users.current === 0) {
    flags.push({
      body: 'Nobody signed up this week.',
      title: 'No new sign-ups',
      tone: 'warning',
    });
  }

  const order = { danger: 0, warning: 1 } as const;
  return flags.sort((a, b) => order[a.tone] - order[b.tone]);
}

function stat(
  label: string,
  delta: AdminRecapDelta,
  direction: 'higher-is-better' | 'lower-is-better',
  format: (value: number) => string = formatCount,
): EmailStat {
  return {
    hint: weekOverWeekHint(delta, format),
    label,
    tone: changeTone(delta, direction),
    value: format(delta.current),
  };
}

function section(title: string, inner: string): string {
  return `${buildEmailEyebrow(title)}${inner}`;
}

interface TableColumn {
  align?: 'left' | 'right';
  label: string;
}

function buildTable(
  columns: readonly TableColumn[],
  rows: readonly (readonly string[])[],
  emptyText: string,
): string {
  if (rows.length === 0) {
    return `<p style="color:${EMAIL_BLOCK_COLORS.muted};font-size:13px;line-height:20px;margin:0 0 24px;">${escapeSystemEmailHtml(emptyText)}</p>`;
  }
  const head = columns
    .map(
      (column) =>
        `<th align="${column.align ?? 'left'}" style="border-bottom:1px solid ${EMAIL_BLOCK_COLORS.border};color:${EMAIL_BLOCK_COLORS.muted};font-size:11px;font-weight:600;letter-spacing:0.06em;line-height:16px;padding:6px 0;text-transform:uppercase;">${escapeSystemEmailHtml(column.label)}</th>`,
    )
    .join('');
  const body = rows
    .map(
      (row) =>
        `<tr>${row
          .map(
            (cell, index) =>
              `<td align="${columns[index]?.align ?? 'left'}" style="border-bottom:1px solid ${EMAIL_BLOCK_COLORS.border};color:${index === 0 ? EMAIL_BLOCK_COLORS.primary : EMAIL_BLOCK_COLORS.secondary};font-size:13px;line-height:20px;padding:8px 0;">${escapeSystemEmailHtml(cell)}</td>`,
          )
          .join('')}</tr>`,
    )
    .join('');
  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;margin:0 0 24px;width:100%;"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

function categoryLabel(category: string): string {
  const lower = category.toLowerCase().replaceAll('_', ' ');
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

/** "Nov 23 - Nov 29": the week's first and last UTC day. */
export function formatAdminRecapPeriod(report: AdminRecapReport): string {
  const start = new Date(report.weekStart);
  const lastDay = new Date(new Date(report.weekEnd).getTime() - 1);
  return `${DATE_FORMAT.format(start)} - ${DATE_FORMAT.format(lastDay)}`;
}

export function buildAdminRecapSubject(report: AdminRecapReport): string {
  return `Genfeed weekly recap: ${formatAdminRecapPeriod(report)}`;
}

export interface AdminRecapEmail {
  html: string;
  subject: string;
}

export function buildAdminRecapEmail(
  report: AdminRecapReport,
  options: { appUrl?: string } = {},
): AdminRecapEmail {
  const appUrl = (options.appUrl ?? DEFAULT_APP_URL).replace(
    TRAILING_SLASHES_PATTERN,
    '',
  );
  const period = formatAdminRecapPeriod(report);
  const flags = deriveAdminRecapFlags(report);
  const { content, credits, emails, failures, publishing, revenue, signups } =
    report;

  const attention =
    flags.length > 0
      ? section(
          'Needs attention',
          flags
            .map((flag) =>
              buildEmailCallout({
                body: flag.body,
                title: flag.title,
                tone: flag.tone,
              }),
            )
            .join(''),
        )
      : buildEmailCallout({
          body: 'No failure, margin, billing or deliverability thresholds were crossed.',
          title: 'Nothing needs attention this week',
          tone: 'success',
        });

  const headline = section(
    'The week in numbers',
    buildEmailStatRow([
      stat('Sign-ups', signups.users, 'higher-is-better'),
      stat('Generated', content.generated, 'higher-is-better'),
      stat('Published', publishing.published, 'higher-is-better'),
      stat('Credits spent', credits.spent, 'higher-is-better'),
      stat('Revenue', revenue.revenueUsd, 'higher-is-better', formatUsd),
      stat(
        'Provider cost',
        revenue.providerCostUsd,
        'lower-is-better',
        formatUsd,
      ),
    ]),
  );

  const signupSection = section(
    'Sign-ups',
    buildEmailKeyValueRows([
      {
        label: 'New users',
        value: `${formatCount(signups.users.current)} (${weekOverWeekHint(signups.users, formatCount)})`,
      },
      {
        label: 'Finished onboarding',
        value: `${formatCount(signups.onboardedUsers.current)} (${formatAdminRecapChange(signups.onboardedUsers)})`,
      },
      {
        label: 'New organizations',
        value: `${formatCount(signups.organizations.current)} (${formatAdminRecapChange(signups.organizations)})`,
      },
      ...(signups.latestOrganizations.length > 0
        ? [
            {
              label: 'Latest',
              value: signups.latestOrganizations.slice(0, TOP_ROWS).join(', '),
            },
          ]
        : []),
    ]),
  );

  const contentSection = section(
    'Content generated',
    `${buildTable(
      [{ label: 'Type' }, { align: 'right', label: 'Generated' }],
      content.byCategory.map((row) => [
        categoryLabel(row.category),
        formatCount(row.count),
      ]),
      'Nothing was generated this week.',
    )}${
      content.topBrands.length > 0
        ? buildTable(
            [
              { label: 'Top brands' },
              { label: 'Organization' },
              { align: 'right', label: 'Assets' },
            ],
            content.topBrands
              .slice(0, TOP_ROWS)
              .map((row) => [
                row.brand,
                row.organization,
                formatCount(row.count),
              ]),
            '',
          )
        : ''
    }`,
  );

  const publishingSection = section(
    'Publishing',
    buildTable(
      [
        { label: 'Platform' },
        { align: 'right', label: 'Published' },
        { align: 'right', label: 'Failed' },
      ],
      publishing.byPlatform.map((row) => [
        categoryLabel(row.platform),
        formatCount(row.published),
        formatCount(row.failed),
      ]),
      'Nothing was published this week.',
    ),
  );

  const creditSection = section(
    'Credit spend',
    `${buildEmailKeyValueRows([
      {
        label: 'Spent (net of refunds)',
        value: `${formatCount(credits.spent.current)} (${weekOverWeekHint(credits.spent, formatCount)})`,
      },
    ])}${buildTable(
      [
        { label: 'Top spenders' },
        { align: 'right', label: 'Credits' },
        { align: 'right', label: 'Retail value' },
      ],
      credits.topSpenders
        .slice(0, TOP_ROWS)
        .map((row) => [
          row.organization,
          formatCount(row.credits),
          formatUsd(row.credits / 100),
        ]),
      'No credits were spent this week.',
    )}`,
  );

  const revenueSection = section(
    'Revenue and subscriptions',
    buildEmailKeyValueRows([
      {
        label: 'Revenue (net of tax)',
        value: `${formatUsd(revenue.revenueUsd.current)} (${weekOverWeekHint(revenue.revenueUsd, formatUsd)})`,
      },
      {
        label: 'Provider cost',
        value: formatUsd(revenue.providerCostUsd.current),
      },
      {
        label: 'Gross margin',
        value: `${formatUsd(revenue.grossMarginUsd.current)}${revenue.grossMarginPercent === null ? '' : ` (${formatPercent(revenue.grossMarginPercent)})`}`,
      },
      {
        label: 'Active subscriptions',
        value: formatCount(revenue.activeSubscriptions),
      },
      {
        label: 'New / cancelled',
        value: `${formatCount(revenue.newSubscriptions.current)} / ${formatCount(revenue.cancelledSubscriptions.current)}`,
      },
      {
        label: 'Past due',
        value: formatCount(revenue.pastDueSubscriptions),
      },
    ]),
  );

  const failureSection = section(
    'Failures',
    `${buildEmailKeyValueRows([
      {
        label: 'Failed agent and workflow runs',
        value: `${formatCount(failures.workflowFailures.current)} (${weekOverWeekHint(failures.workflowFailures, formatCount)})`,
      },
      {
        label: 'Open, not marked handled',
        value: formatCount(failures.openWorkflowFailures),
      },
      {
        label: 'Failed generations',
        value: `${formatCount(content.failedGenerations.current)} (${formatAdminRecapChange(content.failedGenerations)})`,
      },
      {
        label: 'Failed publishes',
        value: `${formatCount(publishing.failed.current)} (${formatAdminRecapChange(publishing.failed)})`,
      },
    ])}${
      failures.byReason.length > 0
        ? buildTable(
            [
              { label: 'Top failure reasons' },
              { align: 'right', label: 'Runs' },
            ],
            failures.byReason
              .slice(0, TOP_ROWS)
              .map((row) => [
                categoryLabel(row.reason),
                formatCount(row.count),
              ]),
            '',
          )
        : ''
    }`,
  );

  const emailSection = section(
    'System email health',
    buildEmailKeyValueRows([
      {
        label: 'Sent',
        value: `${formatCount(emails.sent.current)} (${weekOverWeekHint(emails.sent, formatCount)})`,
      },
      { label: 'Bounced', value: formatCount(emails.bounced.current) },
      {
        label: 'Spam complaints',
        value: formatCount(emails.complained.current),
      },
    ]),
  );

  const bodyHtml = [
    `<p style="color:${EMAIL_BLOCK_COLORS.secondary};font-size:15px;line-height:24px;margin:0 0 20px;">${escapeSystemEmailHtml(period)} (UTC), compared with the week before.</p>`,
    attention,
    headline,
    signupSection,
    contentSection,
    publishingSection,
    creditSection,
    revenueSection,
    failureSection,
    emailSection,
    `<p style="color:${EMAIL_BLOCK_COLORS.muted};font-size:12px;line-height:18px;margin:0 0 16px;">Deeper views: <a href="${escapeSystemEmailHtml(`${appUrl}${ADMIN_AGENT_FAILURES_PATH}`)}" style="color:${EMAIL_BLOCK_COLORS.secondary};">agent failures</a> and <a href="${escapeSystemEmailHtml(`${appUrl}${ADMIN_SYSTEM_EMAILS_PATH}`)}" style="color:${EMAIL_BLOCK_COLORS.secondary};">system email performance</a>.</p>`,
  ].join('');

  const subject = buildAdminRecapSubject(report);
  const html = buildSystemEmailHtml({
    action: {
      label: 'Open unit economics',
      url: `${appUrl}${ADMIN_UNIT_ECONOMICS_PATH}`,
    },
    appUrl,
    bodyHtml,
    footerNote:
      'Weekly platform recap for platform superadmins. Revenue and cost follow the unit economics report; all dates are UTC.',
    preheader:
      flags.length > 0
        ? `${flags.length} thing${flags.length === 1 ? '' : 's'} need attention. ${formatCount(signups.users.current)} sign-ups, ${formatUsd(revenue.revenueUsd.current)} revenue.`
        : `Nothing needs attention. ${formatCount(signups.users.current)} sign-ups, ${formatUsd(revenue.revenueUsd.current)} revenue.`,
    title: 'Weekly recap',
  });

  return { html, subject };
}
