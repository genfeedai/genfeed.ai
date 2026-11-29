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
import { useCallback, useState } from 'react';
import { useOrganization } from '@/hooks/data/organization/use-organization/use-organization';
import OrganizationAutomationCard from '../organization-automation-card';
import OrganizationMcpApprovalCard from '../organization-mcp-approval-card';
import SettingsAgentsPage from './settings-agents-page';

const REPLY_STYLE_OPTIONS: Array<{ label: string; value: AgentReplyStyle }> = [
  { label: 'Concise', value: AgentReplyStyle.CONCISE },
  { label: 'Detailed', value: AgentReplyStyle.DETAILED },
  { label: 'Friendly', value: AgentReplyStyle.FRIENDLY },
  { label: 'Professional', value: AgentReplyStyle.PROFESSIONAL },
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
      <SettingsSection title="Assistant Reply Style">
        <SettingsRow htmlFor="org-reply-style" label="Organization Default">
          {isSettingsLoading ? (
            <Skeleton className="h-9 w-full rounded" />
          ) : (
            <Select
              value={replyStyle}
              disabled={isSavingReplyStyle}
              onValueChange={handleReplyStyleChange}
            >
              <SelectTrigger className="w-full rounded" id="org-reply-style">
                <SelectValue placeholder="Select a reply style" />
              </SelectTrigger>
              <SelectContent>
                {REPLY_STYLE_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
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
