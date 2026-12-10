import type { IPaginationParams } from '../core/common.interface';

/**
 * Where an event buyer stands with Genfeed itself. `none`: no Genfeed account
 * uses the buyer's email. `account`: an account exists. `paid`: the account
 * owns an organization on a paid plan.
 */
export type EventOrderConversionStage = 'account' | 'none' | 'paid';

/** The ad and landing-page tags a buyer arrived with, as stored on the order. */
export interface IEventOrderAttribution {
  fbclid?: string;
  gclid?: string;
  landingUrl?: string;
  ref?: string;
  utmCampaign?: string;
  utmContent?: string;
  utmMedium?: string;
  utmSource?: string;
  utmTerm?: string;
}

/**
 * One event order for the back-office service. `paidCents` is the sum of the
 * order's paid checkouts and `costCents` the provider cost of its photos, both
 * in the order's `currency`. `accountCreatedAt` and `subscriptionTier` come from
 * the Genfeed account that uses `email`, when there is one.
 */
export interface IEventOrdersReportOrder {
  accountCreatedAt: string | null;
  attribution: IEventOrderAttribution;
  conversionStage: EventOrderConversionStage;
  costCents: number;
  createdAt: string;
  currency: string;
  email: string;
  id: string;
  locale: string;
  lookKeys: string[];
  paidAt: string | null;
  paidCents: number;
  readyAt: string | null;
  slug: string;
  status: string;
  subscriptionTier: string | null;
}

export interface IEventOrdersReport {
  generatedAt: string;
  orders: IEventOrdersReportOrder[];
  /** Which page of orders this report carries, with the total. */
  pagination: IPaginationParams;
}
