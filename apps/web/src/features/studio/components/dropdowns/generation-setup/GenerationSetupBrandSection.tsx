'use client';

import { Input } from '@ui/primitives/input';
import { Switch } from '@ui/primitives/switch';
import { useTranslations } from 'next-intl';
import type { KeyboardEvent } from 'react';
import GenerationSetupFieldRow from '@/features/studio/components/dropdowns/generation-setup/GenerationSetupFieldRow';
import type { GenerationSetupBrandSectionProps } from '@/features/studio/props/generation-setup.props';

/** Matches the limit the API puts on `brandLayer.headline`. */
const HEADLINE_MAX_LENGTH = 120;

/**
 * On narrow screens the section sits in a menu, whose typeahead would pull
 * focus out of the field. Escape still reaches the menu and closes it.
 */
function keepTypingInField(event: KeyboardEvent<HTMLInputElement>): void {
  if (event.key !== 'Escape') {
    event.stopPropagation();
  }
}

/**
 * Brand tab: brand voice toggle for output types whose capabilities carry
 * `hasBrandEnrichment`, plus the logo and headline laid over a copy of a
 * generated image. Crun models return their own file and cannot take a layer.
 * Organization and brand prompt enhancement defaults
 * live in workspace Organization Settings, not in the Studio prompt bar.
 */
export default function GenerationSetupBrandSection({
  capabilities,
  onResetField,
  onSetField,
  reasons,
  setup,
}: GenerationSetupBrandSectionProps) {
  const translate = useTranslations('agent.generationSetup');

  if (!capabilities.hasBrandEnrichment) return null;

  const { brandLayerHeadline = '', brandLayerLogo = false } = setup.values;
  const canAddBrandLayer =
    setup.values.type === 'image' && !setup.values.modelKey.startsWith('crun/');

  return (
    <div className="flex flex-col gap-3">
      <GenerationSetupFieldRow
        fieldKey="brandingMode"
        label={translate('brandVoice')}
        onReset={onResetField}
        reason={reasons.brandingMode}
        source={setup.sources.brandingMode ?? 'agent'}
      >
        <div className="flex w-full justify-end">
          <Switch
            aria-label={translate('brandVoice')}
            isChecked={setup.values.brandingMode === 'brand'}
            onCheckedChange={(isChecked) =>
              onSetField('brandingMode', isChecked ? 'brand' : 'off')
            }
          />
        </div>
      </GenerationSetupFieldRow>

      {canAddBrandLayer ? (
        <>
          <GenerationSetupFieldRow
            fieldKey="brandLayerLogo"
            label={translate('addLogo')}
            onReset={onResetField}
            reason={reasons.brandLayerLogo}
            source={setup.sources.brandLayerLogo ?? 'agent'}
          >
            <div className="flex w-full justify-end">
              <Switch
                aria-label={translate('addLogo')}
                isChecked={brandLayerLogo}
                onCheckedChange={(isChecked) =>
                  onSetField('brandLayerLogo', isChecked)
                }
              />
            </div>
          </GenerationSetupFieldRow>

          <GenerationSetupFieldRow
            fieldKey="brandLayerHeadline"
            label={translate('headline')}
            onReset={onResetField}
            reason={reasons.brandLayerHeadline}
            source={setup.sources.brandLayerHeadline ?? 'agent'}
          >
            <Input
              aria-label={translate('headline')}
              maxLength={HEADLINE_MAX_LENGTH}
              onChange={(event) =>
                onSetField('brandLayerHeadline', event.target.value)
              }
              onKeyDown={keepTypingInField}
              placeholder={translate('headlinePlaceholder')}
              size="sm"
              value={brandLayerHeadline}
            />
          </GenerationSetupFieldRow>

          <p className="flex justify-between gap-3 text-xs text-muted-foreground">
            {translate('brandLayerNote')}
            {brandLayerHeadline ? (
              <span className="shrink-0 tabular-nums">
                {brandLayerHeadline.length}/{HEADLINE_MAX_LENGTH}
              </span>
            ) : null}
          </p>
        </>
      ) : null}
    </div>
  );
}
