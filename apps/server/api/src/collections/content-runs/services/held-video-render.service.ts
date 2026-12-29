import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import type {
  HeldVideoRender,
  HeldVideoRenderJournal,
  HeldVideoRenderOutcome,
  HeldVideoRenderScope,
} from '@api/collections/content-runs/services/held-video-render.types';
import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import { INGREDIENT_PROCESSING_TIMEOUT_ERROR } from '@api/collections/ingredients/constants/processing-timeout.constants';
import type { CreateVideoDto } from '@api/collections/videos/dto/create-video.dto';
import { VideoGenerationService } from '@api/collections/videos/services/video-generation.service';
import type { RequestWithContext } from '@api/common/middleware/request-context.middleware';
import { UnsettleableReservationException } from '@api/exceptions/business-logic.exception';
import type { DeferredCreditsRequest } from '@api/helpers/utils/credits/generation-credit-cost.util';
import { scopedWhere } from '@api/index';
import { ByokService } from '@api/services/byok/byok.service';
import { resolveModelByokProvider } from '@api/services/byok/byok-provider-map.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  GENERATION_POOL_WORKLOAD_TYPE,
  MEDIA_GENERATION_GROUP_WORKLOAD_TYPE,
} from '@genfeedai/contracts/constants';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { ConflictException, Injectable } from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';

/** A dispatch that left no placeholder for this long never reached a provider. */
const HELD_VIDEO_RENDER_ABANDONED_MS = 10 * 60_000;

/** Set when the dispatch threw before any provider call was made. */
const NEVER_SUBMITTED_ERROR =
  'Render was never submitted to the video provider';

/**
 * Billing of a video render that a content run journals: the video pipeline
 * holds the quoted credits, and the run settles them once the clip exists or
 * releases them when it does not. The run owns its journal; this service only
 * reads provider verdicts and moves the hold.
 */
@Traced()
@Injectable()
export class HeldVideoRenderService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly byok: ByokService,
    private readonly videos: VideoGenerationService,
    private readonly credits: CreditsUtilsService,
    private readonly logger: LoggerService,
  ) {}

  async billingMode(
    organizationId: string,
    modelKey: string,
    modelProvider: string,
  ): Promise<'platform' | 'byok'> {
    const provider = resolveModelByokProvider(modelKey, modelProvider);
    const isByok = provider
      ? await this.byok.isByokActiveForProvider(organizationId, provider)
      : false;
    return isByok ? 'byok' : 'platform';
  }

  /**
   * Submits one render whose prompt is final. A failure before the provider
   * accepted the job refunds at once and is journaled; it never throws for it.
   */
  async dispatch(
    scope: HeldVideoRenderScope,
    render: HeldVideoRender,
    video: Partial<CreateVideoDto>,
    journal: HeldVideoRenderJournal,
  ): Promise<void> {
    const { organizationId, brandId, runId, sourceActionId } = scope;
    const user: AuthenticatedUser = {
      id: render.actorUserId,
      userId: render.actorUserId,
      organizationId,
      brandId,
    };
    const request = {
      user,
      body: { sourceActionId },
      creditsConfig: { deferred: true },
    } as RequestWithContext & DeferredCreditsRequest;
    let placeholderId: string | undefined;
    try {
      const response = await this.videos.generateVideo(
        user,
        {
          ...video,
          brandId,
          sourceActionId,
          autoSelectModel: false,
          outputs: 1,
          // The compiled prompt is final: no enhancement and no brand look.
          harness: false,
          brandingMode: 'off',
          isBrandingEnabled: false,
          waitForCompletion: false,
        } as CreateVideoDto,
        request,
        async (assetId) => {
          placeholderId = assetId;
          await journal.patch({ assetId, state: 'submitted' });
        },
        {
          groupId: sourceActionId,
          groupIndex: 0,
          settleCreditsExternally: true,
        },
        async () => {
          const credits = request.creditsConfig;
          const charged = credits?.isByokBypass ? 0 : credits?.amount;
          if (
            !credits ||
            charged !== render.credits ||
            Boolean(credits.isByokBypass) !== (render.billingMode === 'byok') ||
            (render.credits > 0 && !credits.reservationId)
          ) {
            if (credits?.reservationId)
              await this.release(organizationId, credits.reservationId);
            throw new ConflictException(
              'Render billing changed after the accepted quote.',
            );
          }
          if (credits.reservationId)
            await journal.patch({
              reservationId: credits.reservationId,
              billing: 'reserved',
            });
        },
      );
      if (!response.data?.id)
        throw new ConflictException('The video provider returned no asset.');
    } catch (error: unknown) {
      const errorCode = `${scope.errorCodePrefix}_DISPATCH_FAILED`;
      this.logger.error('Held video render dispatch failed', error, {
        organizationId,
        brandId,
        runId,
        operationId: render.operationId,
        hasPlaceholder: Boolean(placeholderId),
      });
      this.report(scope, error, errorCode, {
        organizationId,
        brandId,
        runId,
        operationId: render.operationId,
        assetId: placeholderId,
      });
      // A throw out of the video pipeline before the provider accepted the
      // job means nothing ran, so refund now. A placeholder the provider
      // already accepted is left to reconciliation.
      const isUnsubmitted = placeholderId
        ? await this.failUnsubmittedPlaceholder(scope, placeholderId)
        : true;
      if (!isUnsubmitted) return;
      // The request's own hold covers a journal write that never landed.
      const reservationId =
        (await journal.readReservationId()) ??
        request.creditsConfig?.reservationId;
      if (reservationId) await this.release(organizationId, reservationId);
      await journal.fail({
        state: 'failed',
        billing: reservationId ? 'released' : 'none',
        errorCode,
      });
    }
  }

  /**
   * Reads the provider verdict of a live render: a finished clip is charged
   * once, a failed or abandoned one is refunded. Undefined while it runs.
   */
  async observe(
    scope: HeldVideoRenderScope,
    render: HeldVideoRender,
  ): Promise<HeldVideoRenderOutcome | undefined> {
    const { organizationId, brandId } = scope;
    const isAbandoned =
      Date.now() - Date.parse(render.updatedAt) >
      HELD_VIDEO_RENDER_ABANDONED_MS;
    if (!render.assetId) {
      if (!isAbandoned) return undefined;
      const errorCode = `${scope.errorCodePrefix}_NOT_DISPATCHED`;
      const isReleased = await this.releaseHeld(scope, render);
      this.report(
        scope,
        new Error('Held video render was never dispatched'),
        errorCode,
        { operationId: render.operationId },
      );
      return {
        state: 'failed',
        billing: isReleased ? 'released' : 'none',
        errorCode,
      };
    }
    const asset = await this.prisma.ingredient.findFirst({
      where: scopedWhere(organizationId, {
        brandId,
        id: render.assetId,
        category: 'VIDEO' as const,
      }),
      include: { metadata: true },
    });
    const status = asset?.status ?? 'FAILED';
    if (status === 'GENERATED' || status === 'VALIDATED')
      return {
        state: 'ready',
        assetId: render.assetId,
        billing: await this.settle(scope, render),
      };
    // Only a missing `externalId` proves the provider never got the job.
    const isUndispatched =
      status === 'PROCESSING' && isAbandoned && !asset?.metadata?.externalId;
    if (status !== 'FAILED' && !isUndispatched) return undefined;
    if (isUndispatched)
      await this.failPlaceholder(
        scope,
        render.assetId,
        INGREDIENT_PROCESSING_TIMEOUT_ERROR,
      );
    const errorCode = `${scope.errorCodePrefix}_FAILED`;
    const isReleased = await this.releaseHeld(scope, render);
    this.report(scope, new Error('Held video render failed'), errorCode, {
      operationId: render.operationId,
      assetId: render.assetId,
      reason: asset?.generationError ?? undefined,
    });
    return {
      state: 'failed',
      billing: isReleased ? 'released' : 'none',
      errorCode,
    };
  }

  /**
   * Gives up on a clip the provider delivered but the run cannot use. It is
   * marked failed and refunded, so nobody pays for or keeps a broken version.
   */
  async reject(
    scope: HeldVideoRenderScope,
    render: HeldVideoRender,
    error: unknown,
    errorCode: string,
  ): Promise<HeldVideoRenderOutcome> {
    if (render.assetId)
      await this.prisma.ingredient.updateMany({
        where: scopedWhere(scope.organizationId, {
          brandId: scope.brandId,
          id: render.assetId,
        }),
        data: { generationError: errorCode, status: 'FAILED' as const },
      });
    const isReleased = await this.releaseHeld(scope, render);
    this.report(scope, error, errorCode, {
      operationId: render.operationId,
      assetId: render.assetId,
    });
    return {
      state: 'failed',
      billing: isReleased ? 'released' : 'none',
      errorCode,
    };
  }

  /**
   * Fails a placeholder the provider never accepted so the Library stops
   * showing it as generating. Returns false when it may still be running.
   */
  private async failUnsubmittedPlaceholder(
    scope: HeldVideoRenderScope,
    assetId: string,
  ): Promise<boolean> {
    const asset = await this.prisma.ingredient.findFirst({
      where: scopedWhere(scope.organizationId, {
        brandId: scope.brandId,
        id: assetId,
        category: 'VIDEO' as const,
      }),
      include: { metadata: true },
    });
    if (!asset || asset.status === 'FAILED') return true;
    if (asset.status !== 'PROCESSING' || asset.metadata?.externalId)
      return false;
    await this.failPlaceholder(scope, assetId, NEVER_SUBMITTED_ERROR);
    return true;
  }

  private async failPlaceholder(
    scope: HeldVideoRenderScope,
    assetId: string,
    generationError: string,
  ) {
    await this.prisma.ingredient.updateMany({
      where: scopedWhere(scope.organizationId, {
        brandId: scope.brandId,
        id: assetId,
        status: 'PROCESSING' as const,
      }),
      data: { generationError, status: 'FAILED' as const },
    });
  }

  private async settle(
    scope: HeldVideoRenderScope,
    render: HeldVideoRender,
  ): Promise<HeldVideoRender['billing']> {
    if (!render.reservationId || render.credits <= 0) return render.billing;
    try {
      await this.credits.settleReservation({
        organizationId: scope.organizationId,
        actorUserId: render.actorUserId,
        reservationId: render.reservationId,
        actualAmount: render.credits,
        brandId: scope.brandId,
        description: scope.chargeDescription,
        ...(render.assetId ? { metadata: { assetId: render.assetId } } : {}),
      });
      return 'settled';
    } catch (error: unknown) {
      // An expired or released hold is never charged again.
      if (error instanceof UnsettleableReservationException) return 'released';
      throw error;
    }
  }

  /**
   * Releases the render's hold and says whether it had one. A render whose
   * journal write never landed is found by the identity the pipeline keyed
   * the hold by, so its credits never stay held.
   */
  private async releaseHeld(
    scope: HeldVideoRenderScope,
    render: HeldVideoRender,
  ): Promise<boolean> {
    const reservationId =
      render.reservationId ?? (await this.findUnjournaledHold(scope, render));
    if (!reservationId) return false;
    await this.release(scope.organizationId, reservationId);
    return true;
  }

  private async findUnjournaledHold(
    scope: HeldVideoRenderScope,
    render: HeldVideoRender,
  ): Promise<string | undefined> {
    if (render.credits <= 0 || render.billingMode === 'byok') return;
    for (const workloadType of [
      MEDIA_GENERATION_GROUP_WORKLOAD_TYPE,
      GENERATION_POOL_WORKLOAD_TYPE,
    ]) {
      const hold = await this.credits.findReservationForWorkload({
        organizationId: scope.organizationId,
        workloadId: scope.sourceActionId,
        workloadType,
      });
      if (hold) return hold.id;
    }
  }

  /** Release is a no-op for a hold that is no longer reserved. */
  private async release(organizationId: string, reservationId: string) {
    await this.credits.releaseReservation({ organizationId, reservationId });
  }

  private report(
    scope: HeldVideoRenderScope,
    error: unknown,
    errorCode: string,
    extra: Record<string, unknown>,
  ) {
    Sentry.captureException(error, {
      extra,
      tags: { operation: scope.operationTag, errorCode },
    });
  }
}
