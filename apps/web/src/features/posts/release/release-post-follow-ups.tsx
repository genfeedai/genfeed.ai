'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import {
  ButtonSize,
  ButtonVariant,
  CardGap,
  CardPadding,
  CredentialPlatform,
} from '@genfeedai/contracts';
import {
  PostFollowUpAction,
  PostFollowUpMissedTimePolicy,
  PostFollowUpStatus,
  PostFollowUpSupport,
  postFollowUpTakesCommentary,
} from '@genfeedai/contracts/api-types/contracts/post-follow-up.contract';
import type { IPostFollowUp } from '@genfeedai/contracts/interfaces';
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
import { Textarea } from '@ui/primitives/textarea';
import { MetaLine } from '@ui/typography/meta-line';
import { ExternalLink } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useState } from 'react';
import { usePostFollowUps } from '@/features/posts/hooks/use-post-follow-ups';
import type { ReleasePostFollowUpsProps } from '@/features/posts/props/post-follow-ups.props';
import { formatInstant } from './format-instant';

const DEFAULT_DELAY_MINUTES = '60';
const DEFAULT_WINDOW_MINUTES = '60';

/** Which actions a destination account's network can take. */
function actionsForPlatform(
  platform: CredentialPlatform | string,
): PostFollowUpAction[] {
  switch (platform) {
    case CredentialPlatform.TWITTER:
      return [PostFollowUpAction.REPOST, PostFollowUpAction.QUOTE];
    case CredentialPlatform.LINKEDIN:
      return [PostFollowUpAction.RESHARE];
    case CredentialPlatform.INSTAGRAM:
      return [PostFollowUpAction.STORY_PROMOTION];
    default:
      return [];
  }
}

function parseAction(value: string): PostFollowUpAction | null {
  return (
    Object.values(PostFollowUpAction).find((action) => action === value) ?? null
  );
}

function parsePolicy(value: string): PostFollowUpMissedTimePolicy {
  return (
    Object.values(PostFollowUpMissedTimePolicy).find(
      (policy) => policy === value,
    ) ?? PostFollowUpMissedTimePolicy.HOLD
  );
}

function statusVariant(
  status: PostFollowUpStatus,
): 'destructive' | 'outline' | 'secondary' | 'success' | 'warning' {
  switch (status) {
    case PostFollowUpStatus.PUBLISHED:
      return 'success';
    case PostFollowUpStatus.FAILED:
      return 'destructive';
    case PostFollowUpStatus.HELD:
    case PostFollowUpStatus.MANUAL_TASK:
    case PostFollowUpStatus.AWAITING_APPROVAL:
      return 'warning';
    case PostFollowUpStatus.SCHEDULED:
    case PostFollowUpStatus.PUBLISHING:
      return 'secondary';
    default:
      return 'outline';
  }
}

interface ManualTaskView {
  composeUrl: string | null;
  copy: string;
  instruction: string;
  sourceUrl: string | null;
}

function readManualTask(followUp: IPostFollowUp): ManualTaskView | null {
  const task = followUp.receipt?.manualTask;
  if (!task || typeof task !== 'object') {
    return null;
  }
  const record = task as Record<string, unknown>;
  const text = (key: string): string | null =>
    typeof record[key] === 'string' ? (record[key] as string) : null;
  return {
    composeUrl: text('composeUrl'),
    copy: text('copy') ?? followUp.commentary,
    instruction: text('instruction') ?? '',
    sourceUrl: text('sourceUrl'),
  };
}

function isOpenForCancel(status: PostFollowUpStatus): boolean {
  return (
    status === PostFollowUpStatus.AWAITING_APPROVAL ||
    status === PostFollowUpStatus.SCHEDULED ||
    status === PostFollowUpStatus.HELD ||
    status === PostFollowUpStatus.MANUAL_TASK
  );
}

/**
 * Quote, repost, reshare or promote a post to a Story after it is live. A
 * follow-up is planned here, reviewed once, and only then sent; changing it
 * afterwards asks for a new review.
 */
export default function ReleasePostFollowUps({
  accountHealth,
  brandId,
  target,
}: ReleasePostFollowUpsProps): React.JSX.Element {
  const translate = useTranslations('pages.publishing.release.followUps');
  const notifications = NotificationsService.getInstance();
  const { approve, cancel, create, followUps, isLoading, resolveManual } =
    usePostFollowUps({ brandId, sourcePostId: target.id });

  const { brands } = useBrand();
  const destinations = useMemo(() => {
    const local = accountHealth
      .filter((account) => actionsForPlatform(account.platform).length > 0)
      .map((account) => ({ ...account, quoteOnly: false }));
    if (target.platform !== CredentialPlatform.TWITTER) return local;
    const other = brands
      .filter((brand) => brand.id !== brandId)
      .flatMap((brand) =>
        brand.credentials
          .filter(
            (credential) =>
              credential.platform === CredentialPlatform.TWITTER &&
              credential.isConnected &&
              credential.brandId === brand.id,
          )
          .map((credential) => ({
            credentialId: credential.id,
            label: [
              brand.label,
              credential.externalHandle ||
                credential.externalName ||
                credential.label ||
                credential.id,
            ].join(' · '),
            handle: undefined,
            platform: credential.platform,
            quoteOnly: true,
          })),
      );
    return [...local, ...other];
  }, [accountHealth, brandId, brands, target.platform]);

  const [destinationId, setDestinationId] = useState('');
  const [actionValue, setActionValue] = useState('');
  const [commentary, setCommentary] = useState('');
  const [delay, setDelay] = useState(DEFAULT_DELAY_MINUTES);
  const [policy, setPolicy] = useState(PostFollowUpMissedTimePolicy.HOLD);
  const [windowMinutes, setWindowMinutes] = useState(DEFAULT_WINDOW_MINUTES);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const destination = destinations.find(
    (account) => account.credentialId === destinationId,
  );
  const actions = destination?.quoteOnly
    ? [PostFollowUpAction.QUOTE]
    : destination
      ? actionsForPlatform(destination.platform)
      : [];
  const action = parseAction(actionValue);
  const takesCommentary = action ? postFollowUpTakesCommentary(action) : false;

  const run = useCallback(
    async (id: string, task: () => Promise<unknown>, failure: string) => {
      setBusyId(id);
      try {
        await task();
      } catch (error) {
        logger.error('Post follow-up request failed', error);
        notifications.error(
          error instanceof Error && error.message ? error.message : failure,
        );
      } finally {
        setBusyId(null);
      }
    },
    [notifications],
  );

  const handleCreate = useCallback(async () => {
    const delayMinutes = Number(delay);
    if (!action || !destinationId || !Number.isInteger(delayMinutes)) {
      return;
    }
    setIsSaving(true);
    try {
      await create({
        action,
        ...(takesCommentary ? { commentary: commentary.trim() } : {}),
        delayMinutes,
        destinationCredentialId: destinationId,
        missedTimePolicy: policy,
        ...(policy === PostFollowUpMissedTimePolicy.PUBLISH_LATE
          ? { missedTimeWindowMinutes: Number(windowMinutes) }
          : {}),
        sourcePostId: target.id,
      });
      setCommentary('');
      notifications.success(translate('planned'));
    } catch (error) {
      logger.error('Failed to plan post follow-up', error);
      notifications.error(
        error instanceof Error && error.message
          ? error.message
          : translate('planFailed'),
      );
    } finally {
      setIsSaving(false);
    }
  }, [
    action,
    commentary,
    create,
    delay,
    destinationId,
    notifications,
    policy,
    takesCommentary,
    target.id,
    translate,
    windowMinutes,
  ]);

  if (isLoading) {
    return (
      <Skeleton aria-label={translate('loading')} className="h-24 w-full" />
    );
  }

  const canPlan =
    Boolean(action) &&
    Boolean(destinationId) &&
    Number.isInteger(Number(delay)) &&
    Number(delay) >= 0 &&
    (!takesCommentary || commentary.trim().length > 0);

  return (
    <section
      className="space-y-3 border-t border-border pt-3"
      data-testid="release-post-follow-ups"
    >
      <h4 className="text-sm font-medium text-foreground">
        {translate('title')}
      </h4>
      <p className="text-xs text-muted-foreground">{translate('hint')}</p>

      {followUps.map((followUp) => {
        const account = destinations.find(
          (entry) => entry.credentialId === followUp.destinationCredentialId,
        );
        const manualTask = readManualTask(followUp);
        const isBusy = busyId === followUp.id;
        return (
          <Card padding={CardPadding.SM} gap={CardGap.SM} key={followUp.id}>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="secondary">
                {translate(`actions.${followUp.action}`)}
              </Badge>
              <Badge variant={statusVariant(followUp.status)}>
                {translate(`status.${followUp.status}`)}
              </Badge>
              {followUp.support === PostFollowUpSupport.UNVERIFIED ? (
                <Badge variant="outline">{translate('unverified')}</Badge>
              ) : null}
            </div>
            <MetaLine
              as="p"
              items={[
                translate('destination'),
                ...(account
                  ? [account.handle ?? account.label, account.platform]
                  : [followUp.destinationCredentialId]),
              ]}
            />
            {followUp.commentary ? (
              <p className="whitespace-pre-wrap text-sm text-foreground">
                {followUp.commentary}
              </p>
            ) : null}
            <p className="text-xs text-muted-foreground">
              {followUp.dueAt
                ? translate('due', { at: formatInstant(followUp.dueAt) })
                : followUp.delayMinutes !== null &&
                    followUp.delayMinutes !== undefined
                  ? translate('dueAfter', { minutes: followUp.delayMinutes })
                  : null}
            </p>
            <MetaLine
              as="p"
              items={[
                ...(followUp.missedTimePolicy ===
                PostFollowUpMissedTimePolicy.PUBLISH_LATE
                  ? [translate('window'), followUp.missedTimeWindowMinutes]
                  : [
                      translate('ifMissed'),
                      translate(`missed.${followUp.missedTimePolicy}`),
                    ]),
              ]}
            />
            <p className="text-xs text-muted-foreground">
              {followUp.supportReason}
            </p>
            {followUp.heldReason ? (
              <p className="text-xs text-foreground">{followUp.heldReason}</p>
            ) : null}
            {followUp.failureMessage ? (
              <InlineMessage role="none" size="xs" tone="error">
                {followUp.failureMessage}
              </InlineMessage>
            ) : null}
            {followUp.url ? (
              <Link
                className="text-xs underline"
                href={followUp.url}
                rel="noopener noreferrer"
                target="_blank"
              >
                {translate('viewFollowUp')}
              </Link>
            ) : null}

            {manualTask ? (
              <div className="space-y-2 rounded-md border border-border p-2">
                <p className="text-xs text-muted-foreground">
                  {manualTask.instruction}
                </p>
                <p className="whitespace-pre-wrap text-sm">{manualTask.copy}</p>
                <div className="flex flex-wrap gap-2">
                  {manualTask.composeUrl ? (
                    <Button
                      asChild
                      size={ButtonSize.SM}
                      variant={ButtonVariant.SECONDARY}
                    >
                      <Link
                        href={manualTask.composeUrl}
                        rel="noopener noreferrer"
                        target="_blank"
                      >
                        <ExternalLink className="size-4" />
                        {translate('openComposer')}
                      </Link>
                    </Button>
                  ) : null}
                  <Button
                    isDisabled={isBusy}
                    label={translate('markPosted')}
                    size={ButtonSize.SM}
                    variant={ButtonVariant.SECONDARY}
                    onClick={() => {
                      void run(
                        followUp.id,
                        () => resolveManual(followUp.id, 'posted'),
                        translate('updateFailed'),
                      );
                    }}
                  />
                  <Button
                    isDisabled={isBusy}
                    label={translate('skip')}
                    size={ButtonSize.SM}
                    variant={ButtonVariant.GHOST}
                    onClick={() => {
                      void run(
                        followUp.id,
                        () => resolveManual(followUp.id, 'skipped'),
                        translate('updateFailed'),
                      );
                    }}
                  />
                </div>
              </div>
            ) : null}

            <div className="flex flex-wrap gap-2">
              {followUp.status === PostFollowUpStatus.AWAITING_APPROVAL ||
              followUp.status === PostFollowUpStatus.HELD ? (
                <Button
                  isDisabled={isBusy}
                  label={translate('approve')}
                  size={ButtonSize.SM}
                  variant={ButtonVariant.DEFAULT}
                  onClick={() => {
                    void run(
                      followUp.id,
                      () => approve(followUp.id, followUp.reviewFingerprint),
                      translate('approveFailed'),
                    );
                  }}
                />
              ) : null}
              {isOpenForCancel(followUp.status) ? (
                <Button
                  isDisabled={isBusy}
                  label={translate('cancel')}
                  size={ButtonSize.SM}
                  variant={ButtonVariant.GHOST}
                  onClick={() => {
                    void run(
                      followUp.id,
                      () => cancel(followUp.id),
                      translate('updateFailed'),
                    );
                  }}
                />
              ) : null}
            </div>
          </Card>
        );
      })}

      {destinations.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          {translate('noDestinations')}
        </p>
      ) : (
        <div className="space-y-2">
          <p className="text-xs font-medium text-muted-foreground">
            {translate('plan')}
          </p>
          <Select
            value={destinationId}
            onValueChange={(value) => {
              setDestinationId(value);
              setActionValue('');
            }}
          >
            <SelectTrigger aria-label={translate('destination')}>
              <SelectValue placeholder={translate('destination')} />
            </SelectTrigger>
            <SelectContent>
              {destinations.map((account) => (
                <SelectItem
                  key={account.credentialId}
                  value={account.credentialId}
                >
                  <MetaLine
                    isInline
                    items={[account.handle ?? account.label, account.platform]}
                  />
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={actionValue} onValueChange={setActionValue}>
            <SelectTrigger
              aria-label={translate('action')}
              disabled={actions.length === 0}
            >
              <SelectValue placeholder={translate('action')} />
            </SelectTrigger>
            <SelectContent>
              {actions.map((option) => (
                <SelectItem key={option} value={option}>
                  {translate(`actions.${option}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {takesCommentary ? (
            <Textarea
              aria-label={translate('commentary')}
              placeholder={translate('commentary')}
              value={commentary}
              onChange={(event) => setCommentary(event.target.value)}
            />
          ) : null}
          <Input
            aria-label={translate('delay')}
            inputMode="numeric"
            label={translate('delay')}
            value={delay}
            onChange={(event) => setDelay(event.target.value)}
          />
          <Select
            value={policy}
            onValueChange={(value) => setPolicy(parsePolicy(value))}
          >
            <SelectTrigger aria-label={translate('ifMissed')}>
              <SelectValue placeholder={translate('ifMissed')} />
            </SelectTrigger>
            <SelectContent>
              {Object.values(PostFollowUpMissedTimePolicy).map((option) => (
                <SelectItem key={option} value={option}>
                  {translate(`missed.${option}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {policy === PostFollowUpMissedTimePolicy.PUBLISH_LATE ? (
            <Input
              aria-label={translate('window')}
              inputMode="numeric"
              label={translate('window')}
              value={windowMinutes}
              onChange={(event) => setWindowMinutes(event.target.value)}
            />
          ) : null}
          <Button
            isDisabled={isSaving || !canPlan}
            isLoading={isSaving}
            label={translate('planButton')}
            size={ButtonSize.SM}
            variant={ButtonVariant.SECONDARY}
            onClick={() => {
              void handleCreate();
            }}
          />
          <p className="text-xs text-muted-foreground">
            {translate('reviewHint')}
          </p>
        </div>
      )}
    </section>
  );
}
