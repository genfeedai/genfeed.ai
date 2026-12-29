import type { IOrganizationSetting } from '@genfeedai/contracts/interfaces';

export type OrganizationSettingsChange = Partial<IOrganizationSetting>;

/** A page of a customer's Settings window that edits the stored settings. */
export interface CustomerSettingsPageProps {
  onChange: (change: OrganizationSettingsChange) => Promise<void>;
  settings: IOrganizationSetting;
}

export interface CustomerModelsPageProps {
  organizationId: string;
}

export interface CustomerSettingsWindowProps {
  organizationId: string;
  organizationLogoUrl?: string | null;
  organizationName: string;
}

export interface SavedInputRowProps {
  description?: string;
  id: string;
  inputMode?: 'numeric' | 'url';
  label: string;
  onSave: (value: string) => void;
  placeholder?: string;
  /** What is wrong with a typed value, or `null` when it can be saved. */
  validate: (value: string) => string | null;
  value: string;
}
