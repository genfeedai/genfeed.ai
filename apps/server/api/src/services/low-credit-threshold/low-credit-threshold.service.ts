import { CreditTransactionsService } from '@api/collections/credits/services/credit-transactions.service';
import { resolveLowCreditThreshold } from '@api/collections/credits/services/low-credit-threshold.util';
import { readIsNeverPaid } from '@api/collections/credits/services/never-paid-state.util';
import { DefaultGenerationAffordabilityService } from '@api/services/router/default-generation-affordability.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type { ILowCreditStanding } from '@genfeedai/contracts/interfaces/billing';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/**
 * One owner for "is this organization running low?". The credit-deduction
 * alert, the paid credit-low email and the app's low-balance banner all read
 * the threshold from here (`resolveLowCreditThreshold`): one default image
 * for a never-paid organization, 10% of the latest paid grant (never below
 * one default image) for a paying one, and no alert when nothing is known.
 */
@Traced()
@Injectable()
export class LowCreditThresholdService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly defaultGenerationAffordability: DefaultGenerationAffordabilityService,
    private readonly creditTransactionsService: CreditTransactionsService,
  ) {}

  async resolve(organizationId: string): Promise<ILowCreditStanding> {
    const isNeverPaid = await readIsNeverPaid(this.prisma, organizationId);
    const settings = await this.prisma.organizationSetting.findFirst({
      select: { defaultImageModel: true },
      where: { organizationId },
    });
    const [defaultImageCredits, latestPaidGrantCredits] = await Promise.all([
      this.defaultGenerationAffordability.getDefaultImageCredits(
        organizationId,
        settings?.defaultImageModel,
      ),
      isNeverPaid
        ? Promise.resolve(null)
        : this.creditTransactionsService.getLatestPaidGrantCredits(
            organizationId,
          ),
    ]);
    return {
      isNeverPaid,
      threshold: resolveLowCreditThreshold({
        defaultImageCredits,
        isNeverPaid,
        latestPaidGrantCredits,
      }),
    };
  }
}
