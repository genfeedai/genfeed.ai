import type { MarketingLocale } from '@website-src/i18n/locale-codes';
import type { ReactNode } from 'react';

export interface PageLayoutProps {
  children: ReactNode;
  compact?: boolean;
  description?: string;
  heroActions?: ReactNode;
  heroDetails?: ReactNode;
  heroProof?: ReactNode;
  heroVisual?: ReactNode;
  isHeroVisualStacked?: boolean;
  /** Language of the footer around the page; the page words are its own. */
  locale?: MarketingLocale;
  showFooter?: boolean;
  title: ReactNode;
  variant?: 'poster' | 'proof';
}

export interface TrainingPageProps {
  params: Promise<{ id: string }>;
}
