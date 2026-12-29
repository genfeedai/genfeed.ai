'use client';

import { useCollectionScope } from '@hooks/navigation/use-collection-scope/use-collection-scope';
import type { LayoutProps } from '@props/layout/layout.props';
import Container from '@ui/layout/container/Container';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Mail } from 'lucide-react';
import { useTranslations } from 'next-intl';
import NewsletterBrandGate from './NewsletterBrandGate';

export default function NewsletterScope({ children }: LayoutProps) {
  const translate = useTranslations('pages.publishing.newsletter.module');
  const { brandId, isReady } = useCollectionScope();
  if (!isReady || !brandId) {
    return (
      <Container icon={Mail} label={translate('title')}>
        {isReady ? (
          <NewsletterBrandGate title={translate('title')} />
        ) : (
          <InlineMessage tone="muted">{translate('loading')}</InlineMessage>
        )}
      </Container>
    );
  }
  return children;
}
