'use client';

import { useSettingsModalHref } from '@genfeedai/hooks/navigation/use-settings-href';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { AdMultiplierConnectNoticeProps } from '@/features/ad-multiplier/props/ad-multiplier.props';

/**
 * Says which account is missing, with the way to connect it. It opens in a new
 * tab, so the picks in this window stay.
 */
export default function AdMultiplierConnectNotice({
  children,
}: AdMultiplierConnectNoticeProps) {
  const translate = useTranslations('pages.adMultiplier');
  const settingsModalHref = useSettingsModalHref();
  return (
    <p className="text-xs text-muted-foreground">
      {children}{' '}
      <Link
        className="font-medium text-foreground underline underline-offset-2"
        href={settingsModalHref('organization/integrations')}
        rel="noopener"
        target="_blank"
      >
        {translate('connectAccount')}
      </Link>
    </p>
  );
}
