'use client';

import { CardEmptySize } from '@genfeedai/contracts';
import { EmptyState } from '@ui/primitives/empty-state';
import { ShieldAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { AdminAccessStateProps } from '@/props/states/admin-access-state.props';

/**
 * What a platform admin sees when the server refuses `/admin` because their
 * network address is not on `ADMIN_ALLOWED_IPS`. Without it the refusal was a
 * silent redirect to the workspace, which looked like a missing role. It names
 * the address so the operator knows what to add.
 */
export default function AdminAccessState({ clientIp }: AdminAccessStateProps) {
  const translate = useTranslations('pages.adminAccess.ipNotAllowed');

  return (
    <EmptyState
      className="mx-auto max-w-2xl"
      description={
        clientIp
          ? translate('description', { ip: clientIp })
          : translate('descriptionUnknownIp')
      }
      icon={ShieldAlert}
      size={CardEmptySize.LG}
      title={translate('title')}
    />
  );
}
