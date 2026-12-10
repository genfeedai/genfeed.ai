import type { VideoGenerationContext } from '@api/collections/videos/services/video-generation.types';
import {
  generationQuoteGroupMetadataSchema,
  generationQuoteGroupReceiptSchema,
} from '@api/helpers/utils/credits/generation-quote-group.schema';
import {
  generationUsageReceiptSchema,
  submittedGenerationMetadataSchema,
} from '@api/helpers/utils/credits/generation-submission-evidence.schema';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { IngredientCategory, IngredientStatus } from '@genfeedai/contracts';
import {
  MEDIA_GENERATION_GROUP_WORKLOAD_TYPE,
  MEDIA_GENERATION_WORKLOAD_TYPE,
} from '@genfeedai/contracts/constants';
import type {
  Ingredient,
  Prisma,
  VideoGenerationDispatch,
} from '@genfeedai/prisma';
import { Traced } from '@libs/tracing/traced';
import { ConflictException, Inject, Injectable } from '@nestjs/common';

type DispatchContext = {
  createVideoDto: Pick<
    VideoGenerationContext['createVideoDto'],
    'sourceActionId' | 'outputs'
  >;
  user: Pick<VideoGenerationContext['user'], 'organizationId'>;
  ingredientData: Pick<VideoGenerationContext['ingredientData'], 'id'>;
};

/**
 * The ingredient timeout cron fails a placeholder after 30 minutes without a
 * provider job. A claim that never bound an output by then crashed before the
 * first provider POST.
 */
const UNBOUND_CLAIM_RELEASE_AFTER_MS = 30 * 60 * 1000;

export class VideoGenerationAlreadyClaimedError extends ConflictException {
  constructor() {
    super({ code: 'VIDEO_SUBMISSION_UNRESOLVED' });
  }
}

@Traced()
@Injectable()
export class VideoGenerationDispatchClaimService {
  constructor(
    @Inject(PrismaService)
    private readonly prisma: Pick<
      PrismaService,
      'ingredient' | 'videoGenerationDispatch' | 'creditReservation'
    >,
  ) {}

  async findReplay(organizationId: string, sourceActionId: string) {
    const claim = await this.prisma.videoGenerationDispatch.findUnique({
      where: {
        organizationId_sourceActionId: { organizationId, sourceActionId },
      },
    });
    if (claim?.state === 'failed') return null;
    // Tombstones remain evidence: deleting an asset cannot authorize another POST.
    const ids = claim ? [...new Set(claim.ingredientIds)] : [];
    const outputs = await this.readOutputs(
      organizationId,
      claim ? { id: { in: ids } } : { sourceActionId },
    );
    if (!claim && outputs.length === 0) return null;
    if (
      claim &&
      this.isNeverDispatched(claim) &&
      outputs.length > 0 &&
      outputs.every((output) => output.status === IngredientStatus.FAILED)
    ) {
      await this.release(claim);
      return null;
    }
    const allOutputsPresent = claim
      ? outputs.length === ids.length && ids.length >= claim.expectedOutputs
      : outputs.length > 0;
    if (
      allOutputsPresent &&
      outputs.every((output) => output.status === IngredientStatus.FAILED)
    ) {
      const failures = await Promise.all(
        outputs.map((output) =>
          this.hasConfirmedFailure(organizationId, output),
        ),
      );
      if (failures.every(Boolean)) {
        if (claim) await this.release(claim);
        return null;
      }
    }
    return { ingredientIds: claim ? ids : outputs.map((output) => output.id) };
  }

  /**
   * `bindOutputs` is the first step of every dispatch and always appends at
   * least one id after the claim's own, so a claim still holding only its
   * own id never reached a provider POST. Fresh claims stay protected: a batch
   * may still be creating its first outputs.
   */
  private isNeverDispatched(
    claim: Pick<VideoGenerationDispatch, 'ingredientIds' | 'createdAt'>,
  ): boolean {
    return (
      claim.ingredientIds.length <= 1 &&
      Date.now() - claim.createdAt.getTime() >= UNBOUND_CLAIM_RELEASE_AFTER_MS
    );
  }

  private async release(
    claim: Pick<
      VideoGenerationDispatch,
      'organizationId' | 'sourceActionId' | 'ingredientId'
    >,
  ): Promise<void> {
    await this.prisma.videoGenerationDispatch.updateMany({
      where: {
        organizationId: claim.organizationId,
        sourceActionId: claim.sourceActionId,
        ingredientId: claim.ingredientId,
        state: 'active',
      },
      data: { state: 'failed' },
    });
  }

  private async readOutputs(
    organizationId: string,
    identity: Pick<Prisma.IngredientWhereInput, 'id' | 'sourceActionId'>,
  ) {
    const outputs = new Map<
      string,
      Pick<Ingredient, 'id' | 'status' | 'generationBilling'>
    >();
    for (const isDeleted of [false, true]) {
      let cursor: string | undefined;
      for (;;) {
        const page = await this.prisma.ingredient.findMany({
          where: scopedWhere(organizationId, {
            ...identity,
            category: IngredientCategory.VIDEO,
            isDeleted,
          }),
          select: { id: true, status: true, generationBilling: true },
          orderBy: { id: 'asc' },
          take: 100,
          cursor: cursor ? { id: cursor } : undefined,
          skip: cursor ? 1 : 0,
        });
        for (const output of page) outputs.set(output.id, output);
        const last = page.at(-1);
        if (!last || page.length < 100) break;
        cursor = last.id;
      }
    }
    return [...outputs.values()];
  }

  private async hasConfirmedFailure(
    organizationId: string,
    output: { id: string; generationBilling: unknown },
  ): Promise<boolean> {
    const usage = generationUsageReceiptSchema.safeParse(
      output.generationBilling,
    );
    if (
      usage.success &&
      usage.data.state === 'failed' &&
      usage.data.confirmedFailure?.ingredientId === output.id &&
      usage.data.confirmedFailure.provider ===
        usage.data.submissionIntentProvider
    )
      return true;
    const group = generationQuoteGroupReceiptSchema.safeParse(
      output.generationBilling,
    );
    const hold = await this.prisma.creditReservation.findFirst({
      where: scopedWhere(organizationId, {
        ...(group.success
          ? {
              id: group.data.reservationId,
              workloadType: MEDIA_GENERATION_GROUP_WORKLOAD_TYPE,
            }
          : {
              workloadId: output.id,
              workloadType: MEDIA_GENERATION_WORKLOAD_TYPE,
            }),
      }),
      select: { metadata: true },
    });
    if (group.success) {
      const metadata = generationQuoteGroupMetadataSchema.safeParse(
        hold?.metadata,
      );
      return (
        metadata.success &&
        metadata.data.failedOutputIds.includes(output.id) &&
        !metadata.data.completedArtifacts.some(
          (artifact) => artifact.ingredientId === output.id,
        )
      );
    }
    const metadata = submittedGenerationMetadataSchema.safeParse(
      hold?.metadata,
    );
    return (
      metadata.success &&
      metadata.data.assetId === output.id &&
      metadata.data.confirmedFailure?.ingredientId === output.id &&
      metadata.data.confirmedFailure.provider ===
        metadata.data.submissionIntent.provider
    );
  }

  async claim(context: DispatchContext): Promise<boolean> {
    const sourceActionId = context.createVideoDto.sourceActionId;
    if (!sourceActionId) return true;
    const organizationId = context.user.organizationId;
    const ingredientId = context.ingredientData.id.toString();
    const data = {
      organizationId,
      sourceActionId,
      ingredientId,
      ingredientIds: [ingredientId],
      expectedOutputs: context.createVideoDto.outputs || 1,
      state: 'active',
    };
    const inserted = await this.prisma.videoGenerationDispatch.createMany({
      data: [data],
      skipDuplicates: true,
    });
    if (inserted.count === 1) return true;
    const retried = await this.prisma.videoGenerationDispatch.updateMany({
      where: {
        organizationId: context.user.organizationId,
        sourceActionId,
        state: 'failed',
      },
      data,
    });
    return retried.count === 1;
  }

  async bindOutputs(
    context: DispatchContext,
    ingredientIds: readonly string[],
  ): Promise<void> {
    const sourceActionId = context.createVideoDto.sourceActionId;
    if (!sourceActionId) return;
    const claimed = await this.prisma.videoGenerationDispatch.updateMany({
      where: {
        organizationId: context.user.organizationId,
        sourceActionId,
        ingredientId: context.ingredientData.id.toString(),
        state: 'active',
      },
      data: { ingredientIds: { push: [...ingredientIds] } },
    });
    if (claimed.count !== 1) throw new VideoGenerationAlreadyClaimedError();
  }

  async releaseFailed(context: DispatchContext): Promise<void> {
    const sourceActionId = context.createVideoDto.sourceActionId;
    if (!sourceActionId) return;
    await this.prisma.videoGenerationDispatch.updateMany({
      where: {
        organizationId: context.user.organizationId,
        sourceActionId,
        ingredientId: context.ingredientData.id.toString(),
        state: 'active',
      },
      data: { state: 'failed' },
    });
  }
}
