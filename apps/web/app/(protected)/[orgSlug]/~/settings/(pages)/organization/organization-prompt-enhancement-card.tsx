'use client';

import { MemberRole } from '@genfeedai/contracts';
import { useGenerationHarnessSettings } from '@hooks/data/generation/use-generation-harness-settings';
import GenerationHarnessSettingsCard from '@ui/dropdowns/generation-setup/GenerationHarnessSettingsCard';
import SettingsSection from '@ui/settings/SettingsSection';
import { useTranslations } from 'next-intl';
import { useUserRole } from '@/hooks/auth/use-user-role/use-user-role';

/**
 * Organization and brand prompt-enhancement defaults. Lives in workspace
 * settings so the Studio prompt bar stays focused on generation inputs.
 */
export default function OrganizationPromptEnhancementCard() {
  const translate = useTranslations('ui.generationHarness');
  const { save, refresh, ...state } = useGenerationHarnessSettings(true);
  const role = useUserRole();

  return (
    <SettingsSection
      description={translate('description')}
      id="prompt-enhancement"
      title={translate('title')}
    >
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
    </SettingsSection>
  );
}
