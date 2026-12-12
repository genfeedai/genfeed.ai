'use client';

import { isBetterAuthEnabled } from '@genfeedai/auth-client';
import { isSelfHostedDeployment } from '@genfeedai/config/deployment';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { Button } from '@ui/primitives/button';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@ui/primitives/popover';
import { TOPBAR_ICON_BUTTON_CLASS } from '@ui-constants/shell-chrome.constant';
import { CloudOff, CloudSync } from 'lucide-react';
import { useState } from 'react';
import { useIsDesktopClient } from '@/hooks/ui/use-is-desktop-client/use-is-desktop-client';
import { useCloudSession } from '@/hooks/useCloudSession';
import { getDesktopBridge } from '@/lib/desktop/runtime';

export default function CloudSyncIndicator() {
  const { isConnected } = useCloudSession();
  const [isLaunching, setIsLaunching] = useState(false);
  const selfHosted = isSelfHostedDeployment();
  const hybrid = selfHosted && isBetterAuthEnabled();
  const local = selfHosted && !isBetterAuthEnabled();
  const desktop = useIsDesktopClient();

  if (!selfHosted) {
    return null;
  }

  const handleConnect = async () => {
    if (!desktop) {
      window.location.assign(`${APP_ROUTES.LOGIN}?callbackUrl=/`);
      return;
    }

    const bridge = getDesktopBridge();
    if (!bridge) {
      return;
    }

    setIsLaunching(true);
    try {
      await bridge.auth.login();
    } finally {
      setIsLaunching(false);
    }
  };

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant={ButtonVariant.GHOST}
          size={ButtonSize.ICON}
          className={cn(
            'relative hidden sm:inline-flex',
            TOPBAR_ICON_BUTTON_CLASS,
          )}
          withWrapper={false}
          ariaLabel={isConnected ? 'Cloud connected' : 'Cloud disconnected'}
          icon={
            isConnected ? (
              <CloudSync className="size-4 text-foreground/60" />
            ) : (
              <CloudOff className="size-4 text-foreground/60" />
            )
          }
        >
          <span
            className={cn(
              'absolute top-1 right-1 size-2 rounded-full border border-background',
              isConnected ? 'bg-success' : 'bg-warning',
            )}
          />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-56 p-0">
        <div className="p-3">
          <div className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className={cn(
                'h-2 w-2 rounded-full',
                isConnected ? 'bg-success' : 'bg-warning',
              )}
            />
            <span className="text-xs font-medium text-foreground/90">
              {isConnected
                ? 'Connected to Cloud'
                : local
                  ? 'Local Mode'
                  : 'Offline'}
            </span>
          </div>
          <p className="mt-1.5 text-2xs text-muted-foreground">
            {isConnected
              ? 'Data syncs automatically with your cloud workspace.'
              : local
                ? 'Running locally. No cloud sync.'
                : 'Sign in to sync with your cloud workspace.'}
          </p>
        </div>
        {hybrid && !isConnected && (
          <div className="border-t border-border px-3 py-2">
            <Button
              variant={ButtonVariant.GHOST}
              size={ButtonSize.XS}
              withWrapper={false}
              disabled={desktop && isLaunching}
              onClick={() => void handleConnect()}
              className="w-full"
            >
              {desktop && isLaunching
                ? 'Opening Browser...'
                : 'Connect to Cloud'}
            </Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
