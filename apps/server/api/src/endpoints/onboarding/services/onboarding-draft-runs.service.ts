import { createHash } from 'node:crypto';
import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { toContentRunJsonValue } from '@api/collections/content-runs/utils/content-run-data.util';
import type { OnboardingMissingMedia } from '@api/endpoints/onboarding/onboarding.interfaces';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { readUsableCdnAssetUrl } from '@api/services/agent-orchestrator/tools/agent-media-generation-response-readers';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { ContentRunStatus } from '@genfeedai/contracts';
import {
  ONBOARDING_CAMPAIGN_IMAGE_SLOTS,
  ONBOARDING_DRAFT_PLATFORMS,
  ONBOARDING_MAX_DRAFT_REWRITES,
  ONBOARDING_MAX_DRAFT_ROUNDS,
  ONBOARDING_MAX_MEDIA_RETRIES,
} from '@genfeedai/contracts/constants';
import type {
  IOnboardingDraftRun,
  IOnboardingFirstDraft,
  IOnboardingFirstDraftsResult,
  OnboardingDraftPlatform,
} from '@genfeedai/contracts/interfaces';
import type { ContentRun, IngredientStatus } from '@genfeedai/prisma';
import { ConfigService } from '@libs/config/config.service';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { z } from 'zod';

const resultSchema = z.object({
  drafts: z.array(
    z.object({
      firstComment: z.string().optional(),
      isProvisional: z.boolean(),
      platform: z.enum(['twitter', 'instagram', 'tiktok', 'linkedin']),
      postId: z.string(),
      receiptId: z.string(),
      requestKey: z.string(),
      text: z.string(),
    }),
  ),
  imageIngredientId: z.string().nullable(),
  imageUrl: z.string().nullable(),
  requestKey: z.string().nullable(),
  status: z.enum(['ready', 'partial', 'unavailable']),
  campaignImages: z
    .array(
      z.object({
        aspectRatio: z.string(),
        id: z.string(),
        ingredientId: z.string().nullable(),
        platform: z.enum(['twitter', 'instagram', 'tiktok', 'linkedin']),
        status: z.enum(['pending', 'ready', 'failed', 'needs_credits']),
        url: z.string().nullable(),
      }),
    )
    .optional(),
});

const READY_INGREDIENT_STATUSES: IngredientStatus[] = [
  'GENERATED',
  'UPLOADED',
  'VALIDATED',
];
const legacyArtifactSchema = z.object({
  artifact: z.object({ kind: z.literal('post'), id: z.string() }),
});
const configSchema = z.object({
  surface: z.literal('onboarding'),
  mediaRetries: z.number().int().min(0).default(0),
  draftRewrites: z.record(z.string(), z.number().int().min(0)).default({}),
  result: resultSchema.nullable(),
});

/** What a run has already spent: media retries and per-channel rewrites. */
interface OnboardingRunAllowance {
  draftRewrites: Partial<Record<OnboardingDraftPlatform, number>>;
  mediaRetries: number;
}

const NO_ALLOWANCE_SPENT: OnboardingRunAllowance = {
  draftRewrites: {},
  mediaRetries: 0,
};

@Traced()
@Injectable()
export class OnboardingDraftRunsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  private configFor(
    result: IOnboardingFirstDraftsResult | null,
    spent: OnboardingRunAllowance = NO_ALLOWANCE_SPENT,
  ) {
    return toContentRunJsonValue({
      surface: 'onboarding',
      mediaRetries: spent.mediaRetries,
      draftRewrites: spent.draftRewrites,
      brief: { angle: 'First posts' },
      variants: (result?.drafts ?? []).map((draft) => ({
        id: draft.postId,
        platform: draft.platform,
        content: draft.text,
        status: 'draft',
        type: result?.imageIngredientId ? 'image' : 'text',
        assetIds: this.assetIdsFor(draft.platform, result),
        metadata: { source: 'onboarding', receiptId: draft.receiptId },
      })),
      result,
    });
  }

  /** The images a platform's draft carries: its own derived images, else the master. */
  private assetIdsFor(
    platform: IOnboardingFirstDraft['platform'],
    result: IOnboardingFirstDraftsResult | null,
  ): string[] {
    const own = (result?.campaignImages ?? []).filter(
      (image) => image.platform === platform && image.ingredientId,
    );
    if (own.length) return own.map((image) => image.ingredientId as string);
    return result?.imageIngredientId ? [result.imageIngredientId] : [];
  }

  async latest(
    user: AuthenticatedUser,
    brandId: string,
  ): Promise<IOnboardingDraftRun | null> {
    const row = await this.findLatestRow(user, brandId);
    if (!row) return this.recoverLegacy(user, brandId);
    return this.project(user, brandId, row);
  }

  private findLatestRow(user: AuthenticatedUser, brandId: string) {
    return this.prisma.contentRun.findFirst({
      where: {
        organizationId: String(user.organizationId),
        brandId,
        isDeleted: false,
        config: { path: ['surface'], equals: 'onboarding' },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  /** The run as the client sees it: media state is read from the assets themselves. */
  private async project(
    user: AuthenticatedUser,
    brandId: string,
    row: ContentRun,
  ): Promise<IOnboardingDraftRun> {
    const config = configSchema.parse(row.config);
    let isImageProcessing = false;
    if (config.result?.imageIngredientId) {
      const image = await this.prisma.ingredient.findFirst({
        where: {
          id: config.result.imageIngredientId,
          organizationId: String(user.organizationId),
          brandId,
          isDeleted: false,
        },
        select: { s3Key: true, status: true },
      });
      isImageProcessing = image?.status === 'PROCESSING';
      config.result.imageUrl =
        image && ['GENERATED', 'UPLOADED', 'VALIDATED'].includes(image.status)
          ? (readUsableCdnAssetUrl(image, this.config.ingredientsEndpoint) ??
            null)
          : null;
    }
    let hasPendingCampaignImage = false;
    if (config.result?.campaignImages?.length) {
      const ids = config.result.campaignImages.flatMap((image) =>
        image.ingredientId ? [image.ingredientId] : [],
      );
      const rows = ids.length
        ? await this.prisma.ingredient.findMany({
            where: {
              id: { in: ids },
              organizationId: String(user.organizationId),
              brandId,
              isDeleted: false,
            },
            select: { id: true, s3Key: true, status: true },
          })
        : [];
      for (const image of config.result.campaignImages) {
        if (!image.ingredientId) {
          hasPendingCampaignImage ||= image.status === 'pending';
          continue;
        }
        const row = rows.find((item) => item.id === image.ingredientId);
        const url =
          row && READY_INGREDIENT_STATUSES.includes(row.status)
            ? (readUsableCdnAssetUrl(row, this.config.ingredientsEndpoint) ??
              null)
            : null;
        image.url = url;
        image.status = url
          ? 'ready'
          : row?.status === 'PROCESSING'
            ? 'pending'
            : 'failed';
        hasPendingCampaignImage ||= image.status === 'pending';
      }
    }
    if (config.result)
      await this.attachReadyAssets(user, brandId, row.id, config.result);
    const verdicts = await this.readVerdicts(user, brandId, config.result);
    return {
      id: row.id,
      draftRewritesRemaining: Object.fromEntries(
        ONBOARDING_DRAFT_PLATFORMS.map((platform) => [
          platform,
          Math.max(
            0,
            ONBOARDING_MAX_DRAFT_REWRITES -
              (config.draftRewrites[platform] ?? 0),
          ),
        ]),
      ) as IOnboardingDraftRun['draftRewritesRemaining'],
      mediaRetriesRemaining: Math.max(
        0,
        ONBOARDING_MAX_MEDIA_RETRIES - config.mediaRetries,
      ),
      result: config.result,
      verdicts,
      status:
        row.status === ContentRunStatus.COMPLETED &&
        !isImageProcessing &&
        !hasPendingCampaignImage
          ? 'complete'
          : row.status === ContentRunStatus.FAILED ||
              Date.now() - row.updatedAt.getTime() > 10 * 60_000
            ? 'interrupted'
            : 'running',
    };
  }

  private async readVerdicts(
    user: AuthenticatedUser,
    brandId: string,
    result: IOnboardingFirstDraftsResult | null,
  ): Promise<IOnboardingDraftRun['verdicts']> {
    const feedback = await this.prisma.brandedGenerationFeedback.findMany({
      where: {
        organizationId: String(user.organizationId),
        brandId,
        isDeleted: false,
        actorId: String(user.id),
        receiptId: {
          in: result?.drafts.map((draft) => draft.receiptId) ?? [],
        },
      },
      select: { receiptId: true, rating: true },
    });
    const verdicts: IOnboardingDraftRun['verdicts'] = {};
    for (const draft of result?.drafts ?? []) {
      const rating = feedback.find(
        (entry) => entry.receiptId === draft.receiptId,
      )?.rating;
      if (rating === 'up' || rating === 'down') verdicts[draft.postId] = rating;
    }
    return verdicts;
  }

  private async recoverLegacy(
    user: AuthenticatedUser,
    brandId: string,
  ): Promise<IOnboardingDraftRun | null> {
    const organizationId = String(user.organizationId);
    const receipts = await this.prisma.brandedGenerationReceipt.findMany({
      where: {
        organizationId,
        brandId,
        isDeleted: false,
        surface: 'onboarding',
      },
      orderBy: { createdAt: 'desc' },
      take: 32,
      select: { id: true, requestKey: true, state: true, projection: true },
    });
    if (!receipts.length) return null;
    const boundReceipts = receipts.map((receipt) => {
      const parsed = legacyArtifactSchema.safeParse(receipt.projection);
      return {
        ...receipt,
        postId: parsed.success ? parsed.data.artifact.id : null,
      };
    });
    const posts = await this.prisma.post.findMany({
      where: {
        organizationId,
        brandId,
        isDeleted: false,
        OR: [
          {
            brandedReceiptId: {
              in: boundReceipts.map((receipt) => receipt.id),
            },
          },
          {
            id: {
              in: boundReceipts.flatMap((receipt) =>
                receipt.postId ? [receipt.postId] : [],
              ),
            },
          },
        ],
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        platform: true,
        description: true,
        brandedReceiptId: true,
      },
    });
    const drafts: IOnboardingFirstDraftsResult['drafts'] = [];
    for (const post of posts) {
      const platform = post.platform;
      if (
        platform !== 'twitter' &&
        platform !== 'instagram' &&
        platform !== 'tiktok' &&
        platform !== 'linkedin'
      )
        continue;
      if (drafts.some((draft) => draft.platform === platform)) continue;
      const receipt = boundReceipts.find(
        (item) => item.id === post.brandedReceiptId || item.postId === post.id,
      );
      if (!receipt) continue;
      drafts.push({
        postId: post.id,
        text: post.description,
        platform,
        receiptId: receipt.id,
        requestKey: receipt.requestKey,
        isProvisional: receipt.state !== 'ready',
      });
    }
    const result: IOnboardingFirstDraftsResult = {
      drafts,
      imageIngredientId: null,
      imageUrl: null,
      requestKey:
        drafts.find((draft) => draft.platform === 'twitter')?.requestKey ??
        null,
      status: drafts.length ? 'partial' : 'unavailable',
    };
    const id =
      'onboarding-legacy-' +
      createHash('sha256')
        .update(JSON.stringify([organizationId, brandId]))
        .digest('hex');
    await this.prisma.contentRun.createMany({
      data: [
        {
          id,
          organizationId,
          brandId,
          status: ContentRunStatus.COMPLETED,
          config: this.configFor(result),
        },
      ],
      skipDuplicates: true,
    });
    return {
      id,
      draftRewritesRemaining: Object.fromEntries(
        ONBOARDING_DRAFT_PLATFORMS.map((platform) => [
          platform,
          ONBOARDING_MAX_DRAFT_REWRITES,
        ]),
      ) as IOnboardingDraftRun['draftRewritesRemaining'],
      mediaRetriesRemaining: ONBOARDING_MAX_MEDIA_RETRIES,
      status: 'complete',
      result,
      verdicts: await this.readVerdicts(user, brandId, result),
    };
  }

  private async attachReadyAssets(
    user: AuthenticatedUser,
    brandId: string,
    runId: string,
    result: IOnboardingFirstDraftsResult,
  ): Promise<void> {
    const organizationId = String(user.organizationId);
    for (const draft of result.drafts) {
      const ingredientIds = await this.readReadyIngredientIds(
        organizationId,
        brandId,
        draft.platform,
        result,
      );
      if (!ingredientIds.length) continue;
      const post = await this.prisma.post.updateMany({
        where: {
          id: draft.postId,
          organizationId,
          brandId,
          isDeleted: false,
          status: 'draft',
          description: draft.text,
          contentRunId: null,
          ingredientLinks: { none: {} },
        },
        data: { contentRunId: runId, category: 'IMAGE' },
      });
      if (post.count)
        await this.prisma.postIngredient.createMany({
          data: ingredientIds.map((ingredientId, position) => ({
            postId: draft.postId,
            ingredientId,
            organizationId,
            position,
          })),
          skipDuplicates: true,
        });
    }
  }

  /**
   * What a draft carries once its images have settled: its own derived images,
   * or the master when none of them came back. Nothing until every one of the
   * platform's images has finished, so a post is linked once and never half.
   */
  private async readReadyIngredientIds(
    organizationId: string,
    brandId: string,
    platform: IOnboardingFirstDraft['platform'],
    result: IOnboardingFirstDraftsResult,
  ): Promise<string[]> {
    const own = (result.campaignImages ?? []).filter(
      (image) => image.platform === platform,
    );
    if (own.some((image) => image.status === 'pending')) return [];
    const wanted = own.some((image) => image.ingredientId)
      ? own.flatMap((image) => (image.ingredientId ? [image.ingredientId] : []))
      : result.imageIngredientId
        ? [result.imageIngredientId]
        : [];
    if (!wanted.length) return [];
    const ready = await this.prisma.ingredient.findMany({
      where: {
        id: { in: wanted },
        organizationId,
        brandId,
        isDeleted: false,
        status: { in: READY_INGREDIENT_STATUSES },
      },
      select: { id: true },
    });
    const readyIds = new Set(ready.map((ingredient) => ingredient.id));
    const available = wanted.filter((id) => readyIds.has(id));
    return available.length || !result.imageIngredientId
      ? available
      : readyIds.has(result.imageIngredientId)
        ? [result.imageIngredientId]
        : [];
  }

  /**
   * Regenerates the master or platform images a finished run is missing, once per call and
   * at most ONBOARDING_MAX_MEDIA_RETRIES times per run. The text drafts and any
   * media that came back are never touched. The run row is claimed by comparing
   * the `updatedAt` just read, so two tabs cannot both start the same retry.
   */
  async retryMedia(
    user: AuthenticatedUser,
    brandId: string,
    generate: (
      missing: OnboardingMissingMedia,
      result: IOnboardingFirstDraftsResult,
      save: (result: IOnboardingFirstDraftsResult) => Promise<void>,
    ) => Promise<IOnboardingFirstDraftsResult>,
  ): Promise<IOnboardingFirstDraftsResult> {
    const organizationId = String(user.organizationId);
    const row = await this.findLatestRow(user, brandId);
    if (!row) throw new NotFoundException('Onboarding run');
    const run = await this.project(user, brandId, row);
    const result = run.result;
    if (!result?.drafts.length)
      throw new ConflictException('There are no saved drafts to add media to.');
    if (run.status === 'running')
      throw new ConflictException('Your media is still being created.');
    const missing: OnboardingMissingMedia = {
      campaign:
        result.campaignImages?.length !==
          ONBOARDING_CAMPAIGN_IMAGE_SLOTS.length ||
        result.campaignImages.some((image) => image.status !== 'ready'),
      image: !result.imageUrl,
    };
    if (!missing.image && !missing.campaign) return result;
    if (!run.mediaRetriesRemaining)
      throw new ConflictException(
        'This run has used all of its media retries.',
      );

    const spent: OnboardingRunAllowance = {
      draftRewrites: configSchema.parse(row.config).draftRewrites,
      mediaRetries:
        ONBOARDING_MAX_MEDIA_RETRIES - run.mediaRetriesRemaining + 1,
    };
    const next = structuredClone(result);
    if (missing.image) {
      next.imageIngredientId = null;
      next.imageUrl = null;
      next.campaignImages = [];
    }
    const claimed = await this.prisma.contentRun.updateMany({
      where: {
        id: row.id,
        organizationId,
        brandId,
        isDeleted: false,
        updatedAt: row.updatedAt,
      },
      data: {
        status: ContentRunStatus.RUNNING,
        config: this.configFor(next, spent),
      },
    });
    if (!claimed.count)
      throw new ConflictException('Your media is still being created.');

    let saved = next;
    const save = async (current: IOnboardingFirstDraftsResult) => {
      saved = current;
      await this.prisma.contentRun.updateMany({
        where: { id: row.id, organizationId, brandId, isDeleted: false },
        data: { config: this.configFor(current, spent) },
      });
      await this.attachReadyAssets(user, brandId, row.id, current);
    };
    // A retry that ends without media is a finished run, not an interrupted
    // one: the drafts are intact and a retry may remain.
    const finish = async (current: IOnboardingFirstDraftsResult) => {
      for (const image of current.campaignImages ?? [])
        if (image.status === 'pending' && !image.url) image.status = 'failed';
      await save(current);
      await this.prisma.contentRun.updateMany({
        where: { id: row.id, organizationId, brandId, isDeleted: false },
        data: { status: ContentRunStatus.COMPLETED },
      });
    };
    try {
      const finished = await generate(missing, next, save);
      await finish(finished);
      return finished;
    } catch (error) {
      await finish(saved);
      throw error;
    }
  }

  /**
   * Writes one channel's post again, at most ONBOARDING_MAX_DRAFT_REWRITES times
   * per channel per run. The other posts and all media are never touched, and a
   * failed attempt keeps the post it was meant to replace. The attempt is spent
   * when the run row is claimed, by comparing the `updatedAt` just read, so two
   * tabs cannot both start the same rewrite.
   */
  async rewriteDraft(
    user: AuthenticatedUser,
    brandId: string,
    platform: OnboardingDraftPlatform,
    write: (
      previous: IOnboardingFirstDraft | undefined,
    ) => Promise<IOnboardingFirstDraft>,
  ): Promise<IOnboardingFirstDraftsResult> {
    const organizationId = String(user.organizationId);
    const row = await this.findLatestRow(user, brandId);
    if (!row) throw new NotFoundException('Onboarding run');
    const run = await this.project(user, brandId, row);
    const result = run.result;
    if (!result)
      throw new ConflictException('There are no saved posts to write again.');
    if (run.status === 'running')
      throw new ConflictException('Your posts are still being written.');
    if (!run.draftRewritesRemaining[platform])
      throw new ConflictException('This channel has used all of its rewrites.');

    const config = configSchema.parse(row.config);
    const spent: OnboardingRunAllowance = {
      draftRewrites: {
        ...config.draftRewrites,
        [platform]: (config.draftRewrites[platform] ?? 0) + 1,
      },
      mediaRetries: config.mediaRetries,
    };
    const claimed = await this.prisma.contentRun.updateMany({
      where: {
        id: row.id,
        organizationId,
        brandId,
        isDeleted: false,
        updatedAt: row.updatedAt,
      },
      data: {
        status: ContentRunStatus.RUNNING,
        config: this.configFor(result, spent),
      },
    });
    if (!claimed.count)
      throw new ConflictException('Your posts are still being written.');

    const finish = (current: IOnboardingFirstDraftsResult) =>
      this.prisma.contentRun.updateMany({
        where: { id: row.id, organizationId, brandId, isDeleted: false },
        data: {
          status: ContentRunStatus.COMPLETED,
          config: this.configFor(current, spent),
        },
      });
    try {
      const previous = result.drafts.find(
        (draft) => draft.platform === platform,
      );
      const draft = await write(previous);
      const next = structuredClone(result);
      next.drafts = [
        ...next.drafts.filter((item) => item.platform !== platform),
        draft,
      ].sort(
        (left, right) =>
          ONBOARDING_DRAFT_PLATFORMS.indexOf(left.platform) -
          ONBOARDING_DRAFT_PLATFORMS.indexOf(right.platform),
      );
      // The X post is what a full redo links its replacement to.
      if (platform === 'twitter') next.requestKey = draft.requestKey;
      next.requestKey ??= next.drafts[0]?.requestKey ?? null;
      if (next.status === 'unavailable') next.status = 'partial';
      await finish(next);
      await this.attachReadyAssets(user, brandId, row.id, next);
      return next;
    } catch (error) {
      await finish(result);
      throw error;
    }
  }

  async execute(
    user: AuthenticatedUser,
    brandId: string,
    previousRequestKey: string | undefined,
    generate: (
      save: (result: IOnboardingFirstDraftsResult) => Promise<void>,
    ) => Promise<IOnboardingFirstDraftsResult>,
  ): Promise<IOnboardingFirstDraftsResult> {
    const organizationId = String(user.organizationId);
    const id = `onboarding-${createHash('sha256')
      .update(
        JSON.stringify([
          organizationId,
          brandId,
          previousRequestKey ?? 'first',
        ]),
      )
      .digest('hex')}`;
    const where = { id, organizationId, brandId, isDeleted: false };
    // Each round is its own run, so the number of rounds a brand has had is the
    // number of its runs that did not fail. A request that repeats a round
    // already saved is replayed below and never counts as another round.
    if (previousRequestKey) {
      const rounds = await this.prisma.contentRun.count({
        where: {
          organizationId,
          brandId,
          isDeleted: false,
          config: { path: ['surface'], equals: 'onboarding' },
          status: { not: ContentRunStatus.FAILED },
        },
      });
      if (
        rounds >= ONBOARDING_MAX_DRAFT_ROUNDS &&
        !(await this.prisma.contentRun.count({ where }))
      )
        throw new BadRequestException(
          'This brand has used every round of first drafts.',
        );
    }
    // A unique durable reservation prevents refreshes and concurrent tabs from
    // spending again. An interrupted request is recovered, never auto-retried.
    const created = await this.prisma.contentRun.createMany({
      data: [
        {
          id,
          organizationId,
          brandId,
          status: ContentRunStatus.RUNNING,
          config: this.configFor(null),
        },
      ],
      skipDuplicates: true,
    });
    if (!created.count) {
      const existing = await this.prisma.contentRun.findFirst({
        where,
        select: { config: true, status: true },
      });
      const config = configSchema.safeParse(existing?.config);
      if (
        existing?.status === ContentRunStatus.COMPLETED &&
        config.success &&
        config.data.result
      )
        return config.data.result;
      throw new ConflictException(
        'Recover the saved onboarding run before starting another.',
      );
    }
    let saved: IOnboardingFirstDraftsResult | null = null;
    const save = async (result: IOnboardingFirstDraftsResult) => {
      saved = result;
      await this.prisma.contentRun.updateMany({
        where: { id, organizationId, brandId, isDeleted: false },
        data: {
          config: this.configFor(result),
        },
      });
      await this.attachReadyAssets(user, brandId, id, result);
    };
    try {
      const result = await generate(save);
      await save(result);
      await this.prisma.contentRun.updateMany({
        where: { id, organizationId, brandId, isDeleted: false },
        data: { status: ContentRunStatus.COMPLETED },
      });
      return result;
    } catch (error) {
      await this.prisma.contentRun.updateMany({
        where: { id, organizationId, brandId, isDeleted: false },
        data: {
          status: ContentRunStatus.FAILED,
          config: this.configFor(saved),
        },
      });
      throw error;
    }
  }
}
