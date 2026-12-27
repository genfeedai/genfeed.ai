'use client';

import { PersonaAvailabilityMode } from '@genfeedai/contracts';
import type { BrandCharacterListItem } from '@genfeedai/contracts/interfaces';
import { Badge } from '@ui/primitives/badge';
import { Share2 } from 'lucide-react';
import { useTranslations } from 'next-intl';

export interface SharedCharacterBadgeProps {
  character: Partial<BrandCharacterListItem>;
  className?: string;
}

/**
 * Says how far a character is shared. A character for all brands gets no
 * number: a viewer may see only some of the brands. The owning brand is named
 * only when the viewer can see it.
 */
export default function SharedCharacterBadge({
  character,
  className,
}: SharedCharacterBadgeProps) {
  const translate = useTranslations('common.settings.characters.availability');
  const brand = character.owningBrandName;
  const count = character.availableBrandCount ?? 0;

  let text: string;
  if (character.availabilityMode === PersonaAvailabilityMode.ALL_BRANDS) {
    text = brand
      ? translate('sharedBadgeAllBrands', { brand })
      : translate('sharedBadgeAllBrandsUnnamed');
  } else {
    text = brand
      ? translate('sharedBadge', { brand, count })
      : translate('sharedBadgeUnnamed', { count });
  }

  return (
    <Badge className={className} icon={<Share2 />}>
      {text}
    </Badge>
  );
}
