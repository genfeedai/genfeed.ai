import type { ActivitySource } from '@genfeedai/contracts';
import { CreditReservationStatus } from '@genfeedai/contracts';
import { MEDIA_GENERATION_WORKLOAD_TYPE } from '@genfeedai/contracts/constants';
import type {
  IAddCreditsOptions,
  IBindCreditReservationOutputInput,
  ICreditReservation,
  ICreditsUtilsService,
  ICreditUsage,
  ICreditWalletSnapshot,
  ICycleRemainingMetrics,
  IDeductCreditsOptions,
  IOrganizationCreditsWithExpiration,
  IPlanUsagePeriod,
  IReleaseCreditReservationInput,
  IReserveCreditsInput,
  IResetCreditsOptions,
  ISettleCreditReservationInput,
} from '@genfeedai/contracts/interfaces/billing';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

@Traced()
@Injectable()
export class OssCreditsUtilsService implements ICreditsUtilsService {
  async checkOrganizationCreditsAvailable(
    _organizationId: string,
    _requiredCredits: number,
  ): Promise<boolean> {
    return true;
  }

  async getOrganizationCreditsBalance(
    _organizationId: string,
  ): Promise<number> {
    return Number.POSITIVE_INFINITY;
  }

  async deductCreditsFromOrganization(
    _organizationId: string,
    _userId: string,
    _creditsToDeduct: number,
    _description: string,
    _source?: ActivitySource,
    _options?: IDeductCreditsOptions,
  ): Promise<void> {
    return undefined;
  }

  async addOrganizationCreditsWithExpiration(
    _organizationId: string,
    _creditsToAdd: number,
    _source: string,
    _description: string,
    _expiresAt: Date,
    _options?: IAddCreditsOptions,
  ): Promise<void> {
    return undefined;
  }

  async refundOrganizationCredits(
    _organizationId: string,
    _creditsToRefund: number,
    _source: string,
    _description: string,
    _expiresAt: Date,
  ): Promise<void> {
    return undefined;
  }

  async resetOrganizationCredits(
    _organizationId: string,
    _newCreditAmount: number,
    _source: string,
    _description: string,
    _options?: IResetCreditsOptions,
  ): Promise<void> {
    return undefined;
  }

  async getOrganizationCreditsWithExpiration(
    _organizationId: string,
  ): Promise<IOrganizationCreditsWithExpiration> {
    return {
      credits: [],
      total: Number.POSITIVE_INFINITY,
    };
  }

  async getCycleRemainingMetrics(
    _organizationId: string,
    _cycleWindow: { cycleStartAt: Date; cycleEndAt: Date } | null,
    _currentBalance: number,
  ): Promise<ICycleRemainingMetrics> {
    return {
      cycleTotal: 0,
      cycleUsed: 0,
      remainingPercent: 100,
    };
  }

  async getCreditUsage(
    _organizationId: string,
    _planPeriod: IPlanUsagePeriod | null,
  ): Promise<ICreditUsage> {
    return { extraUsageUsd: Number.POSITIVE_INFINITY, included: null };
  }

  async getWalletSnapshot(
    _organizationId: string,
  ): Promise<ICreditWalletSnapshot> {
    return {
      available: Number.POSITIVE_INFINITY,
      billingAccountId: null,
      earned: 0,
      held: 0,
      id: 'oss',
      organizationId: _organizationId,
      settled: Number.POSITIVE_INFINITY,
      version: 0,
    };
  }

  async reserveCredits(
    input: IReserveCreditsInput,
  ): Promise<ICreditReservation> {
    return {
      actorUserId: input.actorUserId,
      amount: input.amount,
      billingAccountId: 'oss',
      createdAt: new Date().toISOString(),
      expiresAt: (input.expiresAt ?? new Date()).toISOString(),
      id: input.idempotencyKey,
      idempotencyKey: input.idempotencyKey,
      isDeleted: false,
      organizationId: input.organizationId,
      settledAmount: null,
      status: CreditReservationStatus.RESERVED,
      updatedAt: new Date().toISOString(),
      description: input.description ?? null,
      metadata: input.metadata ?? null,
      source: input.source ?? null,
      workloadId: input.workloadId ?? null,
      workloadType: input.workloadType ?? null,
    };
  }

  async settleReservation(
    input: ISettleCreditReservationInput,
  ): Promise<ICreditWalletSnapshot> {
    return this.getWalletSnapshot(input.organizationId);
  }

  // Unlimited wallets never place a hold or publish a balance change.
  async releaseAgentRoundHolds(): Promise<undefined> {
    return undefined;
  }

  async releaseReservation(
    input: IReleaseCreditReservationInput,
  ): Promise<ICreditWalletSnapshot> {
    return this.getWalletSnapshot(input.organizationId);
  }

  async bindReservationOutput(
    input: IBindCreditReservationOutputInput,
  ): Promise<ICreditReservation> {
    return this.reserveCredits({
      actorUserId: 'oss',
      amount: input.amount,
      expiresAt: input.expiresAt,
      idempotencyKey: input.reservationId,
      organizationId: input.organizationId,
      workloadId: input.workloadId,
      workloadType: input.workloadType ?? MEDIA_GENERATION_WORKLOAD_TYPE,
    });
  }

  async findReservationForWorkload(_input: {
    organizationId: string;
    workloadId: string;
    workloadType: string;
  }): Promise<ICreditReservation | null> {
    return null;
  }
}
