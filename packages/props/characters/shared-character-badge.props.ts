import type { BrandCharacterListItem } from '@genfeedai/contracts/interfaces';

export interface SharedCharacterBadgeProps {
  character: Pick<
    BrandCharacterListItem,
    'availabilityMode' | 'availableBrandCount' | 'owningBrandName'
  >;
  className?: string;
}
