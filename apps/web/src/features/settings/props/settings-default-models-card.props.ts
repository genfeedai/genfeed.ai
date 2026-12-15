import type { ISetting } from '@genfeedai/contracts/interfaces';

export interface SettingsDefaultModelsCardProps {
  isSaving: boolean;
  onChange: (patch: Partial<ISetting>) => void;
  settings: Partial<ISetting> | undefined;
}
