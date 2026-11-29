import type { Brand } from '@genfeedai/models/organization/brand.model';
import type { ReactNode } from 'react';

export interface BrandPickerCardProps {
  brand: Brand;
  href: string;
  'data-testid'?: string;
}

export interface BrandFactsProps {
  brand: Brand;
  className?: string;
}

/** One known fact on a brand's fact line. */
export interface BrandFact {
  id: string;
  node: ReactNode;
}
