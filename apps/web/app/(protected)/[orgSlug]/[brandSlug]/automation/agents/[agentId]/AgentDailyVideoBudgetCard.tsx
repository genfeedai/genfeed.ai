'use client';

import { CardGap } from '@genfeedai/contracts';
import {
  AGENT_VIDEO_PRESETS,
  type AgentVideoPreset,
  MAX_AGENT_VIDEOS_PER_DAY,
} from '@genfeedai/contracts/constants';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { AgentStrategiesService } from '@services/automation/agent-strategies.service';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import Card from '@ui/card/Card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import { useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';
import type {
  AgentDailyVideoBudgetCardProps,
  AgentDailyVideoPlan,
} from '@/features/automation/props/agent-daily-video-budget-card.props';

const CREDITS_PER_DOLLAR = 100;
const DAILY_BUDGET_CHOICES = [1, 5, 10, 25, 50].map(
  (dollars) => dollars * CREDITS_PER_DOLLAR,
);
const VIDEO_COUNT_CHOICES = Array.from(
  { length: MAX_AGENT_VIDEOS_PER_DAY + 1 },
  (_, count) => count,
);
const NO_PRESET = 'none';

function formatCreditsAsDollars(credits: number): string {
  const dollars = credits / CREDITS_PER_DOLLAR;
  return `$${Number.isInteger(dollars) ? dollars : dollars.toFixed(2)}`;
}

/** Budget, count and style for the videos an agent makes each day for review. */
export default function AgentDailyVideoBudgetCard({
  agentId,
  onSaved,
  strategy,
}: AgentDailyVideoBudgetCardProps) {
  const translate = useTranslations(
    'common.automation.agentDetail.dailyVideos',
  );
  const getService = useAuthedService((token: string) =>
    AgentStrategiesService.getInstance(token),
  );
  const [pending, setPending] = useState<Partial<AgentDailyVideoPlan> | null>(
    null,
  );
  const plan = { ...strategy, ...pending };
  const videosPerDay = plan.videosPerDay ?? 0;
  const budgetChoices = [
    ...new Set([...DAILY_BUDGET_CHOICES, plan.dailyCreditBudget]),
  ].sort((left, right) => left - right);

  const save = useCallback(
    async (update: Partial<AgentDailyVideoPlan>) => {
      const notifications = NotificationsService.getInstance();
      setPending(update);
      try {
        const service = await getService();
        await service.update(agentId, update);
        await onSaved();
        notifications.success(translate('saved'));
      } catch (error) {
        logger.error('Failed to save the agent daily video plan', { error });
        notifications.error(translate('saveError'));
      } finally {
        setPending(null);
      }
    },
    [agentId, getService, onSaved, translate],
  );

  const isSaving = pending !== null;

  return (
    <Card gap={CardGap.LG} label={translate('title')} labelAs="h3">
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <span className="flex items-center gap-2 text-sm text-foreground">
          {translate('count')}
          <Select
            disabled={isSaving}
            value={String(videosPerDay)}
            onValueChange={(value) =>
              void save({ videosPerDay: Number(value) })
            }
          >
            <SelectTrigger aria-label={translate('count')} className="w-24">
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
        </span>
        <span className="flex items-center gap-2 text-sm text-foreground">
          {translate('budget')}
          <Select
            disabled={isSaving}
            value={String(plan.dailyCreditBudget)}
            onValueChange={(value) =>
              void save({ dailyCreditBudget: Number(value) })
            }
          >
            <SelectTrigger aria-label={translate('budget')} className="w-24">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {budgetChoices.map((credits) => (
                <SelectItem key={credits} value={String(credits)}>
                  {formatCreditsAsDollars(credits)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </span>
        <span className="flex items-center gap-2 text-sm text-foreground">
          {translate('style')}
          <Select
            disabled={isSaving}
            value={plan.videoPreset ?? NO_PRESET}
            onValueChange={(value) =>
              void save({
                videoPreset:
                  value === NO_PRESET ? null : (value as AgentVideoPreset),
              })
            }
          >
            <SelectTrigger aria-label={translate('style')} className="w-44">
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
        </span>
      </div>
      <p className="text-sm text-muted-foreground">
        {translate(videosPerDay > 0 ? 'on' : 'off')}
      </p>
    </Card>
  );
}
