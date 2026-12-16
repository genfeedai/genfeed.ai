import type { CreateCampaignParams } from '@api/services/integrations/meta-ads/interfaces/meta-ads.interface';
import type { buildMetaBudget } from '@api/services/integrations/meta-ads/utils/meta-budget.util';
import { META_CAMPAIGN_OBJECTIVES } from '@genfeedai/integrations';
import { BadRequestException } from '@nestjs/common';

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

  if (Object.keys(budget).length === 0) {
    data.is_adset_budget_sharing_enabled = false;
  }

  return data;
}
