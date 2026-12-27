'use client';

import { ButtonSize, ButtonVariant, Platform } from '@genfeedai/contracts';
import { AdsPlatform } from '@genfeedai/contracts/interfaces';
import { Button } from '@ui/primitives/button';
import { RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { getCredentialAdsPlatform } from '@/features/ads/ads-manager.helpers';
import type { AdsReconnectButtonProps } from '@/features/ads/props/ads-manager.props';
import { usePlatformOAuthConnect } from '@/hooks/auth/use-platform-oauth-connect/use-platform-oauth-connect';

/** Sends the person to the platform to sign in again, on the same connection. */
export default function AdsReconnectButton({
  credential,
  label,
}: AdsReconnectButtonProps) {
  const connect = usePlatformOAuthConnect();
  const [isReconnecting, setIsReconnecting] = useState(false);
  // Meta ads run on the brand's Facebook login.
  const platform =
    getCredentialAdsPlatform(credential) === AdsPlatform.META
      ? Platform.FACEBOOK
      : credential.platform;

  function reconnect(): void {
    setIsReconnecting(true);
    // The connect hook reports the failure; this only frees the button.
    connect(platform, { credentialId: credential.id }).catch(() =>
      setIsReconnecting(false),
    );
  }

  return (
    <Button
      icon={<RefreshCw aria-hidden="true" className="size-3.5" />}
      isDisabled={isReconnecting}
      isLoading={isReconnecting}
      label={label}
      onClick={reconnect}
      size={ButtonSize.SM}
      variant={ButtonVariant.SECONDARY}
    />
  );
}
