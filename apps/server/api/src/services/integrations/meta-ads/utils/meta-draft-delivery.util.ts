import {
  META_AD_AGE,
  META_AGE_LOCKED_CATEGORIES,
  type MetaSpecialAdCategory,
} from '@genfeedai/contracts/constants/meta-special-ad-category.constant';
import type { MetaDraftDelivery } from '@genfeedai/contracts/interfaces';
import { BadRequestException } from '@nestjs/common';

export function assertMetaDraftAges(
  { ageMax, ageMin }: Pick<MetaDraftDelivery, 'ageMax' | 'ageMin'>,
  categories: readonly MetaSpecialAdCategory[],
): void {
  if (ageMin > ageMax)
    throw new BadRequestException(
      'The youngest age cannot be above the oldest age.',
    );
  if (
    categories.some((category) =>
      META_AGE_LOCKED_CATEGORIES.includes(category),
    ) &&
    (ageMin !== META_AD_AGE.ADULT || ageMax !== META_AD_AGE.MAX)
  )
    throw new BadRequestException(
      `Meta shows ads of this special ad category to ages ${META_AD_AGE.ADULT} to ${META_AD_AGE.MAX}+ only.`,
    );
}
