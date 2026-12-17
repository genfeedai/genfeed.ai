import type {
  GoogleAdsBudgetRow,
  GoogleAdsBudgetUpdate,
  GoogleAdsUpdateCampaignInput,
} from '@api/services/integrations/google-ads/interfaces/google-ads.interface';
import { BadRequestException } from '@nestjs/common';

const MICROS_PER_UNIT = 1_000_000;

export const GOOGLE_ADS_BUDGET_FIELDS = [
  'campaign_budget.resource_name',
  'campaign_budget.period',
  'campaign_budget.reference_count',
].join(', ');

/**
 * Google fixes a budget's type when the campaign is created, and one budget can
 * pay for several campaigns. Either mismatch would change spending the caller
 * did not name, so it is refused.
 */
export function toGoogleAdsBudgetUpdate(
  budget: GoogleAdsBudgetRow['campaignBudget'] | undefined,
  input: GoogleAdsUpdateCampaignInput,
): GoogleAdsBudgetUpdate {
  const { dailyBudget, lifetimeBudget } = input;
  if (dailyBudget !== undefined && lifetimeBudget !== undefined) {
    throw new BadRequestException(
      'Set either a daily or a lifetime budget on a Google Ads campaign, not both.',
    );
  }

  const amount = dailyBudget ?? lifetimeBudget ?? 0;
  if (!(amount > 0)) {
    throw new BadRequestException(
      'A Google Ads campaign budget must be greater than zero.',
    );
  }
  if (!budget) {
    throw new BadRequestException(
      'Google Ads returned no budget for this campaign. Nothing was changed.',
    );
  }
  if (Number(budget.referenceCount ?? 0) > 1) {
    throw new BadRequestException(
      'This budget is shared with other Google Ads campaigns. Change it in Google Ads.',
    );
  }

  const isLifetimeBudget = budget.period === 'CUSTOM_PERIOD';
  if (isLifetimeBudget !== (lifetimeBudget !== undefined)) {
    throw new BadRequestException(
      `This Google Ads campaign has a ${isLifetimeBudget ? 'lifetime' : 'daily'} budget, and Google cannot change its type.`,
    );
  }

  const micros = Math.round(amount * MICROS_PER_UNIT);
  return isLifetimeBudget
    ? {
        update: {
          resourceName: budget.resourceName,
          totalAmountMicros: micros,
        },
        updateMask: 'total_amount_micros',
      }
    : {
        update: { amountMicros: micros, resourceName: budget.resourceName },
        updateMask: 'amount_micros',
      };
}
