import type {
  ConsentScopeTile,
  ConsentTileKey,
} from '@app/(public)/oauth/consent/consent-scopes';

export interface ConsentPermissionListProps {
  clientName: string;
  isDisabled: boolean;
  onToggle: (key: ConsentTileKey, isAdded: boolean) => void;
  tiles: ConsentScopeTile[];
}
