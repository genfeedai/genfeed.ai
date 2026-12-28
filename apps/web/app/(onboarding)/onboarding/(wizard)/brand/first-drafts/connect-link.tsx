'use client';
import {
  ButtonSize,
  ButtonVariant,
  CredentialPlatform,
} from '@genfeedai/contracts';
import { groupOAuthConnectPlatforms } from '@genfeedai/helpers/oauth/oauth-connect-platforms';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useOAuthConnectPlatforms } from '@hooks/auth/use-oauth-connect-platforms/use-oauth-connect-platforms';
import type { BrandDetailSocialConnection } from '@props/pages/brand-detail.props';
import { CredentialsService } from '@services/organization/credentials.service';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Link2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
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
  const platforms = useOAuthConnectPlatforms();
  const connect = usePlatformOAuthConnect({ brandId, returnTo });
  const [isOpen, setIsOpen] = useState(false);
  const [connecting, setConnecting] = useState<string | null>(null);
  const [hasError, setHasError] = useState(false);
  // The count is a hint; the dialog still connects without it.
  const readinessQuery = useAuthedQuery({
    queryFn: (service, signal) =>
      service.listBrandPublishingReadiness(brandId, signal),
    queryKey: ['onboarding-connected-accounts', brandId],
    retry: false,
    service: (token: string) => CredentialsService.getInstance(token),
  });
  // The built-in Genfeed profile channel comes with every brand; the member
  // never connected it.
  const connections = useMemo<BrandDetailSocialConnection[]>(
    () =>
      (readinessQuery.data ?? []).flatMap((row) => {
        const platform = String(
          row.providerKey,
        ).toLowerCase() as CredentialPlatform;
        return row.credentialId && platform !== CredentialPlatform.GENFEED
          ? [{ credentialId: row.credentialId, isConnected: true, platform }]
          : [];
      }),
    [readinessQuery.data],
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
          <InlineMessage tone="muted">
            {t('url.connect.connected', { count })}
          </InlineMessage>
        )}
        {hasError && (
          <InlineMessage tone="error">{t('errors.connect')}</InlineMessage>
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
