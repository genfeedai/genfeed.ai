import type { ConsentTileKey } from '@app/(public)/oauth/consent/consent-scopes';
import type { LucideIcon } from 'lucide-react';

export interface ConsentScopeTile {
  addableScopes: string[];
  icon: LucideIcon;
  isDisabled: boolean;
  isGranted: boolean;
  key: ConsentTileKey;
}

export interface ConsentPermissionListProps {
  clientName: string;
  isDisabled: boolean;
  onToggle: (key: ConsentTileKey, isAdded: boolean) => void;
  tiles: ConsentScopeTile[];
}
