'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import { SkeletonCard } from '@ui/display/skeleton/skeleton';
import Container from '@ui/layout/container/Container';
import SubbarControls from '@ui/layout/subbar-controls/SubbarControls';
import { Alert } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { Plus, Share2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import BrandDetailSocialMediaCard from '@/features/brands/components/sidebar/BrandDetailSocialMediaCard';
import { useBrandDetail } from '@/hooks/pages/use-brand-detail/use-brand-detail';

/**
 * A brand's connected accounts as a table. Connect account is the page's main
 * button. Connect account and an account's settings open as pages in place
 * of the table, so the modal never stacks a dialog on itself; the modal hides
 * the button while one of them is open.
 */
export default function BrandAccounts() {
  const t = useTranslations('pages.brandSocialMedia');
  const [isConnectOpen, setIsConnectOpen] = useState(false);
  const {
    brandId,
    brand,
    hasBrandId,
    isLoading,
    socialConnections,
    connectedPlatformsCount,
    handleRefreshBrand,
  } = useBrandDetail();

  if (!hasBrandId) {
    return (
      <Container icon={Share2} label={t('accountsTitle')}>
        <Alert variant="destructive">{t('invalidBrandId')}</Alert>
      </Container>
    );
  }

  return (
    <Container
      icon={Share2}
      label={t('accountsTitle')}
      right={
        <SubbarControls
          primaryAction={
            brand ? (
              <Button
                icon={<Plus className="size-3.5" />}
                label={t('connectAccount')}
                onClick={() => setIsConnectOpen(true)}
                variant={ButtonVariant.DEFAULT}
              />
            ) : undefined
          }
        />
      }
    >
      {isLoading ? (
        <SkeletonCard showImage={false} />
      ) : !brand ? (
        <Alert variant="destructive">{t('brandNotFound')}</Alert>
      ) : (
        <BrandDetailSocialMediaCard
          brandId={brandId}
          connectedPlatformsCount={connectedPlatformsCount}
          connections={socialConnections}
          isConnectAccountModalOpen={isConnectOpen}
          onConnectAccountModalOpenChange={setIsConnectOpen}
          onRefresh={() => handleRefreshBrand()}
          variant="page"
        />
      )}
    </Container>
  );
}
