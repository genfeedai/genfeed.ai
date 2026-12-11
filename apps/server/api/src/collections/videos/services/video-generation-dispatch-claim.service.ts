import { INGREDIENT_PROCESSING_TIMEOUT_MS } from '@api/collections/ingredients/constants/processing-timeout.constants';
import type { VideoGenerationContext } from '@api/collections/videos/services/video-generation.types';
import {
  generationUsageReceiptSchema,
  submittedGenerationMetadataSchema,
} from '@api/helpers/utils/credits/generation-submission-evidence.schema';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { IngredientCategory, IngredientStatus } from '@genfeedai/contracts';
import { MEDIA_GENERATION_WORKLOAD_TYPE } from '@genfeedai/contracts/constants';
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

export class VideoGenerationAlreadyClaimedError extends ConflictException {
  constructor() {
    super({
      code: 'VIDEO_SUBMISSION_UNRESOLVED',
      message:
        'This video request is already being processed or its provider outcome is unconfirmed. Start a new request to generate again.',
    });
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
      outputs.every(
        (output) =>
          output.status === IngredientStatus.FAILED || output.isDeleted,
      )
    ) {
      if (
        await this.release(claim, {
          ingredientIds: claim.ingredientIds,
          submission: claim.submission,
        })
      )
        return null;
      return { ingredientIds: ids };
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
   * `submission` records how far a claim got: `pending` (no provider POST has
   * begun), `started` (a POST began, so only provider proof reopens it) or
   * `untracked` (written before the marker existed).
   *
   * A `pending` claim never reached a provider POST: the POST is preceded by a
   * durable `started` write, so a crash after output binding and before the
   * POST leaves it `pending`. An `untracked` claim predates that marker, and
   * only one still holding its own id (`bindOutputs` always appends at least
   * one id) is known not to have bound. Fresh claims stay protected: a batch
   * may still be creating its first outputs.
   */
  private isNeverDispatched(
    claim: Pick<
      VideoGenerationDispatch,
      'ingredientIds' | 'createdAt' | 'submission'
    >,
  ): boolean {
    const neverSubmitted =
      claim.submission === 'pending' ||
      (claim.submission === 'untracked' && claim.ingredientIds.length <= 1);
    return (
      neverSubmitted &&
      Date.now() - claim.createdAt.getTime() >= INGREDIENT_PROCESSING_TIMEOUT_MS
    );
  }

  private async release(
    claim: Pick<
      VideoGenerationDispatch,
      'organizationId' | 'sourceActionId' | 'ingredientId'
    >,
    expected?: { ingredientIds: readonly string[]; submission: string },
  ): Promise<boolean> {
    const released = await this.prisma.videoGenerationDispatch.updateMany({
      where: {
        organizationId: claim.organizationId,
        sourceActionId: claim.sourceActionId,
        ingredientId: claim.ingredientId,
        state: 'active',
        ingredientIds: expected
          ? { equals: [...expected.ingredientIds] }
          : undefined,
        submission: expected?.submission,
      },
      data: { state: 'failed' },
    });
    return released.count === 1;
  }

  private async readOutputs(
    organizationId: string,
    identity: Pick<Prisma.IngredientWhereInput, 'id' | 'sourceActionId'>,
  ) {
    const outputs = new Map<
      string,
      Pick<Ingredient, 'id' | 'status' | 'generationBilling' | 'isDeleted'>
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
          select: {
            id: true,
            status: true,
            generationBilling: true,
            isDeleted: true,
          },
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
    // Group settlement markers also record timeouts and cancellations; they
    // are not provider proof that makes another paid submission safe.
    const hold = await this.prisma.creditReservation.findFirst({
      where: scopedWhere(organizationId, {
        workloadId: output.id,
        workloadType: MEDIA_GENERATION_WORKLOAD_TYPE,
      }),
      select: { metadata: true },
    });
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
      submission: 'pending',
      createdAt: new Date(),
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

  /**
   * Durable record, written before the provider POST, that a submission is
   * about to begin. Fails closed: when this claim no longer owns the source
   * action, the POST must not be sent.
   */
  async markSubmissionStarted(context: DispatchContext): Promise<void> {
    const sourceActionId = context.createVideoDto.sourceActionId;
    if (!sourceActionId) return;
    const marked = await this.prisma.videoGenerationDispatch.updateMany({
      where: {
        organizationId: context.user.organizationId,
        sourceActionId,
        ingredientId: context.ingredientData.id.toString(),
        state: 'active',
      },
      data: { submission: 'started' },
    });
    if (marked.count !== 1) throw new VideoGenerationAlreadyClaimedError();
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
