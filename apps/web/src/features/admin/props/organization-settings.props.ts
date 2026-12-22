import type { IOrganizationSetting } from '@genfeedai/contracts/interfaces';
import type { ChangeEvent } from 'react';

/** `secret` is write-only: the response only says whether a value is set. */
export type SettingType = 'boolean' | 'number' | 'string' | 'secret' | 'array';

export interface EditSettingModalProps {
  label: string;
  value: unknown;
  type: SettingType;
  onSave: (value: unknown) => Promise<void>;
  onCancel: () => void;
}

export interface SettingInputProps {
  label: string;
  type: SettingType;
  editedValue: unknown;
  isSaving: boolean;
  onBooleanToggle: () => void;
  onScalarChange: (e: ChangeEvent<HTMLInputElement>) => void;
}

export interface SettingTableRow {
  group: string;
  key: keyof IOrganizationSetting;
  label: string;
  type: SettingType;
  value: unknown;
}

export interface OrganizationSettingsTableProps {
  settings: IOrganizationSetting | null;
  isLoading: boolean;
  organizationId: string;
  onUpdate: () => void;
}

export interface SettingGroup {
  label: string;
  settings: Array<{
    key: keyof IOrganizationSetting;
    label: string;
    type: SettingType;
  }>;
}

export interface SelectedSetting {
  key: string;
  label: string;
  value: unknown;
  type: SettingType;
}

export interface SettingGroupDefinition {
  id: string;
  settings: Array<Pick<SettingGroup['settings'][number], 'key' | 'type'>>;
}
