'use client';

import { CardEmptySize } from '@genfeedai/contracts';
import { EmptyState } from '@ui/primitives/empty-state';
import { Layers } from 'lucide-react';
import { useTranslations } from 'next-intl';

/**
 * What a member without a brand sees in place of a brand's content, in every
 * app and on the agent's start screen (`useHasNoAssignedBrand`).
 */
export default function NoAssignedBrandState() {
  const translate = useTranslations('common.noAssignedBrand');

  return (
    <EmptyState
      className="mx-auto max-w-2xl"
      description={translate('description')}
      icon={Layers}
      size={CardEmptySize.LG}
      title={translate('title')}
    />
  );
}
