'use client';

import {
  type BrandCompletenessResult,
  type BrandForCompleteness,
  computeBrandCompleteness,
} from '@genfeedai/helpers';
import { useMemo } from 'react';

export function useBrandCompleteness(
  brand: BrandForCompleteness | null | undefined,
): BrandCompletenessResult | null {
  return useMemo(() => {
    if (!brand) return null;
    return computeBrandCompleteness(brand);
  }, [brand]);
}
