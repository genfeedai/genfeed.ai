import { CreditReservationService } from '@api/collections/credits/services/credit-reservation.service';
import {
  durationSettlementMetadata,
  type HeldDurationSettlement,
  queueDurationTopUp,
  readPositiveSeconds,
  reportDurationSettlement,
  settleHeldDuration,
} from '@api/collections/credits/services/generation-duration-settlement';
import { GenerationQuoteGroupService } from '@api/collections/credits/services/generation-quote-group.service';
import { AccessBootstrapCacheService } from '@api/common/services/access-bootstrap-cache.service';
import { BusinessLogicException } from '@api/exceptions/business-logic.exception';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { generationSubmissionIntentSchema } from '@api/helpers/utils/credits/persist-submission-failure.util';
import type { PrismaTransactionClient } from '@api/helpers/utils/transaction/transaction.util';
import { CreditDeductionQueueService } from '@api/queues/credit-deduction/credit-deduction-queue.service';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { ApiKeyHelperService } from '@api/services/api-key/api-key-helper.service';
import { ByokService } from '@api/services/byok/byok.service';
import { readHeygenVideoStatus } from '@api/services/integrations/heygen/heygen-video-status';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { usesMeteredCredits } from '@genfeedai/config';
import {
  ActivityKey,
  ActivitySource,
  CreditHoldRecoveryAction,
  CreditReservationStatus,
  IngredientStatus,
  parseCreditReservationStatus,
} from '@genfeedai/contracts';
import {
  MEDIA_GENERATION_GROUP_WORKLOAD_TYPE,
  MEDIA_GENERATION_LATE_SETTLEMENT_KEY_PREFIX,
  MEDIA_GENERATION_WORKLOAD_TYPE,
} from '@genfeedai/contracts/constants';
import type {
  AdminCreditHoldReport,
  AdminCreditHoldRow,
  CreditHoldRecoveryInput,
} from '@genfeedai/contracts/interfaces';
import type { CreditReservation } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { HttpService } from '@nestjs/axios';
import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { z } from 'zod';

const PAGE_SIZE = 50;
/** An unreadable provider status at the ceiling stays reserved for an operator this long. */
const UNKNOWN_PROVIDER_STATUS_RELEASE_AFTER_MS = 7 * 24 * 60 * 60 * 1000;
const COMPLETED = [IngredientStatus.GENERATED, IngredientStatus.VALIDATED];

/** What a recovered charge settles a hold at, and who pays it. */
interface RecoveredCharge {
  amount: number;
  held?: HeldDurationSettlement;
  payerUserId: string;
  source: ActivitySource;
}

@Traced()
@Injectable()
export class GenerationHoldRecoveryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reservations: CreditReservationService,
    private readonly activities: ActivityRecorderService,
    private readonly byok: ByokService,
    private readonly apiKeys: ApiKeyHelperService,
    private readonly http: HttpService,
    private readonly logger: LoggerService,
    private readonly bootstrapCache: AccessBootstrapCacheService,
    private readonly queue: CreditDeductionQueueService,
    private readonly quoteGroups: GenerationQuoteGroupService,
  ) {}

  /** Five calls per sweep are budgeted by the caller. Never hold DB locks while polling. */
  async recoverAtCeiling(
    organizationId: string,
    reservationId: string,
  ): Promise<CreditHoldRecoveryAction | undefined> {
    const hold = await this.prisma.creditReservation.findFirst({
      where: { id: reservationId, organizationId, isDeleted: false },
    });
    if (!hold || hold.status !== CreditReservationStatus.RESERVED) return;
    await this.assertEligible(hold, this.prisma);
    const ingredient = await this.prisma.ingredient.findFirst({
      where: { id: hold.workloadId ?? '', organizationId, isDeleted: false },
      select: {
        id: true,
        status: true,
        generationProvider: true,
        metadata: { select: { externalId: true } },
      },
    });
    const intent = generationSubmissionIntentSchema.safeParse(hold.metadata);
    const externalId = ingredient?.metadata?.externalId;
    const status =
      intent.success &&
      intent.data.submissionIntent.provider === 'heygen' &&
      externalId
        ? await readHeygenVideoStatus(
            externalId,
            organizationId,
            this.byok,
            this.apiKeys,
            this.http,
            this.logger,
            10_000,
            ingredient?.generationProvider,
          )
        : null;
    const isCompleted =
      (ingredient &&
        COMPLETED.includes(ingredient.status as IngredientStatus)) ||
      status?.status === 'completed';
    // Release only on positive provider failure, or when nothing was ever
    // submitted. A provider we could not read may still have a finished video,
    // so the hold stays reserved for an operator (admin credit-holds control).
    const isReleasable = status
      ? status.status === 'failed'
      : !ingredient && !externalId;
    const isUnknownExpired =
      !isCompleted &&
      !isReleasable &&
      hold.expiresAt.getTime() + UNKNOWN_PROVIDER_STATUS_RELEASE_AFTER_MS <=
        Date.now();
    if (!isCompleted && !isReleasable && !isUnknownExpired) {
      this.logger.warn(
        'Credit hold held for operator review: provider status unknown at ceiling',
        { organizationId, reservationId, providerStatus: status?.status },
      );
      return;
    }
    const action = isCompleted
      ? CreditHoldRecoveryAction.CHARGE
      : CreditHoldRecoveryAction.RELEASE;
    await this.apply(
      {
        organizationId,
        reservationId,
        action,
        reason: isCompleted
          ? 'Provider completed at credit-hold ceiling'
          : isUnknownExpired
            ? 'Unknown provider status after 7d at credit-hold ceiling'
            : status
              ? 'Provider confirmed failure at credit-hold ceiling'
              : 'No provider submission at credit-hold ceiling',
        expectedProviderExternalId: externalId ?? null,
        expectedReservationMetadata: z
          .record(z.string(), z.unknown())
          .parse(hold.metadata),
        expiry: true,
      },
      { durationSeconds: status?.duration },
    );
    return action;
  }

  async list(
    organizationId: string,
    cursor?: string,
  ): Promise<AdminCreditHoldReport> {
    const now = new Date();
    const holds = await this.prisma.creditReservation.findMany({
      where: {
        organizationId,
        isDeleted: false,
        workloadType: {
          in: [
            MEDIA_GENERATION_WORKLOAD_TYPE,
            MEDIA_GENERATION_GROUP_WORKLOAD_TYPE,
          ],
        },
        expiresAt: { lte: now },
        status: {
          in: [
            CreditReservationStatus.RESERVED,
            CreditReservationStatus.EXPIRED,
            CreditReservationStatus.RELEASED,
          ],
        },
        id: cursor ? { gt: cursor } : undefined,
      },
      orderBy: { id: 'asc' },
      take: PAGE_SIZE + 1,
    });
    const pageHolds = holds.slice(0, PAGE_SIZE);
    const workloadIds = [
      ...new Set(
        pageHolds
          .map((hold) => hold.workloadId)
          .filter(
            (id): id is string => typeof id === 'string' && id.length > 0,
          ),
      ),
    ];
    const ingredients =
      workloadIds.length > 0
        ? await this.prisma.ingredient.findMany({
            where: {
              id: { in: workloadIds },
              organizationId,
              isDeleted: false,
            },
            select: { id: true, status: true, userId: true },
            take: workloadIds.length,
          })
        : [];
    const ingredientById = new Map(ingredients.map((item) => [item.id, item]));
    const rows: AdminCreditHoldRow[] = [];
    for (const hold of pageHolds) {
      if (hold.workloadType === MEDIA_GENERATION_GROUP_WORKLOAD_TYPE) {
        rows.push(this.groupRow(hold));
        continue;
      }
      let blockedReason: string | null = null;
      try {
        await this.assertEligible(hold, this.prisma);
      } catch (error: unknown) {
        if (!(error instanceof BusinessLogicException)) throw error;
        blockedReason = error.message;
      }
      const ingredient = hold.workloadId
        ? ingredientById.get(hold.workloadId)
        : undefined;
      const completed =
        !!ingredient &&
        COMPLETED.includes(ingredient.status as IngredientStatus);
      const intent = generationSubmissionIntentSchema.safeParse(hold.metadata);
      rows.push({
        id: hold.id,
        amount: hold.amount,
        status: parseCreditReservationStatus(hold.status),
        ingredientId: hold.workloadId,
        provider: intent.success ? intent.data.submissionIntent.provider : null,
        expiresAt: hold.expiresAt.toISOString(),
        canRelease:
          !blockedReason &&
          !completed &&
          hold.status === CreditReservationStatus.RESERVED,
        canCharge: !blockedReason && !!(hold.actorUserId ?? ingredient?.userId),
        blockedReason:
          blockedReason ??
          (completed
            ? 'Completed output must be charged'
            : !(hold.actorUserId ?? ingredient?.userId)
              ? 'Missing original payer'
              : null),
      });
    }
    return {
      id: `credit-holds:${organizationId}`,
      organizationId,
      retrievedAt: now.toISOString(),
      rows,
      nextCursor: holds.length > PAGE_SIZE ? rows[rows.length - 1].id : null,
    };
  }

  /**
   * Money, reservation CAS and operator audit commit or roll back together. A
   * charged per-second hold is re-priced at the real clip length (#6932): the
   * provider's reported duration, else the stored output's measured one. Its
   * capped overrun is queued as the shared top-up once the settlement commits.
   */
  async apply(
    input: CreditHoldRecoveryInput,
    completion: { durationSeconds?: number } = {},
  ): Promise<void> {
    if (!usesMeteredCredits())
      throw new ServiceUnavailableException(
        'Credit holds are unavailable in this edition',
      );
    const reason = input.reason.trim();
    if (reason.length < 8 || reason.length > 500)
      throw new BusinessLogicException(
        'Provide a recovery reason between 8 and 500 characters',
      );
    const group = await this.prisma.creditReservation.findFirst({
      where: {
        id: input.reservationId,
        organizationId: input.organizationId,
        isDeleted: false,
        workloadType: MEDIA_GENERATION_GROUP_WORKLOAD_TYPE,
      },
    });
    if (group) return this.releaseGroup(group, input, reason);
    const recovered = await this.reservations.runSerializable(
      'reservation.recover',
      async (tx) => {
        const hold = await tx.creditReservation.findFirst({
          where: {
            id: input.reservationId,
            organizationId: input.organizationId,
            isDeleted: false,
          },
        });
        if (!hold) throw new NotFoundException('Credit hold');
        await this.assertEligible(hold, tx);
        if (hold.expiresAt > new Date())
          throw new BusinessLogicException('Credit hold is not stuck yet');
        const ingredient = await tx.ingredient.findFirst({
          where: {
            id: hold.workloadId ?? '',
            organizationId: input.organizationId,
            isDeleted: false,
          },
          select: {
            status: true,
            userId: true,
            metadata: { select: { duration: true, externalId: true } },
          },
        });
        if (
          input.expectedProviderExternalId !== undefined &&
          input.expectedProviderExternalId !==
            (ingredient?.metadata?.externalId ?? null)
        )
          throw new BusinessLogicException(
            'Provider identity changed during recovery',
          );
        if (
          input.action === CreditHoldRecoveryAction.RELEASE &&
          ingredient &&
          COMPLETED.includes(ingredient.status as IngredientStatus)
        )
          throw new BusinessLogicException('Completed output must be charged');
        const charge =
          input.action === CreditHoldRecoveryAction.CHARGE
            ? this.recoveredCharge(
                hold,
                ingredient?.userId,
                completion.durationSeconds ??
                  readPositiveSeconds(ingredient?.metadata?.duration),
              )
            : undefined;
        const snapshot = charge
          ? await this.reservations.settleInTransaction(
              {
                organizationId: input.organizationId,
                reservationId: hold.id,
                actualAmount: charge.amount,
                actorUserId: charge.payerUserId,
                description: hold.description ?? 'Recovered media generation',
                source: charge.source,
                metadata: {
                  recoveredReservationId: hold.id,
                  ...(charge.held
                    ? {
                        durationSettlement: durationSettlementMetadata(
                          hold.amount,
                          charge.held,
                        ),
                      }
                    : {}),
                },
                expectedReservationMetadata: input.expectedReservationMetadata,
                settlementIdempotencyKey: `${MEDIA_GENERATION_LATE_SETTLEMENT_KEY_PREFIX}:${hold.id}`,
              },
              tx,
              true,
            )
          : await this.reservations.releaseInTransaction(
              {
                organizationId: input.organizationId,
                reservationId: hold.id,
                reason: input.expiry ? 'expiry' : 'release',
                expectedReservationMetadata: input.expectedReservationMetadata,
              },
              tx,
            );
        const after = await tx.creditReservation.findFirst({
          where: {
            id: hold.id,
            organizationId: input.organizationId,
            isDeleted: false,
          },
          select: { status: true },
        });
        const recorded = await this.activities.recordInTransaction(tx, {
          key:
            input.action === CreditHoldRecoveryAction.CHARGE
              ? ActivityKey.CREDITS_REMOVE
              : ActivityKey.CREDITS_ADD,
          organizationId: input.organizationId,
          userId: input.operatorUserId ?? hold.actorUserId ?? undefined,
          source: ActivitySource.SCRIPT,
          // The ledger emits the monetary activity; this records the operator action.
          value: JSON.stringify({
            description: `Credit hold ${input.action}: ${reason}`,
            value: 0,
          }),
          data: {
            operation: 'media-credit-hold-recovery',
            action: input.action,
            reason,
            reservationId: hold.id,
            operatorUserId: input.operatorUserId ?? null,
            payerUserId: hold.actorUserId ?? ingredient?.userId ?? null,
            billingAccountId: hold.billingAccountId,
            amount: hold.amount,
            ...(charge ? { chargedAmount: charge.amount } : {}),
            beforeStatus: hold.status,
            afterStatus: after?.status,
            wallet: snapshot,
          },
        });
        return { charge, hold, recorded };
      },
    );
    await this.bootstrapCache.invalidateForOrganization(input.organizationId);
    await this.activities.afterCommit(recovered.recorded.commit);
    if (recovered.charge?.held)
      await this.topUpRecoveredCharge(recovered.hold, recovered.charge);
  }

  /** A video quote group has no single output to charge: it can only be released. */
  private groupRow(hold: CreditReservation): AdminCreditHoldRow {
    const isOpen = hold.status === CreditReservationStatus.RESERVED;
    return {
      id: hold.id,
      amount: hold.amount,
      status: parseCreditReservationStatus(hold.status),
      ingredientId: null,
      provider: null,
      expiresAt: hold.expiresAt.toISOString(),
      canRelease: isOpen,
      canCharge: false,
      blockedReason: isOpen
        ? null
        : 'Quote-group hold is already settled or released',
    };
  }

  private async releaseGroup(
    hold: CreditReservation,
    input: CreditHoldRecoveryInput,
    reason: string,
  ): Promise<void> {
    if (input.action !== CreditHoldRecoveryAction.RELEASE)
      throw new BusinessLogicException(
        'A quote-group hold settles from its outputs and can only be released',
      );
    if (hold.status !== CreditReservationStatus.RESERVED)
      throw new BusinessLogicException('Credit hold is not reserved');
    if (hold.expiresAt > new Date())
      throw new BusinessLogicException('Credit hold is not stuck yet');
    await this.quoteGroups.releaseUnresolved(hold.id, input.organizationId);
    const after = await this.prisma.creditReservation.findFirst({
      where: {
        id: hold.id,
        organizationId: input.organizationId,
        isDeleted: false,
      },
      select: { status: true },
    });
    if (after?.status === CreditReservationStatus.RESERVED)
      throw new BusinessLogicException('Credit hold could not be released');
    await this.activities.record({
      key: ActivityKey.CREDITS_ADD,
      organizationId: input.organizationId,
      userId: input.operatorUserId ?? hold.actorUserId ?? undefined,
      source: ActivitySource.SCRIPT,
      value: JSON.stringify({
        description: `Credit hold release: ${reason}`,
        value: 0,
      }),
      data: {
        operation: 'media-credit-hold-recovery',
        action: input.action,
        reason,
        reservationId: hold.id,
        operatorUserId: input.operatorUserId ?? null,
        billingAccountId: hold.billingAccountId,
        amount: hold.amount,
        beforeStatus: hold.status,
        afterStatus: after?.status,
      },
    });
    await this.bootstrapCache.invalidateForOrganization(input.organizationId);
  }

  /**
   * The amount a recovered completion settles its hold at. A per-second hold
   * is re-priced at the clip length and capped at the hold; the overrun is a
   * separate top-up, because a reservation never settles above its amount.
   */
  private recoveredCharge(
    hold: CreditReservation,
    ingredientUserId: string | null | undefined,
    actualSeconds: number | undefined,
  ): RecoveredCharge {
    const held = settleHeldDuration(hold, actualSeconds);
    return {
      amount: held?.settlement.settleCredits ?? hold.amount,
      ...(held ? { held } : {}),
      payerUserId: this.payer(hold, ingredientUserId),
      source:
        Object.values(ActivitySource).find(
          (source) => source === hold.source,
        ) ?? ActivitySource.SCRIPT,
    };
  }

  private async topUpRecoveredCharge(
    hold: CreditReservation,
    charge: RecoveredCharge,
  ): Promise<void> {
    if (!charge.held || !hold.workloadId) return;
    const output = {
      ingredientId: hold.workloadId,
      organizationId: hold.organizationId,
      userId: charge.payerUserId,
    };
    reportDurationSettlement(this.logger, hold, charge.held, output);
    await queueDurationTopUp(
      this.queue,
      hold,
      output,
      charge.held.settlement.topUpCredits,
      charge.source,
    );
  }

  private payer(
    hold: CreditReservation,
    ingredientUserId?: string | null,
  ): string {
    const payer = hold.actorUserId ?? ingredientUserId;
    if (!payer)
      throw new BusinessLogicException(
        'Credit hold is missing its original payer',
      );
    return payer;
  }

  private async assertEligible(
    hold: CreditReservation,
    tx: PrismaTransactionClient,
  ): Promise<void> {
    const metadata = z.record(z.string(), z.unknown()).safeParse(hold.metadata);
    const crunIntent = z
      .object({ provider: z.literal('crun') })
      .safeParse(
        metadata.success ? metadata.data.submissionIntent : undefined,
      ).success;
    if (
      hold.workloadType !== MEDIA_GENERATION_WORKLOAD_TYPE ||
      !hold.workloadId ||
      !metadata.success ||
      metadata.data.assetId !== hold.workloadId ||
      crunIntent ||
      (metadata.success &&
        (metadata.data.modelQuote || metadata.data.quoteGroupReservationId))
    )
      throw new BusinessLogicException(
        'This hold requires its provider or quote-group recovery',
      );
    const task = await tx.crunGenerationTask.findFirst({
      where: {
        organizationId: hold.organizationId,
        isDeleted: false,
        OR: [{ reservationId: hold.id }, { ingredientId: hold.workloadId }],
      },
      select: { id: true },
    });
    if (task)
      throw new BusinessLogicException('Crun holds require Crun recovery');
  }
}
