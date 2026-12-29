import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type { BrandDetailSocialMediaCardProps } from '@genfeedai/props/pages/brand-detail.props';
import { Breadcrumb, BreadcrumbList } from '@ui/primitives/breadcrumb';
import { Button } from '@ui/primitives/button';
import SettingsSection from '@ui/settings/SettingsSection';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import BrandDetailSocialMediaCard from '@/features/brands/components/sidebar/BrandDetailSocialMediaCard';
import { SettingsModalTrailProvider } from '@/features/settings/modal/settings-modal-trail.context';

/**
 * A brand's accounts inside its details panel: the same table and account page
 * as Settings > Accounts. The panel sits beside the brands list (and over the
 * window's header on a phone), so it carries its own breadcrumb back to the
 * table. Key it by brand, so an open account never outlives its brand.
 */
export default function BrandAccountsPanel(
  props: Pick<
    BrandDetailSocialMediaCardProps,
    'brandId' | 'connections' | 'historyImportReturnTo' | 'onRefresh'
  >,
) {
  const translate = useTranslations('pages.brandSocialMedia');
  const [isConnectOpen, setIsConnectOpen] = useState(false);
  const [trailElement, setTrailElement] = useState<HTMLElement | null>(null);
  const title = translate('accountsTitle');

  return (
    <SettingsSection
      action={
        isConnectOpen ? null : (
          <Button
            label={translate('connectAccount')}
            onClick={() => setIsConnectOpen(true)}
            size={ButtonSize.SM}
            variant={ButtonVariant.SECONDARY}
          />
        )
      }
      data-testid="brand-accounts-panel"
      title={title}
      variant="subsection"
    >
      <Breadcrumb className="has-[>ol:empty]:hidden">
        <BreadcrumbList className="flex-nowrap" ref={setTrailElement} />
      </Breadcrumb>
      <SettingsModalTrailProvider element={trailElement} sectionLabel={title}>
        <BrandDetailSocialMediaCard
          {...props}
          isConnectAccountModalOpen={isConnectOpen}
          onConnectAccountModalOpenChange={setIsConnectOpen}
        />
      </SettingsModalTrailProvider>
    </SettingsSection>
  );
}
