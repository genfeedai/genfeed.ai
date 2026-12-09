'use client';

import { Switch } from '@ui/primitives/switch';
import { useTranslations } from 'next-intl';
import GenerationSetupFieldRow from '@/features/studio/components/dropdowns/generation-setup/GenerationSetupFieldRow';
import type { GenerationSetupBrandSectionProps } from '@/features/studio/props/generation-setup.props';

/**
 * Brand tab: brand voice toggle for output types whose capabilities carry
 * `hasBrandEnrichment`. Organization and brand prompt enhancement defaults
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
    </div>
  );
}
