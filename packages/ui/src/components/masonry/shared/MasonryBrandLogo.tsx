'use client';

import type { IIngredient } from '@genfeedai/contracts/interfaces';
import Image from 'next/image';

export interface MasonryBrandLogoProps {
  ingredient: IIngredient;
  isPublicGallery?: boolean;
  isPublicProfile?: boolean;
}

/**
 * Brand logo overlay for public gallery items
 */
export default function MasonryBrandLogo({
  ingredient,
  isPublicGallery = false,
  isPublicProfile = false,
}: MasonryBrandLogoProps) {
  // Only show in public galleries, not on profile pages
  if (!isPublicGallery || isPublicProfile) {
    return null;
  }

  if (!ingredient.brandLogoUrl) {
    return null;
  }

  return (
    <div className="absolute top-0 left-0 m-1 size-6 rounded-full overflow-hidden shadow-border z-10">
      <Image
        src={ingredient.brandLogoUrl}
        alt="Brand logo"
        width={24}
        height={24}
        className="size-auto object-cover object-center"
        sizes="24px"
        loading="lazy"
      />
    </div>
  );
}
