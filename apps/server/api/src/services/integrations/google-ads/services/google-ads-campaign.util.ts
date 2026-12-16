import type {
  GoogleAdsCampaign,
  GoogleAdsCampaignRow,
} from '@api/services/integrations/google-ads/interfaces/google-ads.interface';
import { DateTime } from 'luxon';

export const GOOGLE_ADS_CAMPAIGN_FIELDS = [
  'campaign.id',
  'campaign.name',
  'campaign.status',
  'campaign.advertising_channel_type',
  'campaign.start_date_time',
  'campaign.end_date_time',
  'campaign_budget.amount_micros',
  'campaign_budget.total_amount_micros',
  'customer.time_zone',
].join(', ');

export function toGoogleAdsCampaign(
  row: GoogleAdsCampaignRow,
): GoogleAdsCampaign {
  const timeZone = row.customer?.timeZone;

  return {
    advertisingChannelType: row.campaign.advertisingChannelType,
    budgetAmountMicros: row.campaignBudget?.amountMicros,
    endDate: readAccountTime(row.campaign.endDateTime, timeZone),
    id: row.campaign.id,
    name: row.campaign.name,
    startDate: readAccountTime(row.campaign.startDateTime, timeZone),
    status: row.campaign.status,
    totalBudgetAmountMicros: row.campaignBudget?.totalAmountMicros,
  };
}

/**
 * Google writes campaign times as "yyyy-MM-dd HH:mm:ss" in the account's time
 * zone. Without that zone the instant is unknown, so no date is returned.
 */
function readAccountTime(
  value: string | undefined,
  timeZone: string | undefined,
): string | undefined {
  if (!value || !timeZone) {
    return undefined;
  }

  const time = DateTime.fromSQL(value, { zone: timeZone });
  return time.isValid ? time.toJSDate().toISOString() : undefined;
}
