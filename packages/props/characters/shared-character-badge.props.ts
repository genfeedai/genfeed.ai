import type { BrandCharacterListItem } from '@genfeedai/contracts/interfaces';

export interface SharedCharacterBadgeProps {
  character: Partial<BrandCharacterListItem>;
  className?: string;
}
