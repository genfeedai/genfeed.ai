import {
  creditUsageSignBuckets,
  creditUsageWhere,
  netCreditUsage,
} from '@api/collections/credits/services/credit-usage.util';
import { WorkflowExecutionQueueService } from '@api/collections/workflows/services/workflow-execution-queue.service';
import { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import { EmailMediaUrlService } from '@api/services/email-media/email-media-url.service';
import { EmailPerformanceService } from '@api/services/email-performance/email-performance.service';
import { LowCreditThresholdService } from '@api/services/low-credit-threshold/low-credit-threshold.service';
import { NotificationPreferenceService } from '@api/services/notifications/workflow-notifications/notification-preference.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { isSelfHostedDeployment } from '@genfeedai/config';
import {
  IngredientCategory,
  LifecycleEmailDeliveryStatus,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { postExecutionStateReadFilter } from '@genfeedai/contracts/api-types';
import {
  APP_ROUTES,
  createBrandAppRoute,
  createOrganizationAppRoute,
  getConnectorsLandingPath,
  getLifecycleSystemEmailDefinition,
} from '@genfeedai/contracts/constants';
import { SystemWorkflowDispatchClass } from '@genfeedai/contracts/queue';
import {
  ArticleStatus,
  BillingAccountMemberRole,
  Prisma,
} from '@genfeedai/prisma';
import {
  buildSystemEmailHtml,
  escapeSystemEmailHtml,
} from '@helpers/email/system-email.helper';
import type { EmailThumbnail } from '@helpers/email/system-email-blocks.helper';
import {
  buildContentRecapEmailBody,
  buildCreditAlertEmailBody,
  buildPublishingConnectionEmailBody,
  formatCredits,
} from '@helpers/email/system-email-templates.helper';
import { ConfigService } from '@libs/config/config.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable, type OnModuleInit } from '@nestjs/common';
import { FreeTrialEmailsService } from './free-trial-emails.service';
import {
  LIFECYCLE_MAINTENANCE_IDS,
  type LifecycleMaintenanceRequest,
  lifecycleMaintenanceWorkflows,
} from './lifecycle-email-maintenance-workflow';
import { completedEmailPeriod } from './lifecycle-email-period.util';
import {
  LifecycleEmailWorkService,
  PAID_CREDIT_REFERENCE_PREFIX,
} from './lifecycle-email-work.service';
import { LifecycleEmailWorkflowService } from './lifecycle-email-workflow.service';
import {
  GENERATED_CONTENT_FILTER,
  SystemEmailEligibilityService,
} from './system-email-eligibility.service';

const TRAILING_SLASHES_PATTERN = /\/+$/;

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
/**
 * A balance that simply sits below the threshold is not news. Only an
 * escalation (low then exhausted) breaks the cooldown; repeating the same tier
 * waits a week.
 */
const CREDIT_ALERT_COOLDOWN_MS = 7 * DAY_MS;
/** Stands in for the body while the action link is swapped for its tracking placeholder. */
const EMAIL_BODY_SLOT = '<!--genfeed-email-body-->';
/** Previews in one recap or reminder: two rows of three. */
const RECAP_PREVIEW_LIMIT = 6;
/** One member's top-level posts in a week; far above what anyone publishes. */
const RECAP_PUBLISHED_POST_LIMIT = 1000;
const CREDIT_ALERT_TEMPLATE_KEYS = ['credit-low', 'credit-exhausted'] as const;
@Traced()
@Injectable()
export class LifecycleEmailMaintenanceService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly runner: SystemWorkflowRunnerService,
    private readonly workflow: LifecycleEmailWorkflowService,
    private readonly emails: EmailPerformanceService,
    private readonly eligibility: SystemEmailEligibilityService,
    private readonly preferences: NotificationPreferenceService,
    private readonly queue: WorkflowExecutionQueueService,
    private readonly freeTrialEmails: FreeTrialEmailsService,
    private readonly lowCreditThreshold: LowCreditThresholdService,
    private readonly work: LifecycleEmailWorkService,
    private readonly emailMedia: EmailMediaUrlService,
  ) {}

  onModuleInit(): void {
    this.runner.registerAction(
      LIFECYCLE_MAINTENANCE_IDS.DISCOVER,
      ({ input }) => this.discover(input.request as { referenceDate: string }),
    );
    for (const [id, operation] of [
      [LIFECYCLE_MAINTENANCE_IDS.RECOVER, this.recover.bind(this)],
      [LIFECYCLE_MAINTENANCE_IDS.RECAP, this.recaps.bind(this)],
      [LIFECYCLE_MAINTENANCE_IDS.CREDITS, this.credits.bind(this)],
    ] as const) {
      this.runner.registerAction(id, async ({ context, input }) => {
        const request = input.request as LifecycleMaintenanceRequest;
        if (context.organizationId !== request.organizationId)
          throw new Error('Email maintenance tenant mismatch');
        if (!isSelfHostedDeployment()) await operation(request);
        return request;
      });
    }
    for (const definition of lifecycleMaintenanceWorkflows())
      this.runner.registerWorkflow(definition);
  }

  /**
   * Queues one hourly run for each organization with work to do. Idle
   * organizations get no job and no execution row.
   */
  private async discover(request: {
    referenceDate: string;
  }): Promise<{ count: number }> {
    if (isSelfHostedDeployment()) return { count: 0 };
    const referenceDate = new Date(request.referenceDate);
    const organizationIds = await this.work.findOrganizationIds(referenceDate);
    const hour = Math.floor(referenceDate.getTime() / HOUR_MS);
    let count = 0;
    for (let offset = 0; offset < organizationIds.length; offset += 100) {
      // tenant-scope-ignore: administrative discovery reads tenant identifiers only; each queued child supplies its canonical organization scope.
      const organizations = await this.prisma.organization.findMany({
        where: {
          id: { in: organizationIds.slice(offset, offset + 100) },
          isDeleted: false,
        },
        select: { id: true, userId: true },
        orderBy: { id: 'asc' },
      });
      for (const organization of organizations) {
        await this.queue.queueSystemWorkflow(
          {
            actionType: LIFECYCLE_MAINTENANCE_IDS.ORGANIZATION,
            canonicalId: LIFECYCLE_MAINTENANCE_IDS.ORGANIZATION,
            organizationId: organization.id,
            userId: organization.userId,
            source: 'system-email-tenant-schedule',
            inputValues: {
              request: {
                organizationId: organization.id,
                referenceDate: request.referenceDate,
              },
            },
          },
          `system-email-${organization.id}-${hour}`,
          {
            attempts: 3,
            dispatchClass: SystemWorkflowDispatchClass.BACKGROUND,
          },
        );
        count++;
      }
    }
    return { count };
  }

  async recover(request: LifecycleMaintenanceRequest): Promise<void> {
    let cursor: string | undefined;
    while (true) {
      const due = await this.prisma.lifecycleEmailDelivery.findMany({
        where: {
          status: {
            in: [
              LifecycleEmailDeliveryStatus.SCHEDULED,
              LifecycleEmailDeliveryStatus.FAILED,
            ],
          },
          scheduledFor: { lte: new Date(request.referenceDate) },
          OR: [
            {
              metadata: {
                path: ['organizationId'],
                equals: request.organizationId,
              },
            },
            {
              metadata: { path: ['organizationId'], equals: Prisma.AnyNull },
              user: {
                is: {
                  members: {
                    some: {
                      organizationId: request.organizationId,
                      isDeleted: false,
                      isActive: true,
                    },
                  },
                },
              },
            },
          ],
        },
        orderBy: { id: 'asc' },
        take: 100,
        cursor: cursor ? { id: cursor } : undefined,
        skip: cursor ? 1 : 0,
      });
      for (const row of due) {
        const metadata =
          row.metadata &&
          typeof row.metadata === 'object' &&
          !Array.isArray(row.metadata)
            ? row.metadata
            : {};
        if (!metadata.organizationId) {
          // tenant-scope-ignore: resolves the recipient's canonical (oldest) organization so exactly one tenant claims an org-less delivery; the row is discarded below unless it is this organization, and nothing is mutated before that check.
          const membership = await this.prisma.member.findFirst({
            where: { userId: row.userId, isDeleted: false, isActive: true },
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
            select: { organizationId: true },
          });
          if (membership?.organizationId !== request.organizationId) continue;
          await this.prisma.lifecycleEmailDelivery.update({
            where: { id: row.id },
            data: {
              metadata: { ...metadata, organizationId: request.organizationId },
            },
          });
        }
        const definition = getLifecycleSystemEmailDefinition(row.step);
        if (!definition) continue;
        await this.workflow.scheduleEmail(
          {
            organizationId: request.organizationId,
            userId: row.userId,
            sequence: definition.sequence,
            step: definition.step,
            triggerKey: row.triggerKey,
          },
          row.scheduledFor,
        );
      }
      if (due.length < 100) return;
      cursor = due[due.length - 1].id;
    }
  }

  async recaps(request: LifecycleMaintenanceRequest): Promise<void> {
    const now = new Date(request.referenceDate);
    const organization = await this.prisma.organization.findFirst({
      where: { id: request.organizationId, isDeleted: false },
      select: { slug: true },
    });
    if (!organization) return;
    let cursor: string | undefined;
    while (true) {
      const members = await this.prisma.member.findMany({
        where: {
          organizationId: request.organizationId,
          isDeleted: false,
          isActive: true,
        },
        select: { id: true, userId: true },
        orderBy: { id: 'asc' },
        take: 100,
        cursor: cursor ? { id: cursor } : undefined,
        skip: cursor ? 1 : 0,
      });
      for (const member of members) {
        const weeklyQueued = await this.sendRecap(
          request,
          member.userId,
          organization.slug,
          true,
        );
        if (!weeklyQueued || now.getUTCDay() !== 1)
          await this.sendRecap(
            request,
            member.userId,
            organization.slug,
            false,
          );
        if (!weeklyQueued || now.getUTCDay() !== 1)
          await this.connectionReminder(
            request,
            member.userId,
            organization.slug,
          );
      }
      if (members.length < 100) return;
      cursor = members[members.length - 1].id;
    }
  }

  private async sendRecap(
    request: LifecycleMaintenanceRequest,
    userId: string,
    organizationSlug: string,
    weekly: boolean,
  ): Promise<boolean> {
    const preference = await this.preferences.findForUser(
      userId,
      weekly ? 'content.weekly' : 'content.daily',
    );
    if (!preference.isEnabled) return false;
    const { start, end } = completedEmailPeriod(
      new Date(request.referenceDate),
      weekly,
    );
    const scope = {
      organizationId: request.organizationId,
      isDeleted: false,
      userId,
    };
    const [ingredients, articles] = await Promise.all([
      this.prisma.ingredient.findMany({
        where: {
          ...GENERATED_CONTENT_FILTER,
          ...scope,
          generationCompletedAt: { gte: start, lt: end },
        },
        select: {
          id: true,
          brandId: true,
          category: true,
          generationCompletedAt: true,
        },
        orderBy: { generationCompletedAt: 'desc' },
      }),
      this.prisma.article.findMany({
        where: { ...scope, generationCompletedAt: { gte: start, lt: end } },
        select: {
          id: true,
          brandId: true,
          label: true,
          status: true,
          generationCompletedAt: true,
        },
        orderBy: { generationCompletedAt: 'desc' },
      }),
    ]);
    const generated = new Set([
      ...ingredients.map((item) => `ingredient:${item.id}`),
      ...articles.map((item) => `article:${item.id}`),
    ]).size;
    if (generated < (weekly ? 5 : 1)) return false;
    const { publishedIds } = await this.resolvePublishedOutputs(
      request.organizationId,
      scope,
      ingredients.map(({ id }) => id),
      articles.map(({ id }) => id),
    );
    const publishedPostIds = await this.postsPublishedInPeriod(
      request.organizationId,
      scope,
      start,
      end,
    );
    const creditUsageBuckets = await Promise.all(
      creditUsageSignBuckets().map((sign) =>
        this.prisma.creditTransaction.groupBy({
          by: ['category'],
          where: scopedWhere(request.organizationId, {
            ...creditUsageWhere(),
            ...sign,
            actorUserId: userId,
            createdAt: { gte: start, lt: end },
          }),
          _sum: { amount: true },
        }),
      ),
    );
    // A period can refund more than it spent; that reads as no usage.
    const creditsUsed = Math.max(0, netCreditUsage(creditUsageBuckets.flat()));
    const engagement = await this.recapEngagement(
      request.organizationId,
      publishedPostIds,
    );
    const { destinationUrl, missingConnection } =
      await this.resolveRecapDestination(
        request.organizationId,
        organizationSlug,
        [...ingredients, ...articles].map(({ brandId }) => brandId),
      );
    const periodLabel = weekly ? 'week' : 'day';
    // Ingredients are already filtered to generated, live outputs; an archived
    // article was created this period but can no longer be published.
    const ready = new Set([
      ...ingredients.map(({ id }) => `ingredient:${id}`),
      ...articles
        .filter(({ status }) => status !== ArticleStatus.ARCHIVED)
        .map(({ id }) => `article:${id}`),
    ]);
    for (const key of publishedIds) ready.delete(key);
    const previews = this.recapPreviews(
      ingredients,
      articles,
      destinationUrl,
      request.organizationId,
    );
    const bodyHtml = buildContentRecapEmailBody({
      creditsUsed,
      generated,
      hasMissingConnection: missingConnection,
      interactions: engagement?.interactions,
      items: previews.slice(0, RECAP_PREVIEW_LIMIT),
      moreCount: Math.max(0, previews.length - RECAP_PREVIEW_LIMIT),
      period: weekly ? 'week' : 'day',
      periodRange: `${start.toISOString().slice(0, 10)} to ${new Date(end.getTime() - 1).toISOString().slice(0, 10)} (UTC)`,
      published: publishedPostIds.length,
      ready: ready.size,
      views: engagement?.views,
    });
    await this.queueProductEmail({
      request,
      userId,
      topic: weekly ? 'content.weekly' : 'content.daily',
      templateKey: weekly ? 'content-weekly' : 'content-daily',
      key: `${weekly ? 'week' : 'day'}:${userId}:${start.toISOString()}`,
      subject: `Your Genfeed ${periodLabel}: ${generated} pieces created`,
      bodyHtml,
      preheader: `${generated} created, ${publishedPostIds.length} published, ${formatCredits(creditsUsed)} credits used.`,
      destinationUrl,
      actionLabel: missingConnection
        ? 'Connect and publish'
        : 'Review your content',
      goal: missingConnection ? 'connect_account' : 'publish_content',
      periodStart: start.toISOString(),
      periodEnd: end.toISOString(),
    });
    return true;
  }

  /**
   * Views and interactions across the period's published posts. `undefined`
   * when no post has a measurement yet; a metric is `null` when every
   * measurement left it unset.
   */
  private async recapEngagement(
    organizationId: string,
    postIds: string[],
  ): Promise<
    { interactions: number | null; views: number | null } | undefined
  > {
    if (!postIds.length) return undefined;
    const metrics = await this.prisma.contentPerformance.findMany({
      where: {
        organizationId,
        isDeleted: false,
        postId: { in: postIds },
        measuredAt: { not: null },
      },
      select: {
        postId: true,
        views: true,
        likes: true,
        comments: true,
        shares: true,
      },
      distinct: ['postId'],
      orderBy: { measuredAt: 'desc' },
    });
    if (!metrics.length) return undefined;
    const views = metrics.some((row) => row.views !== null)
      ? metrics.reduce((sum, row) => sum + (row.views ?? 0), 0)
      : null;
    const interactions = metrics.some(
      (row) =>
        row.likes !== null || row.comments !== null || row.shares !== null,
    )
      ? metrics.reduce(
          (sum, row) =>
            sum + (row.likes ?? 0) + (row.comments ?? 0) + (row.shares ?? 0),
          0,
        )
      : null;
    return { interactions, views };
  }

  /** Every output of the period as a preview tile, newest completion first. */
  private recapPreviews(
    ingredients: Array<{
      id: string;
      category: string;
      generationCompletedAt: Date | null;
    }>,
    articles: Array<{ label: string; generationCompletedAt: Date | null }>,
    destinationUrl: string,
    organizationId: string,
  ): EmailThumbnail[] {
    return [
      ...ingredients.map((item) => ({
        completedAt: item.generationCompletedAt,
        thumbnail: this.ingredientThumbnail(
          item,
          destinationUrl,
          organizationId,
        ),
      })),
      ...articles.map((article) => ({
        completedAt: article.generationCompletedAt,
        thumbnail: {
          href: destinationUrl,
          kind: 'article',
          label: article.label,
        } satisfies EmailThumbnail,
      })),
    ]
      .sort(
        (left, right) =>
          (right.completedAt?.getTime() ?? 0) -
          (left.completedAt?.getTime() ?? 0),
      )
      .map(({ thumbnail }) => thumbnail);
  }

  /**
   * Posts that went out during the period, whatever they carry. "Published" in
   * the recap answers "what did I put out this week", so a text post, a thread
   * or a post of media made before the period counts; matching only the
   * period's own outputs read 0 for a week of published posts. A thread's
   * replies are children of its head post and are left out.
   */
  private async postsPublishedInPeriod(
    organizationId: string,
    scope: Record<string, unknown>,
    start: Date,
    end: Date,
  ): Promise<string[]> {
    const posts = await this.prisma.post.findMany({
      where: scopedWhere(organizationId, {
        ...scope,
        ...postExecutionStateReadFilter(TargetExecutionState.PUBLISHED),
        parentId: null,
        // Some publishers stamp only `publicationDate` and leave `publishedAt` null.
        OR: [
          { publishedAt: { gte: start, lt: end } },
          { publishedAt: null, publicationDate: { gte: start, lt: end } },
        ],
      }),
      select: { id: true },
      orderBy: { id: 'asc' },
      take: RECAP_PUBLISHED_POST_LIMIT,
    });
    return posts.map(({ id }) => id);
  }

  /**
   * Which of the period's outputs already reached a published post. A post can
   * reference an output directly or through its ingredient join, so both are
   * folded into one set of `kind:id` keys.
   */
  private async resolvePublishedOutputs(
    organizationId: string,
    scope: Record<string, unknown>,
    ingredientIds: string[],
    articleIds: string[],
  ): Promise<{ publishedIds: Set<string> }> {
    const ownedIngredients = {
      id: { in: ingredientIds },
      organizationId,
      isDeleted: false,
    };
    const published = await this.prisma.post.findMany({
      where: scopedWhere(organizationId, {
        ...scope,
        ...postExecutionStateReadFilter(TargetExecutionState.PUBLISHED),
        OR: [
          { entityIngredientId: { in: ingredientIds } },
          { entityArticleId: { in: articleIds } },
          { ingredientLinks: { some: { ingredient: ownedIngredients } } },
        ],
      }),
      select: {
        id: true,
        entityIngredientId: true,
        entityArticleId: true,
        ingredientLinks: {
          select: { ingredientId: true },
          where: { ingredient: ownedIngredients },
        },
      },
    });
    const publishedIds = new Set<string>();
    for (const post of published) {
      if (
        post.entityIngredientId &&
        ingredientIds.includes(post.entityIngredientId)
      )
        publishedIds.add(`ingredient:${post.entityIngredientId}`);
      if (post.entityArticleId && articleIds.includes(post.entityArticleId))
        publishedIds.add(`article:${post.entityArticleId}`);
      for (const link of post.ingredientLinks)
        publishedIds.add(`ingredient:${link.ingredientId}`);
    }
    return { publishedIds };
  }

  /**
   * Points the recap at the brand that needs attention: the first one without a
   * publishing connection, otherwise any brand that produced content.
   */
  private async resolveRecapDestination(
    organizationId: string,
    organizationSlug: string,
    brandIds: Array<string | null>,
  ): Promise<{ destinationUrl: string; missingConnection: boolean }> {
    const brands = new Set(brandIds.filter((id): id is string => !!id));
    let missingConnection = false;
    let destinationBrandId: string | undefined;
    for (const brandId of brands)
      if (!(await this.eligibility.hasConnection(organizationId, brandId))) {
        missingConnection = true;
        destinationBrandId ??= brandId;
      }
    const destinationBrand = await this.prisma.brand.findFirst({
      where: {
        organizationId,
        isDeleted: false,
        id: destinationBrandId ?? [...brands][0],
      },
      select: { slug: true },
    });
    const organizationPath = encodeURIComponent(organizationSlug);
    return {
      destinationUrl: destinationBrand
        ? `${this.appUrl()}${
            missingConnection
              ? createBrandAppRoute(
                  organizationPath,
                  encodeURIComponent(destinationBrand.slug),
                  getConnectorsLandingPath('socials'),
                )
              : createBrandAppRoute(
                  organizationPath,
                  encodeURIComponent(destinationBrand.slug),
                  APP_ROUTES.STUDIO.PLAYGROUND,
                )
          }`
        : `${this.appUrl()}/${organizationPath}`,
      missingConnection,
    };
  }

  private async connectionReminder(
    request: LifecycleMaintenanceRequest,
    userId: string,
    organizationSlug: string,
  ): Promise<void> {
    if (
      !(await this.preferences.findForUser(userId, 'publishing.connection'))
        .isEnabled
    )
      return;
    const now = new Date(request.referenceDate);
    const [ingredients, articles] = await Promise.all([
      this.prisma.ingredient.findMany({
        where: scopedWhere(request.organizationId, {
          ...GENERATED_CONTENT_FILTER,
          userId,
          generationCompletedAt: {
            gte: new Date(now.getTime() - 7 * DAY_MS),
            lt: new Date(now.getTime() - DAY_MS),
          },
          brandId: { not: null },
        }),
        select: { brandId: true },
        distinct: ['brandId'],
      }),
      this.prisma.article.findMany({
        where: {
          organizationId: request.organizationId,
          isDeleted: false,
          userId,
          brandId: { not: null },
          generationCompletedAt: {
            gte: new Date(now.getTime() - 7 * DAY_MS),
            lt: new Date(now.getTime() - DAY_MS),
          },
        },
        select: { brandId: true },
        distinct: ['brandId'],
      }),
    ]);
    const items = [
      ...new Map(
        [...ingredients, ...articles].map((item) => [item.brandId, item]),
      ).values(),
    ];
    for (const item of items) {
      if (
        !item.brandId ||
        (await this.eligibility.hasConnection(
          request.organizationId,
          item.brandId,
        ))
      )
        continue;
      const brand = await this.prisma.brand.findFirst({
        where: {
          id: item.brandId,
          organizationId: request.organizationId,
          isDeleted: false,
        },
        select: { slug: true, label: true },
      });
      if (!brand) continue;
      const destinationUrl = `${this.appUrl()}${createBrandAppRoute(encodeURIComponent(organizationSlug), encodeURIComponent(brand.slug), APP_ROUTES.SETTINGS.PROFILE)}`;
      const waitingWhere = {
        ...GENERATED_CONTENT_FILTER,
        brandId: item.brandId,
        generationCompletedAt: {
          gte: new Date(now.getTime() - 7 * DAY_MS),
          lt: new Date(now.getTime() - DAY_MS),
        },
        userId,
      };
      const [waitingIngredients, waitingIngredientCount, waitingArticleCount] =
        await Promise.all([
          this.prisma.ingredient.findMany({
            where: scopedWhere(request.organizationId, waitingWhere),
            select: { id: true, brandId: true, category: true },
            orderBy: { generationCompletedAt: 'desc' },
            take: RECAP_PREVIEW_LIMIT,
          }),
          this.prisma.ingredient.count({
            where: scopedWhere(request.organizationId, waitingWhere),
          }),
          this.prisma.article.count({
            where: {
              organizationId: request.organizationId,
              isDeleted: false,
              userId,
              brandId: item.brandId,
              generationCompletedAt: waitingWhere.generationCompletedAt,
            },
          }),
        ]);
      const waitingCount = waitingIngredientCount + waitingArticleCount;
      const waiting = waitingIngredients.map((ingredient) =>
        this.ingredientThumbnail(
          ingredient,
          destinationUrl,
          request.organizationId,
        ),
      );
      const period = completedEmailPeriod(now, true).end.toISOString();
      await this.queueProductEmail({
        request,
        userId,
        topic: 'publishing.connection',
        templateKey: 'publishing-connection',
        key: `connection:${userId}:${item.brandId}:${period}`,
        subject: `Your ${brand.label} content is ready to publish`,
        bodyHtml: buildPublishingConnectionEmailBody({
          brandLabel: brand.label,
          items: waiting.slice(0, RECAP_PREVIEW_LIMIT),
          waitingCount: waitingCount,
        }),
        preheader:
          'You have generated content waiting for a publishing destination.',
        destinationUrl,
        actionLabel: 'Connect Account',
        goal: 'connect_account',
        brandId: item.brandId,
      });
    }
  }

  async credits(request: LifecycleMaintenanceRequest): Promise<void> {
    // A balance alert has a multi-day cooldown, so the hourly run is plenty.
    // Free-trial "ends in 24 hours" / "has ended" notices for never-paid
    // organizations. Hourly is precise enough for a 72-hour window.
    await this.freeTrialEmails.sendDueTrialNotices(
      request.organizationId,
      new Date(request.referenceDate),
    );
    const [balance, organization] = await Promise.all([
      this.prisma.creditBalance.findFirst({
        where: { organizationId: request.organizationId, isDeleted: false },
        select: { balance: true, heldAmount: true },
      }),
      this.prisma.organization.findFirst({
        where: { id: request.organizationId, isDeleted: false },
        select: {
          userId: true,
          slug: true,
          billingAccount: {
            select: {
              members: {
                where: {
                  isDeleted: false,
                  role: BillingAccountMemberRole.OWNER,
                },
                select: { userId: true },
                orderBy: { createdAt: 'asc' },
                take: 1,
              },
            },
          },
        },
      }),
    ]);
    if (!balance || !organization) return;
    const spendable = balance.balance - balance.heldAmount;
    // Only a customer who has paid is running low. Spending the free signup
    // grant is expected, so an organization with no Stripe-backed grant
    // (checkout session, subscription initial grant or invoice) gets no alert.
    const paidGrant = await this.prisma.creditTransaction.findFirst({
      where: {
        organizationId: request.organizationId,
        isDeleted: false,
        amount: { gt: 0 },
        referenceId: { not: null },
        referenceType: { startsWith: PAID_CREDIT_REFERENCE_PREFIX },
      },
      select: { id: true },
    });
    if (!paidGrant) return;
    const exhausted = spendable <= 0;
    // "Low" is relative to what the organization buys
    // (`LowCreditThresholdService`): 10% of its latest paid grant, never below
    // one default image. A fixed 1000 credits made every small pack "low"
    // forever and let a large plan drain far past it unnoticed.
    const { threshold: lowCreditThreshold } = exhausted
      ? { threshold: null }
      : await this.lowCreditThreshold.resolve(request.organizationId);
    if (
      !exhausted &&
      (lowCreditThreshold === null || spendable >= lowCreditThreshold)
    )
      return;
    const recipientId =
      organization.billingAccount?.members[0]?.userId ?? organization.userId;
    // One lookup across both tiers: a separate per-template window let a
    // balance dipping to zero send both emails the same day.
    const recentAlert = await this.prisma.emailMessage.findFirst({
      where: {
        organizationId: request.organizationId,
        isDeleted: false,
        userId: recipientId,
        templateKey: { in: [...CREDIT_ALERT_TEMPLATE_KEYS] },
        createdAt: {
          gt: new Date(
            new Date(request.referenceDate).getTime() -
              CREDIT_ALERT_COOLDOWN_MS,
          ),
        },
      },
      orderBy: { createdAt: 'desc' },
      select: { templateKey: true },
    });
    const hasEscalated = exhausted && recentAlert?.templateKey === 'credit-low';
    if (recentAlert && !hasEscalated) return;
    await this.queueProductEmail({
      request,
      userId: recipientId,
      topic: 'billing.credits',
      templateKey: exhausted ? 'credit-exhausted' : 'credit-low',
      key: `credits:${exhausted ? 'empty' : 'low'}:${new Date(request.referenceDate).toISOString().slice(0, 10)}`,
      // The cooldown above owns repeat suppression; this key only guards
      // against the same tick running twice.
      subject: exhausted
        ? 'Your Genfeed credits are used up'
        : 'Your Genfeed credits are running low',
      bodyHtml: buildCreditAlertEmailBody({
        isExhausted: exhausted,
        spendable,
      }),
      preheader: `You have ${formatCredits(Math.max(0, spendable))} credits available.`,
      destinationUrl: `${this.appUrl()}${createOrganizationAppRoute(encodeURIComponent(organization.slug), APP_ROUTES.SETTINGS.CREDITS)}`,
      actionLabel: 'Add credits',
      goal: 'buy_credits',
      ...(lowCreditThreshold === null ? {} : { lowCreditThreshold }),
    });
  }

  private async queueProductEmail(input: {
    request: LifecycleMaintenanceRequest;
    userId: string;
    topic: string;
    templateKey: string;
    key: string;
    subject: string;
    bodyHtml: string;
    preheader: string;
    destinationUrl: string;
    actionLabel: string;
    goal: 'connect_account' | 'publish_content' | 'buy_credits';
    brandId?: string;
    lowCreditThreshold?: number;
    periodStart?: string;
    periodEnd?: string;
  }): Promise<void> {
    // Only the primary action is tracked as a CTA visit. The body goes in
    // after the swap so preview tiles that open the same page keep their link.
    const html = buildSystemEmailHtml({
      appUrl: this.appUrl(),
      title: input.subject,
      preheader: input.preheader,
      bodyHtml: EMAIL_BODY_SLOT,
      action: { label: input.actionLabel, url: input.destinationUrl },
      footerNote:
        'Manage these emails in your Genfeed notification preferences.',
    })
      .replaceAll(
        `href="${escapeSystemEmailHtml(input.destinationUrl)}"`,
        'href="{{emailActionUrl}}"',
      )
      .replace(EMAIL_BODY_SLOT, () => input.bodyHtml);
    await this.emails.queueEmail({
      organizationId: input.request.organizationId,
      userId: input.userId,
      topic: input.topic,
      templateKey: input.templateKey,
      idempotencyKey: `product:${input.request.organizationId}:${input.key}`,
      subject: input.subject,
      html,
      destinationUrl: input.destinationUrl,
      goal: input.goal,
      policyData: {
        ...(input.brandId ? { brandId: input.brandId } : {}),
        ...(input.lowCreditThreshold === undefined
          ? {}
          : { lowCreditThreshold: input.lowCreditThreshold }),
        ...(input.periodStart ? { periodStart: input.periodStart } : {}),
        ...(input.periodEnd ? { periodEnd: input.periodEnd } : {}),
      },
    });
  }

  /**
   * Preview tile for a generated asset. An image or a video still shows through
   * the stable email media link (a signed CDN URL would be dead by the time the
   * email is opened); audio has no still and draws as a waveform tile.
   */
  private ingredientThumbnail(
    item: { id: string; category: string },
    href: string,
    organizationId: string,
  ): EmailThumbnail {
    const imageUrl = this.emailMedia.previewUrl(item, organizationId);
    if (item.category === IngredientCategory.VIDEO)
      return { href, imageUrl, kind: 'video' };
    if (item.category === IngredientCategory.IMAGE)
      return { href, imageUrl, kind: 'image' };
    return { href, kind: 'audio' };
  }

  private appUrl(): string {
    return (
      this.config.get('GENFEEDAI_APP_URL') ?? 'https://app.genfeed.ai'
    ).replace(TRAILING_SLASHES_PATTERN, '');
  }
}
