'use client';

import { CardEmptySize, MemberRole } from '@genfeedai/contracts';
import { useGenerationHarnessSettings } from '@hooks/data/generation/use-generation-harness-settings';
import GenerationHarnessSettingsCard from '@ui/dropdowns/generation-setup/GenerationHarnessSettingsCard';
import SettingsSection from '@ui/settings/SettingsSection';
import { useTranslations } from 'next-intl';
import NoAssignedBrandState from '@/components/states/NoAssignedBrandState';
import { useUserRole } from '@/hooks/auth/use-user-role/use-user-role';
import { useHasNoAssignedBrand } from '@/hooks/navigation/use-has-no-assigned-brand/use-has-no-assigned-brand';

/**
 * Organization and brand prompt-enhancement defaults. Lives in workspace
 * settings so the Studio prompt bar stays focused on generation inputs.
 */
export default function OrganizationPromptEnhancementCard() {
  const translate = useTranslations('ui.generationHarness');
  const hasNoAssignedBrand = useHasNoAssignedBrand();

  return (
    <SettingsSection
      description={translate('description')}
      id="prompt-enhancement"
      title={translate('title')}
    >
      {hasNoAssignedBrand ? (
        <NoAssignedBrandState size={CardEmptySize.SM} />
      ) : (
        <PromptEnhancementSettings />
      )}
    </SettingsSection>
  );
}

function PromptEnhancementSettings() {
  const { save, refresh, ...state } = useGenerationHarnessSettings(true);
  const role = useUserRole();

  return (
    <GenerationHarnessSettingsCard
      {...state}
      className="p-0"
      isOrganizationReadOnly={
        role !== undefined &&
        role !== MemberRole.OWNER &&
        role !== MemberRole.ADMIN
      }
      onRefresh={refresh}
      onSave={save}
      showTitle={false}
    />
  );
}
