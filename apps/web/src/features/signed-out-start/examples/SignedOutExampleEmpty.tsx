'use client';

import { EmptyState } from '@ui/primitives/empty-state';
import { useTranslations } from 'next-intl';

/** Said plainly when the public posts are missing or cannot be read. */
export default function SignedOutExampleEmpty() {
  const t = useTranslations('common.signedOutStart.examples');

  return (
    <EmptyState
      description={t('emptyDescription')}
      surface="card"
      title={t('emptyTitle')}
    />
  );
}
