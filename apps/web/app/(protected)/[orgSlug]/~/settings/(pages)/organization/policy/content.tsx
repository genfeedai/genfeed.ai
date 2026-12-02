'use client';

import { AgentReplyStyle } from '@genfeedai/contracts';
import { logger } from '@services/core/logger.service';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives';
import { Skeleton } from '@ui/primitives/skeleton';
import SettingsRow from '@ui/settings/SettingsRow';
import SettingsSection from '@ui/settings/SettingsSection';
import { useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';
import { useOrganization } from '@/hooks/data/organization/use-organization/use-organization';
import OrganizationAutomationCard from '../organization-automation-card';
import OrganizationMcpApprovalCard from '../organization-mcp-approval-card';
import SettingsAgentsPage from './settings-agents-page';

const REPLY_STYLE_OPTIONS: Array<{
  labelKey: string;
  value: AgentReplyStyle;
}> = [
  { labelKey: 'replyStyleConcise', value: AgentReplyStyle.CONCISE },
  { labelKey: 'replyStyleDetailed', value: AgentReplyStyle.DETAILED },
  { labelKey: 'replyStyleFriendly', value: AgentReplyStyle.FRIENDLY },
  { labelKey: 'replyStyleProfessional', value: AgentReplyStyle.PROFESSIONAL },
];

function resolveReplyStyle(raw?: string | null): AgentReplyStyle {
  if (!raw) {
    return AgentReplyStyle.CONCISE;
  }

  const normalized = raw.trim().toUpperCase();
  const match = REPLY_STYLE_OPTIONS.find(
    (option) => option.value === normalized,
  );
  return match?.value ?? AgentReplyStyle.CONCISE;
}

export default function SettingsOrganizationPolicyPage() {
  const translate = useTranslations('pages.organizationSettings.policy');

  const {
    isLoading: isSettingsLoading,
    settings,
    updateSettings,
  } = useOrganization();
  const [isSavingReplyStyle, setIsSavingReplyStyle] = useState(false);
  const replyStyle = resolveReplyStyle(settings?.agentReplyStyle);

  const handleReplyStyleChange = useCallback(
    async (value: string) => {
      // Settings have not loaded — resolveReplyStyle(undefined) would read as
      // the CONCISE default rather than whatever the org actually has saved,
      // so a change here has nothing real to diff against yet.
      if (isSettingsLoading) {
        return;
      }
      setIsSavingReplyStyle(true);
      try {
        await updateSettings('agentReplyStyle', resolveReplyStyle(value));
      } catch (error) {
        logger.error('Failed to update organization reply style', error);
      } finally {
        setIsSavingReplyStyle(false);
      }
    },
    [isSettingsLoading, updateSettings],
  );

  return (
    <div className="flex flex-col gap-10">
      <SettingsSection title={translate('assistantReplyStyle')}>
        <SettingsRow
          htmlFor="org-reply-style"
          label={translate('organizationDefault')}
        >
          {isSettingsLoading ? (
            <Skeleton className="h-9 w-full rounded" />
          ) : (
            <Select
              value={replyStyle}
              disabled={isSavingReplyStyle}
              onValueChange={handleReplyStyleChange}
            >
              <SelectTrigger className="w-full rounded" id="org-reply-style">
                <SelectValue placeholder={translate('selectAReplyStyle')} />
              </SelectTrigger>
              <SelectContent>
                {REPLY_STYLE_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {translate(option.labelKey)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </SettingsRow>
      </SettingsSection>

      <SettingsAgentsPage />
      <OrganizationAutomationCard />
      <OrganizationMcpApprovalCard />
    </div>
  );
}
