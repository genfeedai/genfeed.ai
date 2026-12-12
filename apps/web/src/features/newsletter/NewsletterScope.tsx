'use client';

import { useCollectionScope } from '@hooks/navigation/use-collection-scope/use-collection-scope';
import type { LayoutProps } from '@props/layout/layout.props';
import { InlineMessage } from '@ui/primitives/inline-message';
import { useTranslations } from 'next-intl';
import NewsletterBrandGate from './NewsletterBrandGate';

export default function NewsletterScope({ children }: LayoutProps) {
  const translate = useTranslations('pages.publishing.newsletter.module');
  const { brandId, isReady } = useCollectionScope();
  if (!isReady)
    return <InlineMessage tone="muted">{translate('loading')}</InlineMessage>;
  if (!brandId) return <NewsletterBrandGate title={translate('title')} />;
  return children;
}
