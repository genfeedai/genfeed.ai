import type { WorkCharge } from '@api/collections/credits/interfaces/work-charge.interface';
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
    return this.runPriced(charge, work, (result) =>
      isBillable(result) ? charge.credits : 0,
    );
  }

  /**
   * The same for work whose price depends on what came out: `credits` is the
   * most it can cost, `price` what this result costs. A result priced at
   * nothing gives the whole hold back.
   */
  async runPriced<T>(
    { credits, workloadId, workloadType, ...charge }: WorkCharge,
    work: () => Promise<T>,
    price: (result: T) => number,
  ): Promise<T> {
    const { organizationId } = charge;
    const previous = await this.credits.findReservationForWorkload({
      organizationId,
      workloadId,
      workloadType,
    });
    if (previous?.status === CreditReservationStatus.SETTLED) return work();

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
      return result;
    }

    try {
      await settleTextCredits(this.credits, hold, {
        ...charge,
        actualCredits,
        settlementIdempotencyKey: `${workloadType}:${workloadId}:settled`,
      });
    } catch (error: unknown) {
      if (isPrismaUniqueConstraintError(error)) {
        // Another worker finished this work first and paid for it.
        await releaseTextCredits(this.credits, hold, organizationId);
        return result;
      }
      // The output exists. Failing here would make the caller retry the work
      // and call the provider a second time.
      this.loggerService.error(
        'WorkChargeService could not settle finished work',
        error,
        {
          organizationId,
          reservationId: hold.reservationId,
          workloadType,
        },
      );
    }
    return result;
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
