'use client';

import { ButtonSize, ButtonVariant, Platform } from '@genfeedai/contracts';
import {
  Alert,
  AlertActions,
  AlertDescription,
  AlertTitle,
} from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { RefreshCw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { AdsConnectionNoticeProps } from '@/features/ads/props/ads-manager.props';
import { usePlatformOAuthConnect } from '@/hooks/auth/use-platform-oauth-connect/use-platform-oauth-connect';

/** A Facebook login that needs new permission, with the way to grant it. */
export default function AdsConnectionNotice({
  credential,
  kind,
}: AdsConnectionNoticeProps) {
  const translate = useTranslations('pages.adsManager');
  const connect = usePlatformOAuthConnect();
  const [isReconnecting, setIsReconnecting] = useState(false);

  function reconnect(): void {
    setIsReconnecting(true);
    // The connect hook reports the failure; this only frees the button.
    connect(Platform.FACEBOOK, { credentialId: credential.id }).catch(() =>
      setIsReconnecting(false),
    );
  }

  return (
    <Alert variant="warning">
      <AlertTitle>{translate(`${kind}.title`)}</AlertTitle>
      <AlertDescription>{translate(`${kind}.description`)}</AlertDescription>
      <AlertActions>
        <Button
          icon={<RefreshCw aria-hidden="true" className="size-3.5" />}
          isDisabled={isReconnecting}
          isLoading={isReconnecting}
          label={translate('permission.action')}
          onClick={reconnect}
          size={ButtonSize.SM}
          variant={ButtonVariant.SECONDARY}
        />
      </AlertActions>
    </Alert>
  );
}
