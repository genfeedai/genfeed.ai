import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { NewsletterAnalyticsService } from '@api/collections/newsletter-analytics/services/newsletter-analytics.service';
import { NewsletterSendsService } from '@api/collections/newsletter-sends/services/newsletter-sends.service';
import { BrandSubscribersService } from '@api/collections/newsletter-subscribers/services/brand-subscribers.service';
import type { NewsletterDocument } from '@api/collections/newsletters/schemas/newsletter.schema';
import { NewslettersService } from '@api/collections/newsletters/services/newsletters.service';
import { OrganizationModuleAccessService } from '@api/common/organization-modules/organization-module-access.service';
import type {
  AgentNewsletterIssueSummary,
  AgentNewsletterListFilters,
  AgentNewsletterPeriod,
  AgentNewsletterText,
} from '@api/services/agent-orchestrator/interfaces/agent-newsletter-tools.interface';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import {
  NEWSLETTER_LABEL_MAX_LENGTH,
  NEWSLETTER_LIST_LIMIT,
  NEWSLETTER_SUMMARY_MAX_LENGTH,
} from '@genfeedai/actions';
import {
  type AgentToolResult,
  NEWSLETTER_STATUSES,
  type NewsletterStatus,
} from '@genfeedai/contracts/interfaces';
import { Traced } from '@libs/tracing/traced';
import { HttpException, Injectable } from '@nestjs/common';

const DEFAULT_LIST_LIMIT = 20;
/** Finds one send by its time without reading the rest of the year. */
const SEND_WINDOW_MS = 1_000;
/** Issues nobody has approved yet; the only ones a tool may edit. */
const EDITABLE_STATUSES: ReadonlySet<string> = new Set([
  'draft',
  'ready_for_review',
]);
const APPROVED_STATUSES: ReadonlySet<string> = new Set([
  'approved',
  'published',
]);
/** A time without an offset would be read in the server's own time zone. */
const ISO_TIME_WITH_ZONE = /T\d{2}:\d{2}.*(?:Z|[+-]\d{2}:?\d{2})$/i;

const TEXT_LIMITS = {
  angle: NEWSLETTER_LABEL_MAX_LENGTH,
  content: Number.POSITIVE_INFINITY,
  label: NEWSLETTER_LABEL_MAX_LENGTH,
  summary: NEWSLETTER_SUMMARY_MAX_LENGTH,
  topic: NEWSLETTER_LABEL_MAX_LENGTH,
} as const satisfies Record<keyof AgentNewsletterText, number>;

export function isAgentNewsletterTool(toolName: string): boolean {
  switch (toolName) {
    case 'get_newsletters':
    case 'get_newsletter_subscribers':
    case 'get_newsletter_results':
    case 'create_newsletter_draft':
    case 'update_newsletter_draft':
    case 'send_newsletter':
      return true;
    default:
      return false;
  }
}

function failure(error: string): AgentToolResult {
  return { creditsUsed: 0, error, success: false };
}

function done(data: Record<string, unknown>): AgentToolResult {
  return { creditsUsed: 0, data, success: true };
}

function readText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function toNewsletterUser(
  ctx: ToolExecutionContext,
  brandId: string,
): AuthenticatedUser {
  return {
    brandId,
    id: ctx.userId,
    organizationId: ctx.organizationId,
    userId: ctx.userId,
  };
}

function readIssueText(
  params: Record<string, unknown>,
): AgentNewsletterText | { error: string } {
  const text: AgentNewsletterText = {};
  for (const field of Object.keys(TEXT_LIMITS) as Array<
    keyof typeof TEXT_LIMITS
  >) {
    const value = params[field];
    if (value === undefined) {
      continue;
    }
    if (typeof value !== 'string') {
      return { error: `${field} must be text.` };
    }
    // Markdown keeps its own leading and trailing whitespace.
    const trimmed = field === 'content' ? value : value.trim();
    if (trimmed.length > TEXT_LIMITS[field]) {
      return { error: `${field} is at most ${TEXT_LIMITS[field]} characters.` };
    }
    if (!trimmed && (field === 'label' || field === 'topic')) {
      return { error: `${field} must not be empty.` };
    }
    text[field] = trimmed;
  }
  return text;
}

function readPositiveInteger(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0
    ? value
    : fallback;
}

function readListFilters(
  params: Record<string, unknown>,
): AgentNewsletterListFilters | { error: string } {
  const status = readText(params.status);
  if (status && !NEWSLETTER_STATUSES.some((known) => known === status)) {
    return {
      error: `status must be one of ${NEWSLETTER_STATUSES.join(', ')}.`,
    };
  }
  const search = readText(params.search);
  return {
    limit: Math.min(
      readPositiveInteger(params.limit, DEFAULT_LIST_LIMIT),
      NEWSLETTER_LIST_LIMIT,
    ),
    page: readPositiveInteger(params.page, 1),
    ...(search ? { search } : {}),
    ...(status ? { status: status as NewsletterStatus } : {}),
  };
}

function readPeriod(
  params: Record<string, unknown>,
): AgentNewsletterPeriod | { error: string } {
  const period: AgentNewsletterPeriod = {};
  for (const field of ['from', 'to'] as const) {
    const value = readText(params[field]);
    if (!value) {
      continue;
    }
    const time = Date.parse(value);
    if (Number.isNaN(time)) {
      return { error: `${field} must be an ISO 8601 date.` };
    }
    period[field] = new Date(time).toISOString();
  }
  return period;
}

/** The send time, `undefined` for "now", or why it can't be used. */
function readSendTime(
  value: unknown,
): { scheduledFor?: string } | { error: string } {
  if (value === undefined) {
    return {};
  }
  const text = readText(value);
  const time = Date.parse(text);
  if (!ISO_TIME_WITH_ZONE.test(text) || Number.isNaN(time)) {
    return {
      error:
        'scheduledFor must be an ISO 8601 time with a time zone, like 2027-01-15T09:00:00Z.',
    };
  }
  if (time <= Date.now()) {
    return { error: 'scheduledFor has passed. Ask again with a later time.' };
  }
  return { scheduledFor: new Date(time).toISOString() };
}

function toIssueSummary(
  issue: NewsletterDocument,
): AgentNewsletterIssueSummary {
  return {
    angle: issue.angle,
    approvedAt: issue.approvedAt?.toISOString() ?? null,
    brandId: issue.brandId,
    id: issue.id,
    label: issue.label,
    publishedAt: issue.publishedAt?.toISOString() ?? null,
    status: issue.status,
    summary: issue.summary,
    topic: issue.topic,
    updatedAt: issue.updatedAt.toISOString(),
  };
}

/**
 * Newsletter tools for the agent and MCP (#10007), on the services the
 * Newsletter app uses. Every call is bound to the one brand the executor
 * authorized. `send_newsletter` runs only once a person approved it, and only
 * then approves the issue itself, so a waiting request changes nothing.
 */
@Traced()
@Injectable()
export class AgentNewsletterToolHandler {
  constructor(
    private readonly moduleAccess: OrganizationModuleAccessService,
    private readonly newsletters: NewslettersService,
    private readonly sends: NewsletterSendsService,
    private readonly subscribers: BrandSubscribersService,
    private readonly analytics: NewsletterAnalyticsService,
  ) {}

  async execute(
    toolName: string,
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const brandId =
      readText(params.brandId) || ctx.brandId || ctx.validatedScope?.brandId;
    if (!brandId) {
      return failure('Choose the brand this newsletter belongs to.');
    }
    try {
      await this.moduleAccess.assertAccess(
        ctx.organizationId,
        'publishing',
        toolName.startsWith('get_') ? 'read' : 'write',
      );
      return await this.run(toolName, params, toNewsletterUser(ctx, brandId));
    } catch (error: unknown) {
      if (error instanceof HttpException) {
        return failure(error.message);
      }
      throw error;
    }
  }

  private run(
    toolName: string,
    params: Record<string, unknown>,
    user: AuthenticatedUser,
  ): Promise<AgentToolResult> {
    switch (toolName) {
      case 'get_newsletters':
        return this.readIssues(params, user);
      case 'get_newsletter_subscribers':
        return this.readSubscribers(params, user);
      case 'get_newsletter_results':
        return this.readResults(params, user);
      case 'create_newsletter_draft':
        return this.createDraft(params, user);
      case 'update_newsletter_draft':
        return this.updateDraft(params, user);
      case 'send_newsletter':
        return this.send(params, user);
      default:
        return Promise.resolve(failure(`Unknown newsletter tool ${toolName}.`));
    }
  }

  private async readIssues(
    params: Record<string, unknown>,
    user: AuthenticatedUser,
  ): Promise<AgentToolResult> {
    if (params.newsletterId !== undefined) {
      const issue = await this.findBrandIssue(params.newsletterId, user);
      return 'error' in issue
        ? failure(issue.error)
        : done({
            issue: {
              ...toIssueSummary(issue.document),
              content: issue.document.content,
            },
          });
    }

    const filters = readListFilters(params);
    if ('error' in filters) {
      return failure(filters.error);
    }
    const { limit, page, search, status } = filters;
    const result = await this.newsletters.findAllScoped(
      user,
      {
        ...(search ? { search } : {}),
        ...(status ? { status: [status] } : {}),
      },
      { limit, page },
    );
    return done({
      hasNextPage: result.hasNextPage,
      issues: result.docs.map(toIssueSummary),
      page: result.page,
      total: result.totalDocs,
    });
  }

  private async readSubscribers(
    params: Record<string, unknown>,
    user: AuthenticatedUser,
  ): Promise<AgentToolResult> {
    const period = readPeriod(params);
    if ('error' in period) {
      return failure(period.error);
    }
    const [subscribers, analytics] = await Promise.all([
      this.subscribers.stats(user, user.brandId),
      this.analytics.get(user, user.brandId, period),
    ]);
    return done({
      from: analytics.from,
      growth: analytics.growth,
      subscribers,
      to: analytics.to,
    });
  }

  private async readResults(
    params: Record<string, unknown>,
    user: AuthenticatedUser,
  ): Promise<AgentToolResult> {
    if (params.newsletterId !== undefined) {
      return this.readIssueResults(params.newsletterId, user);
    }
    const period = readPeriod(params);
    if ('error' in period) {
      return failure(period.error);
    }
    const { from, sends, to, topLinks, totals } = await this.analytics.get(
      user,
      user.brandId,
      period,
    );
    return done({ from, sends, to, topLinks, totals });
  }

  private async readIssueResults(
    newsletterId: unknown,
    user: AuthenticatedUser,
  ): Promise<AgentToolResult> {
    const issue = await this.findBrandIssue(newsletterId, user);
    if ('error' in issue) {
      return failure(issue.error);
    }
    const send = await this.findSend(issue.document.id, user);
    if (!send) {
      return failure('This issue has not been sent yet, so it has no results.');
    }
    const sentAt = send.scheduledFor.getTime();
    const { sends, topLinks } = await this.analytics.get(user, user.brandId, {
      from: new Date(sentAt - SEND_WINDOW_MS).toISOString(),
      to: new Date(sentAt + SEND_WINDOW_MS).toISOString(),
    });
    return done({
      result: sends.find((report) => report.id === send.id) ?? null,
      topLinks: topLinks.filter((link) => link.sendId === send.id),
    });
  }

  private async createDraft(
    params: Record<string, unknown>,
    user: AuthenticatedUser,
  ): Promise<AgentToolResult> {
    const text = readIssueText(params);
    if ('error' in text) {
      return failure(text.error);
    }
    const { label, topic, ...rest } = text;
    if (!label || !topic) {
      return failure('A newsletter issue needs a label and a topic.');
    }
    const issue = await this.newsletters.createScoped(
      { ...rest, label, status: 'draft', topic },
      user,
    );
    return done({ issue: toIssueSummary(issue) });
  }

  private async updateDraft(
    params: Record<string, unknown>,
    user: AuthenticatedUser,
  ): Promise<AgentToolResult> {
    const text = readIssueText(params);
    if ('error' in text) {
      return failure(text.error);
    }
    if (Object.keys(text).length === 0) {
      return failure(
        'Pass at least one of label, topic, angle, summary or content.',
      );
    }
    const issue = await this.findBrandIssue(params.newsletterId, user);
    if ('error' in issue) {
      return failure(issue.error);
    }
    if (!EDITABLE_STATUSES.has(issue.document.status)) {
      return failure(
        `This issue is ${issue.document.status}. Only a draft or an issue ready for review can be edited here.`,
      );
    }
    const updated = await this.newsletters.updateScoped(
      issue.document.id,
      text,
      user,
    );
    return done({ issue: toIssueSummary(updated) });
  }

  private async send(
    params: Record<string, unknown>,
    user: AuthenticatedUser,
  ): Promise<AgentToolResult> {
    const time = readSendTime(params.scheduledFor);
    if ('error' in time) {
      return failure(time.error);
    }
    const found = await this.findBrandIssue(params.newsletterId, user);
    if ('error' in found) {
      return failure(found.error);
    }
    const issue = found.document;
    const refusal =
      this.describeUnsendable(issue, params) ??
      (await this.describeMissingAudience(issue, user));
    if (refusal) {
      return failure(refusal);
    }

    if (!APPROVED_STATUSES.has(issue.status)) {
      await this.newsletters.approveScoped(issue.id, user);
    }
    const send = await this.sends.create(user, issue.id, time);
    return done({
      newsletterId: issue.id,
      scheduledFor: send.scheduledFor.toISOString(),
      sendId: send.id,
      status: send.status,
      subject: send.subject,
    });
  }

  /**
   * The person approved one version of the issue. Anything else, such as an
   * edit made while the request waited, needs a new request.
   */
  private describeUnsendable(
    issue: NewsletterDocument,
    params: Record<string, unknown>,
  ): string | null {
    const isSameVersion =
      Date.parse(readText(params.expectedUpdatedAt)) ===
        issue.updatedAt.getTime() &&
      readText(params.title) === issue.label.trim();
    if (!isSameVersion) {
      return 'This issue changed after it was read. Read it again and ask for a new approval.';
    }
    if (
      !EDITABLE_STATUSES.has(issue.status) &&
      !APPROVED_STATUSES.has(issue.status)
    ) {
      return `This issue is ${issue.status} and can't be sent.`;
    }
    return issue.content?.trim()
      ? null
      : 'Add content to the issue before sending it.';
  }

  /** Checked before the issue is approved, so a refusal leaves it a draft. */
  private async describeMissingAudience(
    issue: NewsletterDocument,
    user: AuthenticatedUser,
  ): Promise<string | null> {
    if (await this.findSend(issue.id, user)) {
      return 'This issue has already been sent.';
    }
    const { active } = await this.subscribers.stats(user, user.brandId);
    return active > 0 ? null : 'This newsletter has no active subscribers yet.';
  }

  private async findSend(newsletterId: string, user: AuthenticatedUser) {
    const { docs } = await this.sends.list(
      user,
      user.brandId,
      1,
      1,
      newsletterId,
    );
    return docs.at(0);
  }

  /** `findOneScoped` checks the organization only; the brand is checked here. */
  private async findBrandIssue(
    value: unknown,
    user: AuthenticatedUser,
  ): Promise<{ document: NewsletterDocument } | { error: string }> {
    const newsletterId = readText(value);
    if (!newsletterId) {
      return { error: 'newsletterId is required.' };
    }
    const document = await this.newsletters.findOneScoped(newsletterId, user);
    return document.brandId === user.brandId
      ? { document }
      : { error: `Newsletter ${newsletterId} was not found for this brand.` };
  }
}
