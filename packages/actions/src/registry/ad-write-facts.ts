import { META_DRAFT_GOAL_LABELS } from '@genfeedai/contracts/constants/meta-draft-ads.constant';
import { META_SPECIAL_AD_CATEGORY_LABELS } from '@genfeedai/contracts/constants/meta-special-ad-category.constant';
import type { AdWriteFact } from '../interfaces/ad-write-fact.interface';

/**
 * What each write to an ad account shows before approval, in reading order.
 * The special ad category leads so no length limit can cut it off.
 */
const AD_WRITE_FACT_LABELS: Record<string, Record<string, string>> = {
  create_ads_meta_draft: {
    specialAdCategories: 'Special ad category',
    goal: 'Goal',
    pixelId: 'Pixel',
    adAccountId: 'Ad account',
    name: 'Name',
    headline: 'Headline',
    linkUrl: 'Link',
  },
  update_ads_ad: {
    adId: 'Ad',
    status: 'Status',
    name: 'New name',
    adAccountId: 'Ad account',
  },
  update_ads_adset: {
    adSetId: 'Ad set',
    dailyBudget: 'Daily budget',
    lifetimeBudget: 'Lifetime budget',
    status: 'Status',
    endTime: 'End',
    name: 'New name',
    adAccountId: 'Ad account',
  },
  update_ads_campaign: {
    campaignId: 'Campaign',
    dailyBudget: 'Daily budget',
    lifetimeBudget: 'Lifetime budget',
    status: 'Status',
    name: 'New name',
    adAccountId: 'Ad account',
  },
};

function factValue(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number'
    ? String(value).trim()
    : '';
}

function categoryValue(value: unknown): string {
  const labels: Record<string, string> = META_SPECIAL_AD_CATEGORY_LABELS;
  return Array.isArray(value)
    ? value
        .map((category) => labels[String(category)] ?? String(category))
        .join(', ')
    : '';
}

function goalValue(value: unknown): string {
  const labels: Record<string, string> = META_DRAFT_GOAL_LABELS;
  return labels[String(value)] ?? factValue(value);
}

/** The facts of an ad account write, or null for any other tool. */
export function describeAdWrite(
  toolName: string,
  args: Record<string, unknown>,
): AdWriteFact[] | null {
  const labels = AD_WRITE_FACT_LABELS[toolName];
  if (!labels) return null;
  return Object.entries(labels).flatMap(([key, label]) => {
    const value =
      key === 'specialAdCategories'
        ? categoryValue(args[key])
        : key === 'goal'
          ? goalValue(args[key])
          : factValue(args[key]);
    return value ? [{ label, value }] : [];
  });
}
