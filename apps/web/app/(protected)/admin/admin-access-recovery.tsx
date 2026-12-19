'use client';

import { useVisiblePolling } from '@hooks/ui/use-visible-polling/use-visible-polling';
import { ErrorFallback } from '@ui/error/ErrorFallback';
import Loading from '@ui/loading/default/Loading';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';

const MAX_AUTOMATIC_CHECKS = 3;
const CHECK_PAUSE_MS = 1_000;

/**
 * Shown while the server could not reach the token endpoint, so it does not
 * know whether the visitor is an admin. Asks the server to decide again, which
 * replaces this with the admin pages, a redirect or the allowlist notice. After
 * the last check it waits for the visitor instead of asking forever.
 */
export default function AdminAccessRecovery() {
  const t = useTranslations('pages.adminOverview.accessUnverified');
  const router = useRouter();
  const [checkCount, setCheckCount] = useState(0);
  const [isChecking, startChecking] = useTransition();
  const hasChecksLeft = checkCount < MAX_AUTOMATIC_CHECKS;

  const check = (nextCount: number) => {
    setCheckCount(nextCount);
    startChecking(() => router.refresh());
  };

  // Off while a check runs, so a slow answer never overlaps the next one.
  useVisiblePolling(() => check(checkCount + 1), {
    intervalMs: CHECK_PAUSE_MS,
    isEnabled: hasChecksLeft && !isChecking,
  });

  if (hasChecksLeft || isChecking) {
    return <Loading message={t('checking')} />;
  }

  return (
    <ErrorFallback
      title={t('title')}
      description={t('description')}
      resetErrorBoundary={() => check(1)}
      data-testid="admin-access-unverified"
    />
  );
}
