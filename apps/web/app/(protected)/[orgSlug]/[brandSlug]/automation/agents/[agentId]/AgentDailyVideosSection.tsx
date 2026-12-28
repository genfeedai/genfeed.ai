'use client';

import {
  AGENT_VIDEO_PRESETS,
  type AgentVideoPreset,
  MAX_AGENT_VIDEOS_PER_DAY,
} from '@genfeedai/contracts/constants';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import SettingsRow from '@ui/settings/SettingsRow';
import SettingsSection from '@ui/settings/SettingsSection';
import { useTranslations } from 'next-intl';
import type {
  AgentDailyVideoPlan,
  AgentDailyVideosSectionProps,
} from '@/features/automation/props/agent-daily-videos-section.props';
import { useSaveAgentSettings } from './use-save-agent-settings';

const VIDEO_COUNT_CHOICES = Array.from(
  { length: MAX_AGENT_VIDEOS_PER_DAY + 1 },
  (_, count) => count,
);
const NO_PRESET = 'none';

/** Count and style of the videos an agent makes each day for review. */
export default function AgentDailyVideosSection({
  agentId,
  onSaved,
  strategy,
}: AgentDailyVideosSectionProps) {
  const translate = useTranslations('pages.automation.agentDetail.dailyVideos');
  const { isSaving, pending, save } = useSaveAgentSettings<AgentDailyVideoPlan>(
    {
      agentId,
      errorMessage: translate('saveError'),
      onSaved,
      savedMessage: translate('saved'),
      toInput: (update) => update,
    },
  );
  const plan = { ...strategy, ...pending };
  const videosPerDay = plan.videosPerDay ?? 0;

  return (
    <SettingsSection title={translate('title')}>
      <SettingsRow
        description={translate(videosPerDay > 0 ? 'on' : 'off')}
        htmlFor="agent-videos-per-day"
        label={translate('count')}
      >
        <Select
          disabled={isSaving}
          onValueChange={(value) => void save({ videosPerDay: Number(value) })}
          value={String(videosPerDay)}
        >
          <SelectTrigger className="w-full" id="agent-videos-per-day">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {VIDEO_COUNT_CHOICES.map((count) => (
              <SelectItem key={count} value={String(count)}>
                {count === 0 ? translate('countOff') : count}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingsRow>
      <SettingsRow
        description={translate('styleHelp')}
        htmlFor="agent-video-style"
        label={translate('style')}
      >
        <Select
          disabled={isSaving}
          onValueChange={(value) =>
            void save({
              videoPreset:
                value === NO_PRESET ? null : (value as AgentVideoPreset),
            })
          }
          value={plan.videoPreset ?? NO_PRESET}
        >
          <SelectTrigger className="w-full" id="agent-video-style">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NO_PRESET}>
              {translate('styles.none')}
            </SelectItem>
            {AGENT_VIDEO_PRESETS.map((preset) => (
              <SelectItem key={preset} value={preset}>
                {translate(`styles.${preset}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingsRow>
    </SettingsSection>
  );
}
