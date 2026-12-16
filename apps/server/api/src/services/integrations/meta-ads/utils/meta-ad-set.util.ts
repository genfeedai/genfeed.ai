import type {
  MetaAdSet,
  MetaGraphAdSet,
} from '@api/services/integrations/meta-ads/interfaces/meta-ads.interface';
import { readMetaBudget } from '@api/services/integrations/meta-ads/utils/meta-budget.util';

export const META_AD_SET_FIELDS =
  'id,name,status,campaign_id,daily_budget,lifetime_budget,start_time,end_time,optimization_goal,targeting';

export function readMetaAdSet(
  adSet: MetaGraphAdSet,
  budgetOffset: number,
): MetaAdSet {
  return {
    campaignId: adSet.campaign_id,
    dailyBudget: readMetaBudget(adSet.daily_budget, budgetOffset),
    endTime: adSet.end_time,
    id: adSet.id,
    lifetimeBudget: readMetaBudget(adSet.lifetime_budget, budgetOffset),
    name: adSet.name,
    optimizationGoal: adSet.optimization_goal,
    startTime: adSet.start_time,
    status: adSet.status,
    targeting: adSet.targeting,
  };
}
