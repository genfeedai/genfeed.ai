'use client';

import {
  ButtonSize,
  ButtonVariant,
  CardGap,
  CardPadding,
  EngagementMetric,
  EngagementRuleAction,
  EngagementRuleMode,
  EngagementRuleState,
} from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { IEngagementRule } from '@genfeedai/contracts/interfaces';
import { useOrgUrl } from '@hooks/navigation/use-org-url/use-org-url';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import Card from '@ui/card/Card';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Input } from '@ui/primitives/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import { Skeleton } from '@ui/primitives/skeleton';
import { Switch } from '@ui/primitives/switch';
import { MetaLine } from '@ui/typography/meta-line';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { type ChangeEvent, useCallback, useState } from 'react';
import { useEngagementRules } from '@/features/posts/hooks/use-engagement-rules';
import type { ReleaseEngagementRulesProps } from '@/features/posts/props/engagement-rules.props';
import { formatInstant } from './format-instant';

function parseMetric(value: string): EngagementMetric {
  switch (value) {
    case EngagementMetric.COMMENTS:
      return EngagementMetric.COMMENTS;
    case EngagementMetric.SHARES:
      return EngagementMetric.SHARES;
    case EngagementMetric.VIEWS:
      return EngagementMetric.VIEWS;
    case EngagementMetric.ENGAGEMENT_RATE:
      return EngagementMetric.ENGAGEMENT_RATE;
    default:
      return EngagementMetric.LIKES;
  }
}

function parseAction(value: string): EngagementRuleAction {
  if (value === EngagementRuleAction.FOLLOW_UP_COMMENT) {
    return EngagementRuleAction.FOLLOW_UP_COMMENT;
  }
  return EngagementRuleAction.REPOST;
}

function parseMode(value: string): EngagementRuleMode {
  if (value === EngagementRuleMode.AUTO) {
    return EngagementRuleMode.AUTO;
  }
  return EngagementRuleMode.APPROVAL;
}

function metricLabel(metric: EngagementMetric): string {
  switch (metric) {
    case EngagementMetric.COMMENTS:
      return 'Comments';
    case EngagementMetric.SHARES:
      return 'Shares';
    case EngagementMetric.VIEWS:
      return 'Views';
    case EngagementMetric.ENGAGEMENT_RATE:
      return 'Engagement rate';
    default:
      return 'Likes';
  }
}

function actionLabel(action: EngagementRuleAction): string {
  return action === EngagementRuleAction.FOLLOW_UP_COMMENT
    ? 'Follow-up comment'
    : 'Repost';
}

function stateBadgeVariant(
  state: EngagementRuleState,
): 'destructive' | 'outline' | 'success' | 'warning' {
  if (state === EngagementRuleState.COMPLETED) {
    return 'success';
  }
  if (state === EngagementRuleState.TRIGGERED) {
    return 'warning';
  }
  if (
    state === EngagementRuleState.EXPIRED ||
    state === EngagementRuleState.DISABLED
  ) {
    return 'destructive';
  }
  return 'outline';
}

function formatSnapshot(rule: IEngagementRule): string {
  const snapshot = rule.metricSnapshot;
  if (!snapshot) {
    return 'No snapshot';
  }
  return `${snapshot.likes} likes · ${snapshot.comments} comments · ${snapshot.shares} shares · ${snapshot.views} views`;
}

export default function ReleaseEngagementRules({
  postGroupId,
  reconnectHref,
  target,
}: ReleaseEngagementRulesProps) {
  const translateText = useTranslations('pages.posts.engagementRules');

  const translate = useTranslations('pages.publishing.release');
  const notifications = NotificationsService.getInstance();
  const { href } = useOrgUrl();
  const { create, isLoading, rules, update } = useEngagementRules({
    postGroupId,
    targetId: target.id,
  });

  const [metric, setMetric] = useState(EngagementMetric.LIKES);
  const [threshold, setThreshold] = useState('100');
  const [actionType, setActionType] = useState(EngagementRuleAction.REPOST);
  const [mode, setMode] = useState(EngagementRuleMode.APPROVAL);
  const [isEnabled, setIsEnabled] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isToggling, setIsToggling] = useState(false);

  const handleCreate = useCallback(async () => {
    const parsedThreshold = Number(threshold);
    if (!Number.isFinite(parsedThreshold) || parsedThreshold < 0) {
      return;
    }
    setIsSaving(true);
    try {
      await create({
        actionType,
        isEnabled,
        metric,
        mode,
        postGroupId,
        targetId: target.id,
        threshold: parsedThreshold,
      });
      notifications.success('Automation rule created');
    } catch (error) {
      logger.error('Failed to create engagement rule', error);
      notifications.error('Failed to create automation rule');
    } finally {
      setIsSaving(false);
    }
  }, [
    actionType,
    create,
    isEnabled,
    metric,
    mode,
    notifications,
    postGroupId,
    target.id,
    threshold,
  ]);

  const handleToggle = useCallback(
    async (rule: IEngagementRule, nextEnabled: boolean) => {
      setIsToggling(true);
      try {
        await update(rule.id, { isEnabled: nextEnabled });
      } catch (error) {
        logger.error('Failed to update engagement rule', error);
        notifications.error('Failed to update automation rule');
      } finally {
        setIsToggling(false);
      }
    },
    [notifications, update],
  );

  if (isLoading) {
    return (
      <Skeleton
        aria-label={translate('engagement.loading')}
        className="h-24 w-full"
      />
    );
  }

  return (
    <section className="space-y-3 border-t border-border pt-3">
      <h4 className="text-sm font-medium text-foreground">
        {translate('engagement.title')}
      </h4>
      {rules.map((rule) => (
        <Card padding={CardPadding.SM} gap={CardGap.SM} key={rule.id}>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline">{metricLabel(rule.metric)}</Badge>
            <Badge variant="secondary">{actionLabel(rule.actionType)}</Badge>
            <Badge variant={stateBadgeVariant(rule.state)}>{rule.state}</Badge>
            <Switch
              aria-label={`Enable ${metricLabel(rule.metric)} rule`}
              isChecked={rule.isEnabled}
              isDisabled={isToggling}
              onChange={(event: ChangeEvent<HTMLInputElement>) => {
                void handleToggle(rule, event.target.checked);
              }}
            />
          </div>
          <p className="text-xs text-muted-foreground">
            {translate('engagement.thresholdSummary', {
              mode: rule.mode,
              threshold: rule.threshold,
            })}
          </p>
          {rule.lastError ? (
            <InlineMessage role="none" size="xs" tone="error">
              {rule.lastError}
            </InlineMessage>
          ) : null}
          <div className="space-y-1 text-xs text-muted-foreground">
            <p className="font-medium text-foreground">
              {translate('engagement.triggerHistory')}
            </p>
            {rule.triggeredAt ? (
              <MetaLine
                as="p"
                isInline
                items={[
                  formatInstant(rule.triggeredAt),
                  formatSnapshot(rule),
                  rule.resultingReleaseId ? (
                    <Link
                      className="text-foreground underline"
                      key="release"
                      href={href(
                        `${APP_ROUTES.PUBLISHING.CALENDAR}?release=${encodeURIComponent(rule.resultingReleaseId)}`,
                      )}
                    >
                      {rule.resultingReleaseId}
                    </Link>
                  ) : null,
                ]}
              />
            ) : (
              <p>{translate('engagement.notTriggered')}</p>
            )}
          </div>
        </Card>
      ))}

      <div className="space-y-2">
        <p className="text-xs font-medium text-muted-foreground">
          {translate('engagement.createRule')}
        </p>
        <Select
          value={metric}
          onValueChange={(value) => setMetric(parseMetric(value))}
        >
          <SelectTrigger aria-label={`Metric for ${target.platform}`}>
            <SelectValue placeholder={translateText('metric')} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={EngagementMetric.LIKES}>
              {translate('engagement.likes')}
            </SelectItem>
            <SelectItem value={EngagementMetric.COMMENTS}>
              {translate('engagement.comments')}
            </SelectItem>
            <SelectItem value={EngagementMetric.SHARES}>
              {translate('engagement.shares')}
            </SelectItem>
            <SelectItem value={EngagementMetric.VIEWS}>
              {translate('engagement.views')}
            </SelectItem>
            <SelectItem value={EngagementMetric.ENGAGEMENT_RATE}>
              {translate('engagement.engagementRate')}
            </SelectItem>
          </SelectContent>
        </Select>
        <Input
          aria-label={`Threshold for ${target.platform}`}
          inputMode="decimal"
          label={`Threshold for ${target.platform}`}
          value={threshold}
          onChange={(event) => setThreshold(event.target.value)}
        />
        <Select
          value={actionType}
          onValueChange={(value) => setActionType(parseAction(value))}
        >
          <SelectTrigger aria-label={`Action for ${target.platform}`}>
            <SelectValue placeholder={translateText('action')} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={EngagementRuleAction.REPOST}>
              {translate('engagement.repost')}
            </SelectItem>
            <SelectItem value={EngagementRuleAction.FOLLOW_UP_COMMENT}>
              {translate('engagement.followUpComment')}
            </SelectItem>
          </SelectContent>
        </Select>
        <Select
          value={mode}
          onValueChange={(value) => setMode(parseMode(value))}
        >
          <SelectTrigger aria-label={`Mode for ${target.platform}`}>
            <SelectValue placeholder={translateText('mode')} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={EngagementRuleMode.APPROVAL}>
              {translate('engagement.approval')}
            </SelectItem>
            <SelectItem value={EngagementRuleMode.AUTO}>
              {translate('engagement.auto')}
            </SelectItem>
          </SelectContent>
        </Select>
        <Switch
          aria-label={`Enable new rule for ${target.platform}`}
          isChecked={isEnabled}
          label={translateText('enableRule')}
          onChange={(event: ChangeEvent<HTMLInputElement>) => {
            setIsEnabled(event.target.checked);
          }}
        />
        <Button
          isDisabled={isSaving}
          isLoading={isSaving}
          label={translateText('createRule')}
          size={ButtonSize.SM}
          variant={ButtonVariant.SECONDARY}
          onClick={() => {
            void handleCreate();
          }}
        />
      </div>
      <p className="text-xs text-muted-foreground">
        {translate('engagement.rulesFireOncePrefix')}{' '}
        <Link className="underline" href={reconnectHref}>
          {translate('engagement.reconnectAccounts')}
        </Link>{' '}
        {translate('engagement.rulesFireOnceSuffix')}
      </p>
    </section>
  );
}
