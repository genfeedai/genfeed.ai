import type { IOrganizationSetting } from '@genfeedai/contracts/interfaces';
export type WebhookFormState = {
  isWebhookEnabled: boolean;
  webhookEndpoint: string;
  webhookEventTypes: string[];
  webhookSecret: string;
};

/** One organization's endpoint, a row of the Webhooks table. */
export interface WebhookRow {
  id: string;
  label: string;
  logoUrl: string | null;
  settings: IOrganizationSetting | null;
}
