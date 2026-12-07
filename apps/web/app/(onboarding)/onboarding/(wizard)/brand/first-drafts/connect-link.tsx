'use client';
import {
  ButtonSize,
  ButtonVariant,
  type CredentialPlatform,
} from '@genfeedai/contracts';
import { groupOAuthConnectPlatforms } from '@genfeedai/helpers/oauth/oauth-connect-platforms';
import { resolveAuthToken } from '@helpers/auth/auth.helper';
import { useAuthIdentity } from '@hooks/auth/use-auth-identity/use-auth-identity';
import { useOAuthConnectPlatforms } from '@hooks/auth/use-oauth-connect-platforms/use-oauth-connect-platforms';
import type { BrandDetailSocialConnection } from '@props/pages/brand-detail.props';
import { CredentialsService } from '@services/organization/credentials.service';
import { Button } from '@ui/primitives/button';
import { Link2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useRef, useState } from 'react';
import ConnectAccountModal from '@/features/brands/components/integrations/ConnectAccountModal';
import type { ConnectPlatformsProps } from '@/features/onboarding/props/first-drafts.props';
import { usePlatformOAuthConnect } from '@/hooks/auth/use-platform-oauth-connect/use-platform-oauth-connect';

/**
 * The link under the website field: it opens the app's Connect account dialog,
 * so a member with no website can connect a profile and let Genfeed learn the
 * brand from its recent posts. Only sign-in providers are offered here; key
 * forms and bot links stay in Connectors.
 */
export default function ConnectLink({
  brandId,
  returnTo,
}: ConnectPlatformsProps) {
  const t = useTranslations('pages.onboarding.firstDrafts');
  const { getToken } = useAuthIdentity();
  const tokenRef = useRef(getToken);
  tokenRef.current = getToken;
  const platforms = useOAuthConnectPlatforms();
  const connect = usePlatformOAuthConnect({ brandId, returnTo });
  const [isOpen, setIsOpen] = useState(false);
  const [connecting, setConnecting] = useState<string | null>(null);
  const [hasError, setHasError] = useState(false);
  const [connections, setConnections] = useState<BrandDetailSocialConnection[]>(
    [],
  );
  const groups = useMemo(
    () =>
      groupOAuthConnectPlatforms(
        platforms.filter((item) => (item.connectMethod ?? 'oauth') === 'oauth'),
      ),
    [platforms],
  );
  const platformConnections = useMemo(() => {
    const byPlatform: Partial<
      Record<CredentialPlatform, BrandDetailSocialConnection[]>
    > = {};
    for (const connection of connections)
      byPlatform[connection.platform] = [
        ...(byPlatform[connection.platform] ?? []),
        connection,
      ];
    return byPlatform;
  }, [connections]);

  // use-effect-audit: ignore abortable request
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const token = await resolveAuthToken(tokenRef.current);
        if (!token) return;
        const rows = await CredentialsService.getInstance(
          token,
        ).listBrandPublishingReadiness(brandId, controller.signal);
        if (controller.signal.aborted) return;
        setConnections(
          rows.flatMap((row) =>
            row.credentialId
              ? [
                  {
                    credentialId: row.credentialId,
                    isConnected: true,
                    platform: String(
                      row.providerKey,
                    ).toLowerCase() as CredentialPlatform,
                  },
                ]
              : [],
          ),
        );
      } catch {
        // The count is a hint; the dialog still connects without it.
      }
    })();
    return () => controller.abort();
  }, [brandId]);

  const count = connections.length;
  return (
    <>
      <div className="flex flex-col items-start gap-2">
        <Button
          icon={<Link2 className="size-4" />}
          label={t(count > 0 ? 'url.connect.another' : 'url.connect.open')}
          onClick={() => setIsOpen(true)}
          size={ButtonSize.SM}
          variant={ButtonVariant.LINK}
          withWrapper={false}
        />
        {count > 0 && (
          <p role="status" className="text-sm text-muted-foreground">
            {t('url.connect.connected', { count })}
          </p>
        )}
        {hasError && (
          <p role="alert" className="text-sm text-destructive">
            {t('errors.connect')}
          </p>
        )}
      </div>
      <ConnectAccountModal
        connectingPlatform={connecting}
        onConnect={(item) => {
          setConnecting(item.platform);
          setHasError(false);
          void connect(item.servicePath ?? item.platform)
            .catch(() => {
              setHasError(true);
              setIsOpen(false);
            })
            .finally(() => setConnecting(null));
        }}
        onOpenChange={setIsOpen}
        open={isOpen}
        platformConnections={platformConnections}
        platformGroups={groups}
      />
    </>
  );
}
