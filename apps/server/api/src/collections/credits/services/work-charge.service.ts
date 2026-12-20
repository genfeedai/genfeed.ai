import type { RecordOwedSettlementInput } from '@api/collections/credits/interfaces/owed-settlement.interface';
import type {
  WorkCharge,
  WorkChargeReceipt,
} from '@api/collections/credits/interfaces/work-charge.interface';
import { CreditReservationService } from '@api/collections/credits/services/credit-reservation.service';
import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import { isPrismaUniqueConstraintError } from '@api/collections/shared/slug-allocation.util';
import {
  BusinessLogicException,
  InsufficientCreditsException,
} from '@api/exceptions/business-logic.exception';
import {
  releaseTextCredits,
  reserveTextCredits,
  settleTextCredits,
  type TextCreditHold,
} from '@api/helpers/utils/credits/text-credit-hold.util';
import { CreditReservationStatus } from '@genfeedai/contracts';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/** Charges work that finishes while its caller waits. */
@Traced()
@Injectable()
export class WorkChargeService {
  constructor(
    private readonly credits: CreditsUtilsService,
    private readonly reservations: CreditReservationService,
    private readonly loggerService: LoggerService,
  ) {}

  /**
   * Holds the price, runs the work, then charges the hold. Work that fails
   * gives the hold back, so a retry starts from a fresh one. A worker that
   * dies after the charge makes the same work run again: that run is free.
   *
   * `isBillable` says whether a finished result is worth its price. A result
   * that is not (a free fallback was used) gives the hold back too.
   */
  async run<T>(
    charge: WorkCharge,
    work: () => Promise<T>,
    isBillable: (result: T) => boolean = () => true,
  ): Promise<T> {
    return (await this.runCharged(charge, work, isBillable)).result;
  }

  /** The same, for a caller that reports what the run was charged. */
  runCharged<T>(
    charge: WorkCharge,
    work: () => Promise<T>,
    isBillable: (result: T) => boolean = () => true,
  ): Promise<WorkChargeReceipt<T>> {
    return this.charge(charge, work, (result) =>
      isBillable(result) ? charge.credits : 0,
    );
  }

  /**
   * The same for work whose price depends on what came out: `credits` is the
   * most it can cost, `price` what this result costs. A result priced at
   * nothing gives the whole hold back.
   */
  async runPriced<T>(
    charge: WorkCharge,
    work: () => Promise<T>,
    price: (result: T) => number,
  ): Promise<T> {
    return (await this.charge(charge, work, price)).result;
  }

  private async charge<T>(
    { credits, workloadId, workloadType, ...charge }: WorkCharge,
    work: () => Promise<T>,
    price: (result: T) => number,
  ): Promise<WorkChargeReceipt<T>> {
    const { organizationId } = charge;
    const previous = await this.credits.findReservationForWorkload({
      organizationId,
      workloadId,
      workloadType,
    });
    if (previous?.status === CreditReservationStatus.SETTLED)
      return { chargedCredits: 0, result: await work() };

    const hold = await this.hold({
      ...charge,
      credits,
      workloadId,
      workloadType,
    });

    let result: T;
    try {
      result = await work();
    } catch (error: unknown) {
      await releaseTextCredits(this.credits, hold, organizationId);
      throw error;
    }
    const actualCredits = Math.min(price(result), credits);
    if (actualCredits <= 0) {
      await releaseTextCredits(this.credits, hold, organizationId);
      return { chargedCredits: 0, result };
    }

    const settlementIdempotencyKey = `${workloadType}:${workloadId}:settled`;
    try {
      await settleTextCredits(this.credits, hold, {
        ...charge,
        actualCredits,
        settlementIdempotencyKey,
      });
    } catch (error: unknown) {
      if (isPrismaUniqueConstraintError(error)) {
        // Another worker finished this work first and paid for it.
        await releaseTextCredits(this.credits, hold, organizationId);
        return { chargedCredits: 0, result };
      }
      // The output exists. Failing here would make the caller retry the work
      // and call the provider a second time. The hold keeps what is owed, so
      // the expiry sweep charges it once instead of giving it back.
      await this.recordOwed(
        {
          organizationId,
          owed: {
            actualCredits,
            actorUserId: charge.userId,
            ...(charge.brandId ? { brandId: charge.brandId } : {}),
            description: charge.description,
            settlementIdempotencyKey,
            source: charge.source,
          },
          reservationId: hold.reservationId,
        },
        workloadType,
        error,
      );
      return { chargedCredits: 0, result };
    }
    return { chargedCredits: actualCredits, result };
  }

  private async recordOwed(
    input: RecordOwedSettlementInput,
    workloadType: string,
    error: unknown,
  ): Promise<void> {
    const context = {
      organizationId: input.organizationId,
      reservationId: input.reservationId,
      workloadType,
    };
    this.loggerService.error(
      'WorkChargeService could not settle finished work',
      error,
      context,
    );
    let isKept = false;
    let recordError: unknown;
    try {
      isKept = await this.reservations.recordOwedSettlement(input);
    } catch (caught: unknown) {
      recordError = caught;
    }
    // Without the owed charge the sweep gives this hold back: the work is free.
    if (!isKept)
      this.loggerService.error(
        'WorkChargeService could not keep the owed charge',
        recordError,
        context,
      );
  }

  /** A wallet that cannot cover the work is refused with what it needs. */
  private async hold({
    credits,
    ...charge
  }: WorkCharge): Promise<TextCreditHold> {
    try {
      return await reserveTextCredits(this.credits, {
        ...charge,
        holdCredits: credits,
      });
    } catch (error: unknown) {
      if (
        error instanceof BusinessLogicException &&
        error.errorCode === 'INSUFFICIENT_CREDITS'
      ) {
        throw new InsufficientCreditsException(
          credits,
          await this.credits.getOrganizationCreditsBalance(
            charge.organizationId,
          ),
        );
      }
      throw error;
    }
  }
}
