'use client';

import AppPageIntlProvider from '@app-i18n/AppPageIntlProvider';
import messages from '@app-i18n/page-scopes/connect';
import { useBrand } from '@genfeedai/contexts/user/brand-context/brand-context';
import { BrandsService } from '@genfeedai/services/social/brands.service';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import {
  buildSocialConnections,
  getAccountConnectionStatus,
} from '@ui/modals/brands/brand/ModalBrand.types';
import { type ReactElement, useMemo } from 'react';
import BrandDetailSocialMediaCard from '@/features/brands/components/sidebar/BrandDetailSocialMediaCard';
import { useConnectAccountDialog } from './use-connect-account-dialog';

/**
 * The Connect account dialog on its own, for a chat card that asks to connect
 * an account: the selected brand's platforms and nothing around them. Renders
 * nothing until `?connect-account=` is in the URL.
 */
export default function ConnectAccountDialogHost(): ReactElement | null {
  const { close, isOpen } = useConnectAccountDialog();
  const { refreshBrands, selectedBrand } = useBrand();
  const brandSlug = selectedBrand?.slug ?? '';

  const brandQuery = useAuthedQuery({
    enabled: isOpen && brandSlug !== '',
    queryFn: (service: BrandsService) => service.findOneBySlug(brandSlug),
    queryKey: ['connect-account-brand', brandSlug],
    service: (token: string) => BrandsService.getInstance(token),
  });
  const brand = brandQuery.data ?? null;
  const connections = useMemo(() => buildSocialConnections(brand), [brand]);
  const connectedPlatformsCount = useMemo(
    () =>
      connections.filter(
        (connection) => getAccountConnectionStatus(connection) === 'connected',
      ).length,
    [connections],
  );

  if (!isOpen || !brand) {
    return null;
  }

  return (
    <AppPageIntlProvider pages={messages}>
      <BrandDetailSocialMediaCard
        brandId={brand.id}
        connectedPlatformsCount={connectedPlatformsCount}
        connections={connections}
        isConnectAccountModalOpen
        onConnectAccountModalOpenChange={(isDialogOpen) => {
          if (!isDialogOpen) {
            close();
          }
        }}
        onRefresh={async () => {
          await Promise.all([brandQuery.refetch(), refreshBrands()]);
        }}
        variant="dialog"
      />
    </AppPageIntlProvider>
  );
}
