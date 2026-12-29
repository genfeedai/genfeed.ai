import type { Voice } from '@models/ingredients/voice.model';

export interface VoiceCatalogRowProps {
  isBrandDefault: boolean;
  isOrgDefault: boolean;
  isSavingBrandDefault: boolean;
  isSavingOrgDefault: boolean;
  isSharing?: boolean;
  onDelete?: (() => void) | null;
  onSaveBrandDefault?: (() => void) | null;
  onSaveOrganizationDefault: () => void;
  onShare?: (() => void) | null;
  selectedBrandLabel?: string;
  voice: Voice;
}
