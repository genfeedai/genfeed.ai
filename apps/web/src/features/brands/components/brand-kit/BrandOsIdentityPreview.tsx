'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { useAuthIdentity } from '@hooks/auth/use-auth-identity/use-auth-identity';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import BrandIdentitySnapshotView from '@/components/generation-receipts/BrandIdentitySnapshotView';
import { useBrandIdentityPreview } from '@/features/brands/hooks/use-brand-identity-preview';
import type { BrandOsIdentityPreviewProps } from '@/features/brands/props/brand-os-settings.props';
import { useUserRole } from '@/hooks/auth/use-user-role/use-user-role';

export default function BrandOsIdentityPreview({
  organizationId,
  brandId,
  refreshKey,
  isDisabled,
}: BrandOsIdentityPreviewProps) {
  const t = useTranslations('pages.brandOsSettings.identityPreview');
  const role = useUserRole();
  const { userId, sessionId, orgId, isLoaded, isSignedIn, getToken } =
    useAuthIdentity();
  const context = useMemo(
    () => ({
      organizationId,
      brandId,
      refreshKey,
      isDisabled,
      role,
      userId,
      sessionId,
      orgId,
      isLoaded,
      isSignedIn,
      getToken,
    }),
    [
      organizationId,
      brandId,
      refreshKey,
      isDisabled,
      role,
      userId,
      sessionId,
      orgId,
      isLoaded,
      isSignedIn,
      getToken,
    ],
  );
  const [open, setOpen] = useState({ context, isOpen: false });
  const isOpen = open.context === context && open.isOpen && !isDisabled;
  const state = useBrandIdentityPreview({
    organizationId,
    brandId,
    refreshKey,
    isOpen,
  });
  const errors = {
    unavailable: 'unavailable',
    integrity_failed: 'integrityFailed',
    assets_unavailable: 'assetsUnavailable',
    load_failed: 'loadFailed',
  } as const;
  function close() {
    state.close();
    setOpen({ context, isOpen: false });
  }
  return (
    <section aria-label={t('title')} className="space-y-3">
      <h3 className="text-sm font-semibold">{t('title')}</h3>
      <Button
        size={ButtonSize.SM}
        variant={ButtonVariant.SECONDARY}
        disabled={isDisabled || isOpen || !organizationId || !brandId}
        onClick={() => setOpen({ context, isOpen: true })}
      >
        {t('open')}
      </Button>
      {isDisabled && (
        <p className="text-sm text-muted-foreground">{t('savedVersion')}</p>
      )}
      {isOpen && (
        <>
          <div className="flex gap-2">
            <Button
              size={ButtonSize.SM}
              variant={ButtonVariant.SECONDARY}
              disabled={state.isLoading}
              onClick={state.refresh}
            >
              {t('refresh')}
            </Button>
            <Button
              size={ButtonSize.SM}
              variant={ButtonVariant.SECONDARY}
              onClick={close}
            >
              {t('close')}
            </Button>
          </div>
          {state.isLoading && (
            <InlineMessage tone="muted">{t('loading')}</InlineMessage>
          )}
          {state.error && (
            <InlineMessage tone="error">{t(errors[state.error])}</InlineMessage>
          )}
          {state.result && (
            <BrandIdentitySnapshotView
              snapshot={state.result.snapshot}
              source={state.result.source}
              organizationId={organizationId}
              brandId={brandId}
            />
          )}
        </>
      )}
    </section>
  );
}
