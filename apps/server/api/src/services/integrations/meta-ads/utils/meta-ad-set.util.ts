import type {
  CreateAdSetParams,
  MetaAdSet,
  MetaGraphAdSet,
} from '@api/services/integrations/meta-ads/interfaces/meta-ads.interface';
import { buildMetaAdSetTargeting } from '@api/services/integrations/meta-ads/utils/meta-ads-targeting.util';
import {
  type buildMetaBudget,
  readMetaBudget,
} from '@api/services/integrations/meta-ads/utils/meta-budget.util';

export const META_AD_SET_FIELDS =
  'id,name,status,campaign_id,daily_budget,lifetime_budget,start_time,end_time,optimization_goal,targeting';

/** What Meta is sent for a new ad set. It is always created paused. */
export function buildMetaAdSet(
  params: CreateAdSetParams,
  budget: ReturnType<typeof buildMetaBudget>,
): Record<string, unknown> {
  return {
    billing_event: params.billingEvent,
    campaign_id: params.campaignId,
    name: params.name,
    optimization_goal: params.optimizationGoal,
    status: 'PAUSED',
    targeting: buildMetaAdSetTargeting(params.targeting, true),
    ...budget,
    ...(params.promotedObject && {
      promoted_object: JSON.stringify({
        custom_event_type: params.promotedObject.customEventType,
        pixel_id: params.promotedObject.pixelId,
      }),
    }),
    ...(params.startTime && { start_time: params.startTime }),
    ...(params.endTime && { end_time: params.endTime }),
  };
}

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
