'use client';

import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { Alert, AlertDescription, AlertTitle } from '@ui/primitives/alert';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { AdminAccessRestrictedProps } from '@/props/pages/admin-access-restricted.props';

/**
 * Shown to a signed-in super admin whose network is not on
 * `ADMIN_ALLOWED_IPS`. A silent redirect looked like a missing role; naming
 * the address says which entry the operator has to add.
 */
export default function AdminAccessRestricted({
  clientIp,
}: AdminAccessRestrictedProps) {
  const t = useTranslations('pages.adminOverview.accessRestricted');

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4 p-6">
      <Alert variant="warning">
        <AlertTitle>{t('title')}</AlertTitle>
        <AlertDescription>
          <p>{t('description')}</p>
          <p className="mt-2 font-mono">
            {clientIp
              ? t('yourAddress', { ip: clientIp })
              : t('unknownAddress')}
          </p>
        </AlertDescription>
      </Alert>
      <Link className="text-sm underline" href={APP_ROUTES.ROOT}>
        {t('backToWorkspace')}
      </Link>
    </div>
  );
}
