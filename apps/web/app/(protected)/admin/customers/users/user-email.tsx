'use client';

import { CopyButton } from '@ui/buttons/CopyButton';
import { SimpleTooltip } from '@ui/primitives/tooltip';
import { useTranslations } from 'next-intl';
import type { AdminUserEmailProps } from '@/features/admin/props/admin-user.props';
import { EMPTY_VALUE } from './user-display.helpers';

/**
 * The email opens the operator's mail client (mailto) and a copy button sits
 * beside it, so a user can be written to without retyping the address.
 */
export default function UserEmail({ email }: AdminUserEmailProps) {
  const translate = useTranslations('pages.adminUsers');

  if (!email) {
    return <span>{EMPTY_VALUE}</span>;
  }

  return (
    <span className="inline-flex min-w-0 items-center gap-1">
      <SimpleTooltip label={translate('sendEmail', { email })}>
        <a className="truncate hover:underline" href={`mailto:${email}`}>
          {email}
        </a>
      </SimpleTooltip>
      <CopyButton
        ariaLabel={translate('copyEmail', { email })}
        copiedLabel={translate('copyEmailTooltip')}
        label={translate('copyEmailTooltip')}
        value={email}
      />
    </span>
  );
}
