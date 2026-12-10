import type { IByokProviderStatus } from '@genfeedai/contracts/interfaces';

export type ByokProviderRowProps = {
  providerStatus: IByokProviderStatus;
  /** False when the organization's plan does not include BYOK; removal stays available. */
  canAddKey: boolean;
  /** True when "All organizations" scope sees differing key status across orgs. */
  isMixed?: boolean;
  isRemoving: boolean;
  /** The organization the key belongs to, shown as its avatar on the row. */
  organization: { label: string; logoUrl?: string | null } | null;
  /** Opens the key form, to add a key or replace the one stored. */
  onAddKey: () => void;
  onRemoveKey: () => void;
};

export type ByokProviderKeyFormProps = {
  providerStatus: IByokProviderStatus;
  apiKeyValue: string;
  apiSecretValue: string;
  isSaving: boolean;
  isValidating: boolean;
  onApiKeyChange: (value: string) => void;
  onApiSecretChange: (value: string) => void;
  onCancel: () => void;
  onValidateAndSave: () => void;
};
