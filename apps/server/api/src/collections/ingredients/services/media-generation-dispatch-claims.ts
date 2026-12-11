import {
  generationUsageReceiptSchema,
  submittedGenerationMetadataSchema,
} from '@api/helpers/utils/credits/generation-submission-evidence.schema';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { IngredientCategory, IngredientStatus } from '@genfeedai/contracts';
import { MEDIA_GENERATION_WORKLOAD_TYPE } from '@genfeedai/contracts/constants';
import type {
  Ingredient,
  MediaGenerationDispatch,
  Prisma,
} from '@genfeedai/prisma';

export type MediaClaimPrisma = Pick<
  PrismaService,
  'ingredient' | 'mediaGenerationDispatch' | 'creditReservation'
>;

export type MediaClaimSettings = {
  category: IngredientCategory.VIDEO | IngredientCategory.IMAGE;
  /** The stuck-ingredient cron fails a placeholder after this long. */
  placeholderTimeoutMs: number;
  /**
   * A failed output with no claim row is from before claims existed. Video
   * keeps those fenced until provider proof; image retries have always been
   * allowed after a failure, so old failed outputs stay retryable.
   */
  fenceLegacyFailures: boolean;
};

export type MediaClaimOwner = {
  organizationId: string;
  sourceActionId: string;
  ingredientId: string;
};

/**
 * Durable ownership of one billable media request per organization, category
 * and source action. A restart, a failed or deleted placeholder, or a lost
 * provider response cannot authorize a second paid submission.
 *
 * `submission` records how far a claim got: `pending` (no provider POST has
 * begun), `started` (a POST began, so only provider proof reopens it) or
 * `untracked` (written before the marker existed).
 */
export class MediaGenerationDispatchClaims {
  constructor(
    private readonly prisma: MediaClaimPrisma,
    private readonly settings: MediaClaimSettings,
  ) {}

  async findReplay(organizationId: string, sourceActionId: string) {
    const claim = await this.prisma.mediaGenerationDispatch.findUnique({
      where: {
        organizationId_category_sourceActionId: {
          organizationId,
          category: this.settings.category,
          sourceActionId,
        },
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
    if (!claim && !this.settings.fenceLegacyFailures) {
      const live = outputs.filter(
        (output) => output.status !== IngredientStatus.FAILED,
      );
      return live.length > 0
        ? { ingredientIds: live.map((output) => output.id) }
        : null;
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
   * A `pending` claim never reached a provider POST: the POST is preceded by a
   * durable `started` write, so a crash after output binding and before the
   * POST leaves it `pending`. An `untracked` claim predates that marker, and
   * only one still holding its own id (`bindOutputs` always appends at least
   * one id) is known not to have bound. Fresh claims stay protected: a batch
   * may still be creating its first outputs.
   */
  private isNeverDispatched(
    claim: Pick<
      MediaGenerationDispatch,
      'ingredientIds' | 'createdAt' | 'submission'
    >,
  ): boolean {
    const neverSubmitted =
      claim.submission === 'pending' ||
      (claim.submission === 'untracked' && claim.ingredientIds.length <= 1);
    return (
      neverSubmitted &&
      Date.now() - claim.createdAt.getTime() >=
        this.settings.placeholderTimeoutMs
    );
  }

  private async release(
    claim: MediaClaimOwner,
    expected?: { ingredientIds: readonly string[]; submission: string },
  ): Promise<boolean> {
    const released = await this.prisma.mediaGenerationDispatch.updateMany({
      where: {
        organizationId: claim.organizationId,
        category: this.settings.category,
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
            category: this.settings.category,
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

  /** Inserts the claim, or re-claims a released one. False when another request owns it. */
  async claim(owner: MediaClaimOwner, expectedOutputs: number) {
    const data = {
      ...owner,
      category: this.settings.category,
      ingredientIds: [owner.ingredientId],
      expectedOutputs,
      state: 'active',
      submission: 'pending',
      createdAt: new Date(),
    };
    const inserted = await this.prisma.mediaGenerationDispatch.createMany({
      data: [data],
      skipDuplicates: true,
    });
    if (inserted.count === 1) return true;
    const retried = await this.prisma.mediaGenerationDispatch.updateMany({
      where: {
        organizationId: owner.organizationId,
        category: this.settings.category,
        sourceActionId: owner.sourceActionId,
        state: 'failed',
      },
      data,
    });
    return retried.count === 1;
  }

  /** False when the claim is no longer owned by this request. */
  async bindOutputs(
    owner: MediaClaimOwner,
    ingredientIds: readonly string[],
  ): Promise<boolean> {
    const claimed = await this.prisma.mediaGenerationDispatch.updateMany({
      where: {
        organizationId: owner.organizationId,
        category: this.settings.category,
        sourceActionId: owner.sourceActionId,
        ingredientId: owner.ingredientId,
        state: 'active',
      },
      data: { ingredientIds: { push: [...ingredientIds] } },
    });
    return claimed.count === 1;
  }

  /** Written before each provider POST. False when the claim is not owned. */
  async markSubmissionStarted(owner: MediaClaimOwner): Promise<boolean> {
    const marked = await this.prisma.mediaGenerationDispatch.updateMany({
      where: {
        organizationId: owner.organizationId,
        category: this.settings.category,
        sourceActionId: owner.sourceActionId,
        ingredientId: owner.ingredientId,
        state: 'active',
      },
      data: { submission: 'started' },
    });
    return marked.count === 1;
  }

  /** True once a provider POST began for the request, so its outcome may be unknown. */
  async isSubmissionStarted(
    organizationId: string,
    sourceActionId: string,
  ): Promise<boolean> {
    const claim = await this.prisma.mediaGenerationDispatch.findUnique({
      where: {
        organizationId_category_sourceActionId: {
          organizationId,
          category: this.settings.category,
          sourceActionId,
        },
      },
      select: { state: true, submission: true },
    });
    return claim?.state === 'active' && claim.submission === 'started';
  }

  async releaseFailed(owner: MediaClaimOwner): Promise<void> {
    await this.prisma.mediaGenerationDispatch.updateMany({
      where: {
        organizationId: owner.organizationId,
        category: this.settings.category,
        sourceActionId: owner.sourceActionId,
        ingredientId: owner.ingredientId,
        state: 'active',
      },
      data: { state: 'failed' },
    });
  }
}
