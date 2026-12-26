import type { CreateCampaignParams } from '@api/services/integrations/meta-ads/interfaces/meta-ads.interface';
import type { buildMetaBudget } from '@api/services/integrations/meta-ads/utils/meta-budget.util';
import type { MetaSpecialAdCategory } from '@genfeedai/contracts/constants/meta-special-ad-category.constant';
import { META_CAMPAIGN_OBJECTIVES } from '@genfeedai/integrations';
import { BadRequestException } from '@nestjs/common';
import { readMetaBudget } from './meta-budget.util';

/** The categories to send to Meta for what a person stated; `NONE` sends none. */
export function declaredSpecialAdCategories(
  stated: MetaSpecialAdCategory[],
): MetaSpecialAdCategory[] {
  if (!stated.includes('NONE')) return stated;
  if (stated.length > 1)
    throw new BadRequestException(
      'NONE cannot be combined with a special ad category.',
    );
  return [];
}

/** Meta reports an undeclared campaign as missing, `[]` or `['NONE']`. */
export function hasSameSpecialAdCategories(
  left: readonly string[] | undefined,
  right: readonly string[] | undefined,
): boolean {
  const key = (categories: readonly string[] = []) =>
    [...new Set(categories.filter((category) => category !== 'NONE'))]
      .sort()
      .join(',');
  return key(left) === key(right);
}

export function buildMetaCampaign(
  params: CreateCampaignParams,
  budget: ReturnType<typeof buildMetaBudget>,
): Record<string, unknown> {
  if (
    !META_CAMPAIGN_OBJECTIVES.some(
      (objective) => objective === params.objective,
    )
  ) {
    throw new BadRequestException(
      `Meta campaign creation requires a current objective: ${META_CAMPAIGN_OBJECTIVES.join(', ')}.`,
    );
  }

  const data: Record<string, unknown> = {
    name: params.name,
    objective: params.objective,
    special_ad_categories: JSON.stringify(params.specialAdCategories || []),
    status: params.status || 'PAUSED',
    ...budget,
  };

  if (params.specialAdCategories?.length && params.specialAdCategoryCountries) {
    data.special_ad_category_country = JSON.stringify(
      params.specialAdCategoryCountries,
    );
  }

  if (Object.keys(budget).length === 0) {
    data.is_adset_budget_sharing_enabled = false;
  }

  return data;
}

export type MetaGraphCampaign = {
  id: string;
  name: string;
  objective: string;
  status: string;
  daily_budget?: string;
  lifetime_budget?: string;
  special_ad_categories?: string[];
  start_time?: string;
  stop_time?: string;
};
/** An absent field is left out: `undefined` is not a JSON value. */
export function readMetaCampaign(campaign: MetaGraphCampaign, offset: number) {
  const dailyBudget = readMetaBudget(campaign.daily_budget, offset);
  const lifetimeBudget = readMetaBudget(campaign.lifetime_budget, offset);
  return {
    ...(dailyBudget === undefined ? {} : { dailyBudget }),
    id: campaign.id,
    ...(lifetimeBudget === undefined ? {} : { lifetimeBudget }),
    name: campaign.name,
    objective: campaign.objective,
    ...(campaign.special_ad_categories
      ? { specialAdCategories: campaign.special_ad_categories }
      : {}),
    ...(campaign.start_time ? { startTime: campaign.start_time } : {}),
    status: campaign.status,
    ...(campaign.stop_time ? { stopTime: campaign.stop_time } : {}),
  };
}
