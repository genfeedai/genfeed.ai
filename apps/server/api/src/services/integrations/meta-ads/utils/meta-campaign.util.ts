import type { CreateCampaignParams } from '@api/services/integrations/meta-ads/interfaces/meta-ads.interface';
import type { buildMetaBudget } from '@api/services/integrations/meta-ads/utils/meta-budget.util';
import { META_CAMPAIGN_OBJECTIVES } from '@genfeedai/integrations';
import { BadRequestException } from '@nestjs/common';
import { readMetaBudget } from './meta-budget.util';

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
  start_time?: string;
  stop_time?: string;
};
export function readMetaCampaign(campaign: MetaGraphCampaign, offset: number) {
  return {
    dailyBudget: readMetaBudget(campaign.daily_budget, offset),
    id: campaign.id,
    lifetimeBudget: readMetaBudget(campaign.lifetime_budget, offset),
    name: campaign.name,
    objective: campaign.objective,
    startTime: campaign.start_time,
    status: campaign.status,
    stopTime: campaign.stop_time,
  };
}
