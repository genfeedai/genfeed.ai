'use client';

import { AssetCategory, ButtonVariant, MemberRole } from '@genfeedai/contracts';
import {
  APP_ROUTES,
  BRAND_KIT_LOGO_SLOTS,
} from '@genfeedai/contracts/constants';
import type { IBrandKitDraft } from '@genfeedai/contracts/interfaces';
import { useSettingsHref } from '@genfeedai/hooks/navigation/use-settings-href';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { BrandsService } from '@services/social/brands.service';
import BrandCompletenessCard from '@ui/card/brand-completeness-card/BrandCompletenessCard';
import Container from '@ui/layout/container/Container';
import Loading from '@ui/loading/default/Loading';
import { Button } from '@ui/primitives/button';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@ui/primitives/collapsible';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogHeaderClose,
  DialogTitle,
} from '@ui/primitives/dialog';
import { EmptyState } from '@ui/primitives/empty-state';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import BrandFontsCard from '@/features/brands/components/brand-kit/BrandFontsCard';
import BrandGuidelinesEditor from '@/features/brands/components/brand-kit/BrandGuidelinesEditor';
import {
  BrandKitReviewActionsProvider,
  BrandKitReviewApplyBar,
} from '@/features/brands/components/brand-kit/BrandKitReviewApplyBar';
import BrandKitReviewCard from '@/features/brands/components/brand-kit/BrandKitReviewCard';
import BrandKitSlotsCard from '@/features/brands/components/brand-kit/BrandKitSlotsCard';
import BrandKitTransferCard from '@/features/brands/components/brand-kit/BrandKitTransferCard';
import BrandKitWorkspace from '@/features/brands/components/brand-kit/BrandKitWorkspace';
import BrandOsSettingsCard from '@/features/brands/components/brand-kit/BrandOsSettingsCard';
import { finishingFromBrand } from '@/features/brands/components/brand-kit/brand-video-kit.helpers';
import BrandWritingVoiceEditor from '@/features/brands/components/brand-kit/writing-voice/BrandWritingVoiceEditor';
import BrandDetailManualKitCard from '@/features/brands/components/sidebar/BrandDetailManualKitCard';
import BrandDetailReferencesCard from '@/features/brands/components/sidebar/BrandDetailReferencesCard';
import { useUserRole } from '@/hooks/auth/use-user-role/use-user-role';
import { useBrandDetail } from '@/hooks/pages/use-brand-detail/use-brand-detail';
import { captureBrandOsFunnelStage } from '@/lib/analytics';

export default function BrandKitPage() {
  const t = useTranslations('pages.brandKitSettings');
  const role = useUserRole();
  const canManage = role === MemberRole.OWNER || role === MemberRole.ADMIN;
  const [refreshKey, setRefreshKey] = useState(0);
  const [workflow, setWorkflow] = useState<'scan' | 'manual' | null>(null);
  const href = useSettingsHref();
  const getBrandsService = useAuthedService((token: string) =>
    BrandsService.getInstance(token),
  );
  const {
    brand,
    brandId,
    hasBrandId,
    isLoading,
    deletingRefId,
    handleOpenUploadModal,
    handleRequestDeleteReference,
    handleRefreshBrand,
  } = useBrandDetail();

  async function persistRevision(draft: IBrandKitDraft) {
    const service = await getBrandsService();
    await service.createBrandOsRevision(brandId, draft);
    setRefreshKey((value) => value + 1);
  }

  if (!hasBrandId || isLoading) return <Loading isFullSize={false} />;
  if (!brand)
    return (
      <Container label={t('settingsAriaLabel')}>
        <EmptyState surface="card" title={t('brandMissing')} />
      </Container>
    );

  const scan = (
    <BrandKitReviewCard
      brand={brand}
      brandId={brandId}
      loadClaimedBrandOsDraft
      onDraftCreated={canManage ? persistRevision : undefined}
      onBrandOsDraftAccepted={() => captureBrandOsFunnelStage('draft_accepted')}
      onBrandOsDraftLoaded={() => captureBrandOsFunnelStage('draft_saved')}
      onRefreshBrand={() => handleRefreshBrand()}
    />
  );
  const manual = (
    <BrandDetailManualKitCard
      brand={brand}
      brandId={brandId}
      onDraftCreated={canManage ? persistRevision : undefined}
      onRefreshBrand={() => handleRefreshBrand()}
      onUploadBanner={() => handleOpenUploadModal(AssetCategory.BANNER)}
      onUploadLogo={() => handleOpenUploadModal(AssetCategory.LOGO)}
      onUploadReference={() => handleOpenUploadModal(AssetCategory.REFERENCE)}
    />
  );

  return (
    <>
      <BrandOsSettingsCard
        key={brandId}
        brandId={brandId}
        refreshKey={refreshKey}
        finishingBaseline={finishingFromBrand(brand)}
        onRefreshBrand={() => handleRefreshBrand()}
        renderWorkspace={(workspace) => (
          <BrandKitWorkspace
            {...workspace}
            brand={brand}
            onScan={() => setWorkflow('scan')}
            onManualImport={() => setWorkflow('manual')}
            onRefreshBrand={() => handleRefreshBrand()}
            guidedSetupHref={href(APP_ROUTES.SETTINGS.BRAND_KIT_SETUP)}
            contentRulesHref={href(APP_ROUTES.SETTINGS.CONTENT_RULES)}
            overview={
              <div className="space-y-3">
                <BrandCompletenessCard brand={brand} />
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant={ButtonVariant.SECONDARY}
                    isDisabled={workspace.isDirty}
                    onClick={() => setWorkflow('manual')}
                  >
                    {t('createManualDraft')}
                  </Button>
                </div>
                <Collapsible>
                  <CollapsibleTrigger>{t('capturedDraft')}</CollapsibleTrigger>
                  <CollapsibleContent
                    forceMount
                    className="data-[state=closed]:hidden"
                  >
                    <div inert={workspace.isDirty}>
                      {workflow === 'scan' ? null : scan}
                    </div>
                  </CollapsibleContent>
                </Collapsible>
              </div>
            }
            voiceEditor={
              <>
                <BrandWritingVoiceEditor
                  brand={brand}
                  brandId={brandId}
                  section="voice"
                  onRefreshBrand={() => handleRefreshBrand()}
                />
                {canManage ? (
                  <BrandGuidelinesEditor
                    key={brandId}
                    brandId={brandId}
                    savedText={brand.text ?? ''}
                    onRefreshBrand={() => handleRefreshBrand()}
                  />
                ) : null}
              </>
            }
            strategyEditor={
              <BrandWritingVoiceEditor
                brand={brand}
                brandId={brandId}
                section="strategy"
                onRefreshBrand={() => handleRefreshBrand()}
              />
            }
            assets={
              <>
                <BrandKitSlotsCard
                  brand={brand}
                  brandId={brandId}
                  isManager={canManage}
                  onRefreshBrand={() => handleRefreshBrand()}
                  onUpload={(slot) =>
                    handleOpenUploadModal(
                      BRAND_KIT_LOGO_SLOTS.some((spec) => spec.slot === slot)
                        ? AssetCategory.LOGO
                        : AssetCategory.BANNER,
                      slot,
                    )
                  }
                />
                <BrandFontsCard brandId={brandId} isManager={canManage} />
                {canManage ? (
                  <BrandKitTransferCard
                    brandId={brandId}
                    downloadName={`${brand.slug || 'brand'}-brand-kit.zip`}
                    onImported={() => {
                      void handleRefreshBrand();
                      setRefreshKey((value) => value + 1);
                    }}
                  />
                ) : null}
                <BrandDetailReferencesCard
                  brand={brand}
                  deletingRefId={deletingRefId}
                  onUploadReference={() =>
                    handleOpenUploadModal(AssetCategory.REFERENCE)
                  }
                  onDeleteReference={handleRequestDeleteReference}
                />
              </>
            }
          />
        )}
      />
      <Dialog
        open={workflow !== null}
        onOpenChange={(open) => {
          if (!open) setWorkflow(null);
        }}
      >
        <DialogContent showCloseButton={workflow !== 'scan'} size="lg">
          <BrandKitReviewActionsProvider>
            {workflow === 'scan' ? (
              <>
                <DialogHeader className="flex-row items-center gap-3 text-left">
                  <DialogTitle className="min-w-0 flex-1">
                    {t('scan')}
                  </DialogTitle>
                  <DialogHeaderClose />
                </DialogHeader>
                <div className="px-6 empty:hidden">
                  <BrandKitReviewApplyBar />
                </div>
              </>
            ) : (
              <DialogHeader className="pr-10 text-left">
                <DialogTitle>{t('manualImport')}</DialogTitle>
              </DialogHeader>
            )}
            <DialogBody>{workflow === 'scan' ? scan : manual}</DialogBody>
          </BrandKitReviewActionsProvider>
        </DialogContent>
      </Dialog>
    </>
  );
}
