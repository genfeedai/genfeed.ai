'use client';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { getPlatformBrand } from '@genfeedai/helpers/ui/platform-icon/platform-icon.helper';
import { resolveAuthToken } from '@helpers/auth/auth.helper';
import { useAuthIdentity } from '@hooks/auth/use-auth-identity/use-auth-identity';
import { CredentialsService } from '@services/organization/credentials.service';
import { ListRow } from '@ui/lists/list-row/ListRow';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import Spinner from '@ui/primitives/spinner';
import { Check } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import type { ConnectPlatformsProps } from '@/features/onboarding/props/first-drafts.props';
import { usePlatformOAuthConnect } from '@/hooks/auth/use-platform-oauth-connect/use-platform-oauth-connect';

const PLATFORMS = ['instagram', 'tiktok', 'twitter', 'linkedin'] as const;

export default function ConnectPlatforms({
  brandId,
  onConnectedChange,
  returnTo,
}: ConnectPlatformsProps) {
  const t = useTranslations('pages.onboarding.firstDrafts');
  const { getToken } = useAuthIdentity();
  const tokenRef = useRef(getToken);
  tokenRef.current = getToken;
  const onConnectedChangeRef = useRef(onConnectedChange);
  onConnectedChangeRef.current = onConnectedChange;
  const connect = usePlatformOAuthConnect({
    brandId,
    returnTo,
  });
  const [connected, setConnected] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [connecting, setConnecting] = useState<string | null>(null);
  const [hasError, setHasError] = useState(false);
  // use-effect-audit: ignore abortable request
  useEffect(() => {
    const controller = new AbortController();
    setIsLoading(true);
    setConnected([]);
    setHasError(false);
    void (async () => {
      try {
        const token = await resolveAuthToken(tokenRef.current);
        if (!token) throw new Error('Not authenticated');
        const rows = await CredentialsService.getInstance(
          token,
        ).listBrandPublishingReadiness(brandId, controller.signal);
        if (controller.signal.aborted) return;
        const providers = rows
          .filter((row) => row.credentialId)
          .map((row) => String(row.providerKey).toLowerCase());
        setConnected(providers);
        onConnectedChangeRef.current?.(
          PLATFORMS.filter((id) => providers.includes(id)).length,
        );
      } catch {
        if (!controller.signal.aborted) setHasError(true);
      } finally {
        if (!controller.signal.aborted) setIsLoading(false);
      }
    })();
    return () => controller.abort();
  }, [brandId]);
  if (isLoading) return <Spinner ariaLabel={t('loading')} />;
  return (
    <div className="w-full">
      <div className="overflow-hidden rounded-lg border border-border">
        {PLATFORMS.map((id) => {
          const label = t(`platforms.${id}`);
          const brand = getPlatformBrand(id);
          const isConnected = connected.includes(id);
          return (
            <ListRow
              key={id}
              data-testid={`connect-row-${id}`}
              leading={
                brand ? (
                  <brand.icon
                    className={`size-5 shrink-0 ${brand.iconColor}`}
                    aria-hidden="true"
                  />
                ) : undefined
              }
              title={label}
              trailing={
                <Button
                  size={ButtonSize.SM}
                  variant={ButtonVariant.SECONDARY}
                  isDisabled={isConnected || connecting !== null}
                  isLoading={connecting === id}
                  ariaLabel={t(
                    isConnected
                      ? 'connections.connectedLabel'
                      : 'connections.connectPlatform',
                    { platform: label },
                  )}
                  onClick={() => {
                    setConnecting(id);
                    setHasError(false);
                    void connect(id)
                      .catch(() => setHasError(true))
                      .finally(() => setConnecting(null));
                  }}
                >
                  {isConnected && <Check className="size-3.5" />}
                  {t(
                    isConnected
                      ? 'connections.connected'
                      : 'connections.connect',
                  )}
                </Button>
              }
            />
          );
        })}
      </div>
      {hasError && (
        <InlineMessage className="mt-4" tone="error">
          {t('errors.connect')}
        </InlineMessage>
      )}
    </div>
  );
}
