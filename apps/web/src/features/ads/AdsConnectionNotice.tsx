'use client';

import {
  Alert,
  AlertActions,
  AlertDescription,
  AlertTitle,
} from '@ui/primitives/alert';
import { useTranslations } from 'next-intl';
import AdsReconnectButton from '@/features/ads/AdsReconnectButton';
import type { AdsConnectionNoticeProps } from '@/features/ads/props/ads-manager.props';

/** A Facebook login that needs new permission, with the way to grant it. */
export default function AdsConnectionNotice({
  credential,
  kind,
}: AdsConnectionNoticeProps) {
  const translate = useTranslations('pages.adsManager');
  return (
    <Alert variant="warning">
      <AlertTitle>{translate(`${kind}.title`)}</AlertTitle>
      <AlertDescription>{translate(`${kind}.description`)}</AlertDescription>
      <AlertActions>
        <AdsReconnectButton
          credential={credential}
          label={translate('permission.action')}
        />
      </AlertActions>
    </Alert>
  );
}
