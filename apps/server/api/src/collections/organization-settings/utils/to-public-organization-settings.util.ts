import { isRecord } from '@genfeedai/utils/data/extract.util';

interface OrganizationSettingSecrets {
  byokKeys?: unknown;
  byokOpenrouterApiKey?: unknown;
  webhookSecret?: unknown;
}

export type PublicOrganizationSettings<T> = Omit<
  T,
  keyof OrganizationSettingSecrets
> & {
  hasByokKeys: boolean;
  hasByokOpenrouterApiKey: boolean;
  hasWebhookSecret: boolean;
};

/**
 * Organization settings as a response may carry them: the stored secrets are
 * removed and replaced by whether each one is set.
 */
export function toPublicOrganizationSettings<
  T extends OrganizationSettingSecrets,
>(settings: T): PublicOrganizationSettings<T> {
  const { byokKeys, byokOpenrouterApiKey, webhookSecret, ...publicSettings } =
    settings;

  return {
    ...publicSettings,
    hasByokKeys:
      isRecord(byokKeys) &&
      Object.values(byokKeys).some(
        (entry) => isRecord(entry) && Boolean(entry.apiKey),
      ),
    hasByokOpenrouterApiKey: Boolean(byokOpenrouterApiKey),
    hasWebhookSecret: Boolean(webhookSecret),
  };
}
