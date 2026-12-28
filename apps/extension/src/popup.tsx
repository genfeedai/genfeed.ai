import { useAuth } from '@genfeedai/auth-client/react';
import { ButtonVariant, ComponentSize } from '@genfeedai/contracts';
import { Alert, AlertDescription } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import Spinner from '@ui/primitives/spinner';
import { MetaLine } from '@ui/typography/meta-line';
import { Text } from '@ui/typography/text';
import Image from 'next/image';
import { useCallback, useState } from 'react';
import LoginPage from '~components/pages/LoginPage';
import { SurfaceErrorBoundary } from '~components/SurfaceErrorBoundary';
import { BrandSelector } from '~components/settings/BrandSelector';
import { OutlierScoreSettings } from '~components/settings/OutlierScoreSettings';
import { useAccountThemeSync } from '~hooks/use-account-theme-sync';
import { useExtensionTheme } from '~hooks/use-extension-theme';
import { useWorkspace } from '~hooks/use-workspace';
import { authService } from '~services/auth.service';
import { appDomain, logoURL } from '~services/environment.service';
import { initializeErrorTracking } from '~services/error-tracking.service';
import { loadWorkspace } from '~services/workspace.service';
import { logger } from '~utils/logger.util';
import '~style.css';
import { InlineMessage } from '@ui/primitives/inline-message';

initializeErrorTracking('popup');

function PopupContent() {
  const [windowId, setWindowId] = useState<number>();
  const [panelError, setPanelError] = useState(false);
  // Resolve the host window when the popup mounts so open() runs in the click gesture.
  const bindPopupWindow = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    let mounted = true;
    void chrome.windows.getCurrent().then(
      (current) => {
        if (!mounted) return;
        if (current.id === undefined) setPanelError(true);
        else setWindowId(current.id);
      },
      () => {
        if (mounted) setPanelError(true);
      },
    );
    return () => {
      mounted = false;
    };
  }, []);

  function handleOpenSidePanel() {
    if (windowId === undefined) return;
    chrome.sidePanel
      .open({ windowId })
      .then(() => window.close())
      .catch((error) => {
        logger.error('Failed to open side panel', error);
        setPanelError(true);
      });
  }

  const { isLoaded, signOut } = useAuth();
  const workspace = useWorkspace();
  const authState =
    workspace.status === 'ready' || workspace.status === 'refreshing'
      ? 'authenticated'
      : workspace.status === 'loading'
        ? 'syncing'
        : 'unauthenticated';
  useAccountThemeSync(workspace.status === 'ready');

  const handleLogout = async () => {
    await signOut({});
    await authService.clearToken();
    void loadWorkspace({ forceRefresh: true }).catch(() => undefined);
  };

  if (!isLoaded || authState === 'syncing') {
    return (
      <div className="flex h-64 w-80 items-center justify-center">
        <Spinner size={ComponentSize.XL} tone="primary" />
      </div>
    );
  }

  if (authState !== 'authenticated') {
    return (
      <div className="w-80 min-h-[300px] bg-muted text-foreground gf-app">
        <div className="p-4">
          <div className="flex items-center gap-2 mb-4">
            <Image
              src={logoURL}
              width={30}
              height={30}
              alt="Genfeed"
              className="dark:invert"
            />
            <h1 className="text-xl font-semibold text-foreground">Genfeed</h1>
          </div>
          {workspace.status === 'blocked' ? (
            <Alert size="sm" variant="destructive">
              <AlertDescription>{workspace.error}</AlertDescription>
            </Alert>
          ) : (
            <InlineMessage tone="muted">Sign in to Genfeed.</InlineMessage>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              onClick={() => {
                void loadWorkspace({ forceRefresh: true }).catch(
                  () => undefined,
                );
              }}
            >
              Retry
            </Button>
            <Button
              onClick={() => {
                void chrome.tabs.create({ url: appDomain });
              }}
            >
              Open Genfeed
            </Button>
          </div>
          <LoginPage />
        </div>
      </div>
    );
  }

  return (
    <div ref={bindPopupWindow} className="w-80 bg-muted text-foreground gf-app">
      <div className="p-4">
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-2">
            <Image
              src={logoURL}
              width={30}
              height={30}
              alt="Genfeed"
              className="dark:invert"
            />
            <h1 className="text-xl font-semibold text-foreground">Genfeed</h1>
          </div>
          <Button
            type="button"
            variant={ButtonVariant.GHOST}
            onClick={handleLogout}
          >
            Logout
          </Button>
        </div>

        <div className="flex flex-col gap-3">
          <p className="truncate text-xs text-muted-foreground">
            {workspace.status === 'ready' ? (
              <MetaLine
                isInline
                items={[
                  workspace.snapshot.organizationLabel,
                  workspace.snapshot.brands.find(
                    (brand) => brand.id === workspace.snapshot.brandId,
                  )?.label ?? 'Select a brand',
                  workspace.snapshot.userId,
                ]}
              />
            ) : null}
          </p>
          <section className="space-y-1">
            <Text as="h2" variant="eyebrow" size="xs">
              Active Brand
            </Text>
            <BrandSelector />
          </section>
          <section className="space-y-2 border-t border-border pt-3">
            <Text as="h2" variant="eyebrow" size="xs">
              Outlier scores
            </Text>
            <OutlierScoreSettings isCompact />
          </section>
          <Button
            type="button"
            variant={ButtonVariant.DEFAULT}
            disabled={windowId === undefined}
            onClick={handleOpenSidePanel}
          >
            <svg
              aria-hidden="true"
              focusable="false"
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
            </svg>
            Open Side Panel
          </Button>
          {panelError ? (
            <InlineMessage tone="muted">
              Could not open the side panel. Reopen Genfeed and try again.
            </InlineMessage>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function ThemedPopup() {
  const isThemeReady = useExtensionTheme();

  return isThemeReady ? <PopupContent /> : null;
}

export default function IndexPopup() {
  return (
    <SurfaceErrorBoundary surface="popup">
      <ThemedPopup />
    </SurfaceErrorBoundary>
  );
}
