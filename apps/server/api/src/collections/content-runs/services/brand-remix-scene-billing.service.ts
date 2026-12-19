import { BrandRemixSceneStoreService } from '@api/collections/content-runs/services/brand-remix-scene-store.service';
import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import { settleReservationAtDuration } from '@api/collections/credits/services/reservation-duration-settlement';
import type { AvatarDurationQuote } from '@api/collections/videos/services/avatar-video-generation.types';
import { UnsettleableReservationException } from '@api/exceptions/business-logic.exception';
import { CreditReservationStatus } from '@genfeedai/contracts';
import type { BrandRemixSceneQuote } from '@genfeedai/contracts/api-types/contracts/brand-remix-scene.contract';
import { Traced } from '@libs/tracing/traced';
import { ConflictException, Injectable } from '@nestjs/common';

const SCENE_WORKLOAD_TYPE = 'brand-remix-scene';

@Traced()
@Injectable()
export class BrandRemixSceneBillingService {
  constructor(
    private readonly credits: CreditsUtilsService,
    private readonly store: BrandRemixSceneStoreService,
  ) {}
  key(
    runId: string,
    operationId: string,
    line: BrandRemixSceneQuote['items'][number],
  ): string {
    return `remix-${runId}-${operationId}-${line.key}`;
  }
  /**
   * Hold the accepted amount for one stage immediately before dispatch.
   * Retries of the same accepted attempt reuse its hold; a hold that was
   * already released or expired is never reused, so released work cannot run
   * again unbilled. A per-second clip's frozen quote is kept on the hold, so
   * settlement re-prices it at the clip length HeyGen returns.
   */
  async reserve(
    organizationId: string,
    runId: string,
    operationId: string,
    line: BrandRemixSceneQuote['items'][number],
    imageReservationId?: string,
    durationQuote?: AvatarDurationQuote,
  ) {
    const key = this.key(runId, operationId, line);
    const receiptKey = imageReservationId ? `generation:${key}` : key;
    let reservationId = imageReservationId;
    let isReusedSettlement = false;
    try {
      const { brandId, config } = await this.store.fence(
        organizationId,
        runId,
        operationId,
      );
      const pipeline = config.scenePipeline;
      if (!pipeline?.operation)
        throw new ConflictException('Missing operation.');
      if (!imageReservationId && line.credits > 0) {
        const reservation = await this.credits.reserveCredits({
          organizationId,
          actorUserId: pipeline.operation.userId,
          amount: line.credits,
          brandId,
          idempotencyKey: key,
          ...(durationQuote
            ? { metadata: { avatarDurationQuote: durationQuote } }
            : {}),
          workloadType: SCENE_WORKLOAD_TYPE,
          workloadId: key,
          expiresAt: new Date(Date.now() + 8 * 24 * 60 * 60_000),
        });
        if (
          reservation.status === CreditReservationStatus.RELEASED ||
          reservation.status === CreditReservationStatus.EXPIRED
        )
          throw new ConflictException(
            'This accepted stage was already refunded. Request a new quote.',
          );
        isReusedSettlement =
          reservation.status === CreditReservationStatus.SETTLED;
        reservationId = reservation.id;
      }
      await this.store.save(organizationId, runId, config, {
        ...config,
        scenePipeline: {
          ...pipeline,
          receipts: [
            ...pipeline.receipts.filter(
              (receipt) => receipt.key !== receiptKey,
            ),
            {
              key: receiptKey,
              ...(reservationId ? { reservationId } : {}),
              operationId,
              actorUserId: pipeline.operation.userId,
              amount: line.credits,
              billingMode: line.billingMode,
              state: isReusedSettlement ? 'settled' : 'reserved',
            },
          ],
        },
      });
      await this.store.fence(organizationId, runId, operationId);
    } catch (error: unknown) {
      if (line.credits > 0 && !isReusedSettlement)
        await this.credits.releaseReservation({
          organizationId,
          ...(reservationId
            ? { reservationId }
            : { idempotencyKey: receiptKey }),
        });
      throw error;
    }
  }
  /**
   * Charge an accepted stage once its provider output is usable. Settlement is
   * idempotent per key; a hold that expired or was released before the output
   * arrived is recorded as released rather than charged again. A clip settles
   * to its measured length (`clipDurationSeconds`): a shorter clip refunds the
   * rest of the hold, a longer one is topped up.
   */
  async settle(
    organizationId: string,
    runId: string,
    operationId: string,
    line: BrandRemixSceneQuote['items'][number],
    image = false,
    clipDurationSeconds?: number,
    assetId?: string,
  ) {
    const { brandId, config } = await this.store.read(organizationId, runId);
    const pipeline = config.scenePipeline;
    const key = this.receiptKey(runId, operationId, line, image);
    const receipt = pipeline?.receipts.find(
      (candidate) =>
        candidate.key === key && candidate.operationId === operationId,
    );
    if (receipt?.state === 'settled' || receipt?.state === 'released') return;
    const actorUserId =
      receipt?.actorUserId ??
      (pipeline?.operation?.id === operationId
        ? pipeline.operation.userId
        : undefined);
    if (!actorUserId)
      throw new ConflictException('Missing durable settlement actor.');
    let state: 'settled' | 'released' = 'settled';
    let settledAmount: number | undefined;
    if (line.credits > 0) {
      try {
        settledAmount = await this.settleLine(
          organizationId,
          actorUserId,
          brandId,
          key,
          line,
          image,
          receipt?.reservationId,
          clipDurationSeconds,
          assetId,
        );
      } catch (error: unknown) {
        if (!(error instanceof UnsettleableReservationException)) throw error;
        state = 'released';
      }
    }
    await this.writeReceipt(organizationId, runId, key, state, settledAmount);
  }
  /** Settles one line's hold and returns what it was charged. */
  private async settleLine(
    organizationId: string,
    actorUserId: string,
    brandId: string | null | undefined,
    key: string,
    line: BrandRemixSceneQuote['items'][number],
    image: boolean,
    reservationId: string | undefined,
    clipDurationSeconds: number | undefined,
    assetId: string | undefined,
  ): Promise<number> {
    if (line.stage === 'video' && !image) {
      const settled = await settleReservationAtDuration(
        { credits: this.credits },
        {
          actorUserId,
          ...(clipDurationSeconds !== undefined
            ? { actualSeconds: clipDurationSeconds }
            : {}),
          ...(assetId ? { assetId } : {}),
          brandId,
          description: `Remix ${line.stage}`,
          fallbackCredits: line.credits,
          organizationId,
          ...(reservationId ? { reservationId } : {}),
          workloadId: key,
          workloadType: SCENE_WORKLOAD_TYPE,
        },
      );
      return settled.settledCredits + settled.topUpCredits;
    }
    await this.credits.settleReservation({
      organizationId,
      actorUserId,
      ...(reservationId ? { reservationId } : { idempotencyKey: key }),
      actualAmount: line.credits,
      brandId,
      description: `Remix ${line.stage}`,
      ...(assetId ? { metadata: { assetId } } : {}),
    });
    return line.credits;
  }
  /**
   * Return the hold of a stage whose provider output definitively failed or
   * never reached a provider. Already settled stages stay charged.
   */
  async release(
    organizationId: string,
    runId: string,
    operationId: string,
    line: BrandRemixSceneQuote['items'][number],
    image = false,
  ) {
    const key = this.receiptKey(runId, operationId, line, image);
    const { config } = await this.store.read(organizationId, runId);
    const receipt = config.scenePipeline?.receipts.find(
      (candidate) => candidate.key === key && candidate.state === 'reserved',
    );
    if (!receipt) return;
    if (line.credits > 0)
      await this.credits.releaseReservation({
        organizationId,
        ...(receipt.reservationId
          ? { reservationId: receipt.reservationId }
          : { idempotencyKey: key }),
      });
    await this.writeReceipt(organizationId, runId, key, 'released');
  }
  private receiptKey(
    runId: string,
    operationId: string,
    line: BrandRemixSceneQuote['items'][number],
    image: boolean,
  ) {
    return `${image ? 'generation:' : ''}${this.key(runId, operationId, line)}`;
  }
  private async writeReceipt(
    organizationId: string,
    runId: string,
    key: string,
    state: 'settled' | 'released',
    settledAmount?: number,
  ) {
    const { config } = await this.store.read(organizationId, runId);
    if (!config.scenePipeline) return;
    await this.store.save(organizationId, runId, config, {
      ...config,
      scenePipeline: {
        ...config.scenePipeline,
        receipts: config.scenePipeline.receipts.map((receipt) =>
          receipt.key === key
            ? {
                ...receipt,
                state,
                ...(settledAmount !== undefined ? { settledAmount } : {}),
              }
            : receipt,
        ),
      },
    });
  }
  async releaseImageReservation(organizationId: string, reservationId: string) {
    await this.credits.releaseReservation({ organizationId, reservationId });
  }
}
