'use client';

import { useCollectionScope } from '@hooks/navigation/use-collection-scope/use-collection-scope';
import type { LayoutProps } from '@props/layout/layout.props';
import { EmptyState } from '@ui/primitives/empty-state';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Megaphone } from 'lucide-react';
import { useTranslations } from 'next-intl';

export default function AdsScope({ children }: LayoutProps) {
  const translate = useTranslations('pages.adsManager');
  const { brandId, isReady } = useCollectionScope();
  if (!isReady)
    return <InlineMessage tone="muted">{translate('loading')}</InlineMessage>;
  if (!brandId)
    return (
      <EmptyState
        description={translate('gate.description')}
        icon={Megaphone}
        surface="card"
        title={translate('gate.title')}
      />
    );
  return children;
}
