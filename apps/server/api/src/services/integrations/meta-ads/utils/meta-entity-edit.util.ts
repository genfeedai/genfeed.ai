import { isReviewedEditSaved } from '@api/services/ads-gateway/ads-reviewed-edit.util';
import type { AdsReviewedValues } from '@genfeedai/contracts/interfaces';
import { traced } from '@libs/tracing/traced';
import { BadRequestException } from '@nestjs/common';
import type {
  MetaGraphAdCreative,
  MetaGraphAdSet,
  UpdateCampaignParams,
} from '../interfaces/meta-ads.interface';
import { META_AD_CREATIVE_EXPANSION } from './meta-ad-creative-read.util';
import { META_AD_SET_FIELDS } from './meta-ad-set.util';
import {
  buildMetaBudget,
  hasMetaBudget,
  readMetaBudget,
} from './meta-budget.util';

export const META_CAMPAIGN_FIELDS =
  'id,name,objective,status,daily_budget,lifetime_budget,special_ad_categories,start_time,stop_time';
const fields = {
  campaign: META_CAMPAIGN_FIELDS,
  adset: META_AD_SET_FIELDS,
  ad: `id,name,status,adset_id,${META_AD_CREATIVE_EXPANSION}`,
};
const identity = {
  campaign: 'objective',
  adset: 'campaign_id',
  ad: 'adset_id',
} as const;

export type MetaEditRow = MetaGraphAdSet & {
  account_id: string;
  objective?: string;
  stop_time?: string;
  adset_id?: string;
  creative?: MetaGraphAdCreative;
};
export type MetaEditInput = UpdateCampaignParams & {
  endTime?: string;
  expected?: AdsReviewedValues;
};
export type MetaEditLevel = keyof typeof fields;

export function assertMetaPaused(status: unknown) {
  if (status !== undefined && status !== 'PAUSED')
    throw new BadRequestException('Only PAUSED is supported.');
}

export const editMetaEntity = traced(
  'editMetaEntity',
  async (
    level: MetaEditLevel,
    id: string,
    account: string,
    input: MetaEditInput,
    graph: {
      read: (fields: string) => Promise<MetaEditRow>;
      write: (data: Record<string, unknown>) => Promise<unknown>;
      offset: () => Promise<number>;
      refreshFailed: () => void;
    },
  ) => {
    assertMetaPaused(input.status);
    const { dailyBudget, lifetimeBudget, name, endTime, status } = input;
    const budget = dailyBudget ?? lifetimeBudget;
    if (
      hasMetaBudget(input) &&
      (level === 'ad' ||
        (dailyBudget !== undefined && lifetimeBudget !== undefined) ||
        !Number.isFinite(budget) ||
        !budget ||
        budget <= 0)
    ) {
      throw new BadRequestException(
        'Supply one positive daily or lifetime budget on a campaign or ad set.',
      );
    }
    const data: Record<string, unknown> = {};
    if (name !== undefined) {
      if (!name?.trim()) throw new BadRequestException('Name cannot be blank.');
      data.name = name;
    }
    if (status !== undefined) data.status = status;
    if (endTime !== undefined) {
      if (level !== 'adset' || !endTime)
        throw new BadRequestException(
          'An end time is only valid on an ad set.',
        );
      data.end_time = endTime;
    }
    if (!hasMetaBudget(input) && !Object.keys(data).length)
      throw new BadRequestException('Provide at least one change.');
    const key = identity[level];
    const read = async (selection: string) => {
      const row = await graph.read(`account_id,${selection}`);
      if (row.id !== id || `act_${row.account_id}` !== account || !row[key])
        throw new BadRequestException(
          'Meta object unavailable for this account and level.',
        );
      return { row, identityValue: row[key] };
    };
    const before = await read(
      input.expected
        ? fields[level]
        : level === 'adset'
          ? 'id,campaign_id,billing_event'
          : `id,${key}`,
    );
    let offset: number | undefined;
    if (budget !== undefined) {
      offset = await graph.offset();
      const converted = buildMetaBudget(input, offset);
      if (
        (converted.daily_budget ?? converted.lifetime_budget ?? 0) / offset !==
        budget
      )
        throw new BadRequestException(
          'Budget precision exceeds the account currency.',
        );
      Object.assign(data, converted);
    }
    const withOffset = async ({ row, identityValue }: typeof before) => ({
      row,
      identityValue,
      offset:
        offset ??
        (row.daily_budget || row.lifetime_budget ? await graph.offset() : 1),
    });
    if (input.expected) {
      const { row } = before;
      const current = {
        name: row.name,
        dailyBudget: readMetaBudget(row.daily_budget, offset ?? 1),
        lifetimeBudget: readMetaBudget(row.lifetime_budget, offset ?? 1),
        endTime: row.end_time,
      };
      if (isReviewedEditSaved(current, input)) return withOffset(before);
    }
    await graph.write(data);
    try {
      return await withOffset(await read(fields[level]));
    } catch {
      graph.refreshFailed();
      return null;
    }
  },
);
