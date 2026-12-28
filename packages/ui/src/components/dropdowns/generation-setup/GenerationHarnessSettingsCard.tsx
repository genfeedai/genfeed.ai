'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type { GenerationHarnessSettingsCardProps } from '@genfeedai/props/ui/generation-setup/generation-harness.props';
import GenerationToggleRow from '@ui/dropdowns/generation-setup/GenerationToggleRow';
import GenerationTriStateControl from '@ui/dropdowns/generation-setup/GenerationTriStateControl';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { useTranslations } from 'next-intl';

function getBrandHintKey(
  brandEnabled: boolean | null,
  isOrganizationEnabled: boolean,
) {
  if (brandEnabled !== null) {
    return 'brandHintOverride';
  }
  return isOrganizationEnabled ? 'brandHintFollowsOn' : 'brandHintFollowsOff';
}

export default function GenerationHarnessSettingsCard({
  showTitle = true,
  className,
  brandId,
  error,
  isLoading,
  isSaving,
  isOrganizationReadOnly = false,
  onRefresh,
  onSave,
  settings,
}: GenerationHarnessSettingsCardProps) {
  const translate = useTranslations('ui.generationHarness');
  const isDisabled = isLoading || !settings;
  const isOrganizationEnabled = settings?.organizationEnabled ?? true;
  const brandHintKey = getBrandHintKey(
    settings?.brandEnabled ?? null,
    isOrganizationEnabled,
  );
  return (
    <div
      className={cn('flex flex-col gap-4 p-4', className)}
      aria-busy={isLoading || isSaving}
    >
      {showTitle ? (
        <div className="space-y-1">
          <p className="text-sm font-semibold">{translate('title')}</p>
        </div>
      ) : null}
      {isLoading ? (
        <InlineMessage tone="muted">{translate('loading')}</InlineMessage>
      ) : null}
      {settings ? (
        <>
          <GenerationToggleRow
            description={translate(
              isOrganizationReadOnly
                ? 'organizationManagersOnly'
                : 'organizationHint',
            )}
            label={translate('organization')}
          >
            <GenerationTriStateControl
              ariaLabel={translate('organizationLabel')}
              hasInherit={false}
              isDisabled={isDisabled || isOrganizationReadOnly}
              onChange={(value) => {
                void onSave('organization', value);
              }}
              resolvedValue={isOrganizationEnabled}
              value={isOrganizationEnabled}
            />
          </GenerationToggleRow>
          {brandId ? (
            <GenerationToggleRow
              description={translate(brandHintKey)}
              label={translate('brand')}
            >
              <GenerationTriStateControl
                ariaLabel={translate('brandLabel')}
                isDisabled={isDisabled}
                onChange={(value) => {
                  void onSave('brand', value);
                }}
                resolvedValue={settings.isEnabled}
                value={settings.brandEnabled}
              />
            </GenerationToggleRow>
          ) : null}
        </>
      ) : null}
      {error ? (
        <div className="space-y-2">
          <InlineMessage tone="error">{error}</InlineMessage>
          <Button
            size={ButtonSize.SM}
            variant={ButtonVariant.SECONDARY}
            isDisabled={isSaving}
            onClick={onRefresh}
            withWrapper={false}
          >
            {translate('refresh')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
