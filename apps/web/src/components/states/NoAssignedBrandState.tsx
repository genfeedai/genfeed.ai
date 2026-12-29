'use client';

import { CardEmptySize } from '@genfeedai/contracts';
import { EmptyState } from '@ui/primitives/empty-state';
import { Layers } from 'lucide-react';
import { useTranslations } from 'next-intl';

/**
 * What a member without a brand sees in place of a brand's content, in every
 * app, on the agent's start screen and in a settings card about brand assets
 * (`useHasNoAssignedBrand`).
 */
export default function NoAssignedBrandState({
  size = CardEmptySize.LG,
}: {
  size?: CardEmptySize;
}) {
  const translate = useTranslations('common.noAssignedBrand');

  return (
    <EmptyState
      className="mx-auto max-w-2xl"
      description={translate('description')}
      icon={Layers}
      size={size}
      title={translate('title')}
    />
  );
}
