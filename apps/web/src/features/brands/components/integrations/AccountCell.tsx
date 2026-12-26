'use client';

import type { AccountCellProps } from '@props/pages/brand-integrations.props';
import ConnectedAccount from '@ui/display/connected-account/ConnectedAccount';
import { useTranslations } from 'next-intl';
import {
  getAccountConnectionStatus,
  toConnectionAccount,
} from './account-connection-status.util';

/**
 * Account column content: the shared connected-account display, with the
 * avatar and platform badge, the name, and `@handle`. A login that only reads
 * ads says so next to its platform, so it never passes for a channel.
 */
export default function AccountCell({ connection }: AccountCellProps) {
  const translate = useTranslations('pages.brandSocialMedia');

  return (
    <ConnectedAccount
      account={toConnectionAccount(connection)}
      layout="stacked"
      meta={
        getAccountConnectionStatus(connection) === 'adsOnly'
          ? translate('adsOnly')
          : undefined
      }
      size="md"
    />
  );
}
