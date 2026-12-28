'use client';

import { CardEmptySize } from '@genfeedai/contracts';
import { EmptyState } from '@ui/primitives/empty-state';
import { Lock } from 'lucide-react';
import { useTranslations } from 'next-intl';

/** What a direct link shows on a page `useSettingsPageAccess` refuses. */
export default function SettingsPageRefusedState({
  isManager,
}: {
  /** An owner or admin is only ever missing from the billing account. */
  isManager: boolean;
}) {
  const translate = useTranslations('common.settingsPageRefused');

  return (
    <EmptyState
      className="mx-auto max-w-2xl"
      description={
        isManager
          ? translate('billingDescription')
          : translate('managersDescription')
      }
      icon={Lock}
      size={CardEmptySize.LG}
      title={isManager ? translate('billingTitle') : translate('managersTitle')}
    />
  );
}
