import { useAgentUiActionRequest } from '@genfeedai/agent/hooks/use-agent-ui-action-request';
import { useOpenAgentResult } from '@genfeedai/agent/hooks/use-open-agent-result';
import type {
  AgentUiActionHandler,
  AgentUiActionOf,
} from '@genfeedai/agent/models/agent-chat.model';
import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import {
  ButtonSize,
  ButtonVariant,
  CardGap,
  CardVariant,
  CredentialPlatform,
} from '@genfeedai/contracts';
import {
  fromDateTimeLocalInput,
  getBrowserTimezone,
  TIMEZONES,
  toDateTimeLocalInput,
} from '@genfeedai/helpers/formatting/timezone/timezone.helper';
import { usePostingSets } from '@hooks/data/content/use-posting-sets/use-posting-sets';
import { usePostingSignatures } from '@hooks/data/content/use-posting-signatures/use-posting-signatures';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import Card from '@ui/card/Card';
import AccountPicker from '@ui/display/connected-account/AccountPicker';
import ConnectedAccount from '@ui/display/connected-account/ConnectedAccount';
import UsageCostNote from '@ui/feedback/usage-cost-note/UsageCostNote';
import { Alert, AlertDescription, AlertTitle } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Input } from '@ui/primitives/input';
import { Label } from '@ui/primitives/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import PostingSetPicker from '@ui/publisher/PostingSetPicker';
import PostingSignaturePicker from '@ui/publisher/PostingSignaturePicker';
import YouTubeUploadDeclaration from '@ui/publisher/YouTubeUploadDeclaration';
import { Text } from '@ui/typography/text';
import { Calendar, Clock } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { type ReactElement, useCallback, useMemo, useState } from 'react';
import { readScheduledPostId } from './post-result-card.helpers';
import {
  readPublishTargetProposals,
  resolveLiveTargetBlockers,
  targetAccount,
} from './publish-post-card.helpers';
import {
  buildSignatureAttachments,
  isHealthyReferenceState,
  postingSetTargetsFromSelection,
  readActionTimezone,
  readAvailablePlatforms,
} from './schedule-post-card.helpers';

interface SchedulePostCardProps {
  action: AgentUiActionOf<'schedule_post_card'>;
  onSchedule?: (payload: {
    platforms: string[];
    postingSetId?: string;
    scheduledAt: string;
    targets?: Array<{
      attachments?: Array<{
        body: string;
        kind: string;
        order?: number;
        platform?: string;
      }>;
      credentialId: string;
      platform: string;
      scheduledAt?: string;
      signatureIds?: string[];
      timezone?: string;
    }>;
    timezone: string;
  }) => void;
  onUiAction?: AgentUiActionHandler;
}

export function SchedulePostCard({
  action,
  onSchedule,
  onUiAction,
}: SchedulePostCardProps): ReactElement {
  const creditsRemaining = useAgentChatStore((s) => s.creditsRemaining);
  const translate = useTranslations('agent.schedulePostCard');
  const translateResult = useTranslations('agent.resultModal');
  const openResult = useOpenAgentResult();
  const { href } = useOrgUrl();
  const postingSetsTranslate = useTranslations('agent.postingSets');
  const browserTimezone = useMemo(() => getBrowserTimezone(), []);
  const targetProposals = useMemo(
    () => readPublishTargetProposals(action.targets),
    [action.targets],
  );
  const availablePlatforms = useMemo(
    () =>
      readAvailablePlatforms(action.data?.availablePlatforms, action.platforms),
    [action.data?.availablePlatforms, action.platforms],
  );
  const [timezone, setTimezone] = useState(() =>
    readActionTimezone(action.data?.timezone, browserTimezone),
  );
  const [dateTime, setDateTime] = useState(() =>
    toDateTimeLocalInput(action.scheduledAt, timezone),
  );
  const [selectedPlatforms, setSelectedPlatforms] = useState<Set<string>>(
    () => new Set(action.platforms ?? availablePlatforms),
  );
  const [selectedTargetIds, setSelectedTargetIds] = useState<string[]>(() =>
    targetProposals
      .filter((target) => target.isSelected !== false)
      .map((target) => target.id),
  );
  const [scheduledAtByTarget, setScheduledAtByTarget] = useState<
    Record<string, string>
  >(() => {
    const initial: Record<string, string> = {};
    for (const target of targetProposals) {
      if (target.scheduledAt) {
        initial[target.id] = toDateTimeLocalInput(target.scheduledAt, timezone);
      }
    }
    return initial;
  });
  const [signatureIdsByTarget, setSignatureIdsByTarget] = useState<
    Record<string, string[]>
  >(() => {
    const initial: Record<string, string[]> = {};
    for (const target of targetProposals) {
      if (target.signatureIds && target.signatureIds.length > 0) {
        initial[target.id] = target.signatureIds;
      }
    }
    return initial;
  });
  const [selectedSetId, setSelectedSetId] = useState<string | undefined>();
  const [validationError, setValidationError] = useState<string | null>(null);
  const request = useAgentUiActionRequest(onUiAction);
  // The run is keyed by this card, so the phase is known before the payload.
  const phase = request.getPhase('confirm_publish_post', {
    sourceActionId: action.id,
  });
  const [isScheduledLocally, setIsScheduledLocally] = useState(false);
  const isScheduled = isScheduledLocally || phase === 'completed';
  const isSubmitting = phase === 'running' || phase === 'awaiting';
  const {
    createSet,
    expandError,
    expandSet,
    isExpanding,
    isSaving,
    saveError,
    sets,
  } = usePostingSets();
  const { signatures } = usePostingSignatures();
  const selectedTargetIdSet = useMemo(
    () => new Set(selectedTargetIds),
    [selectedTargetIds],
  );
  const selectedTargets = useMemo(
    () =>
      targetProposals.filter((target) => selectedTargetIdSet.has(target.id)),
    [selectedTargetIdSet, targetProposals],
  );
  // Undefined until chosen here: each target then keeps what it already had.
  const [isMadeForKids, setIsMadeForKids] = useState<boolean | undefined>(
    () => {
      const saved = targetProposals.flatMap((target) =>
        typeof target.settings?.madeForKids === 'boolean'
          ? [target.settings.madeForKids]
          : [],
      );
      return saved.length > 0 && saved.every((value) => value === saved[0])
        ? saved[0]
        : undefined;
    },
  );
  const hasYoutubeTarget = selectedTargets.some(
    (target) => target.platform === CredentialPlatform.YOUTUBE,
  );
  const publishMode = dateTime.trim() ? 'scheduled' : 'publish_now';
  const targetBlockers = useMemo(() => {
    const blockersById: Record<
      string,
      ReturnType<typeof resolveLiveTargetBlockers>
    > = {};
    for (const target of selectedTargets) {
      blockersById[target.id] = resolveLiveTargetBlockers({
        caption: target.caption,
        credentialId: target.credentialId,
        media: target.media,
        platform: target.platform,
        publishMode,
        settings: target.settings,
        visibility: target.visibility,
      });
    }
    return blockersById;
  }, [publishMode, selectedTargets]);
  const hasSelectedTargetBlockers = selectedTargets.some(
    (target) => (targetBlockers[target.id] ?? []).length > 0,
  );
  const hasUnhealthySelectedTarget = selectedTargets.some(
    (target) => !isHealthyReferenceState(target.referenceState),
  );

  const togglePlatform = useCallback((platform: string) => {
    setSelectedPlatforms((prev) => {
      const next = new Set(prev);
      if (next.has(platform)) {
        next.delete(platform);
      } else {
        next.add(platform);
      }
      return next;
    });
  }, []);

  const toggleTarget = useCallback((targetId: string) => {
    setSelectedTargetIds((current) => {
      const next = new Set(current);
      if (next.has(targetId)) {
        next.delete(targetId);
      } else {
        next.add(targetId);
      }
      return [...next];
    });
  }, []);

  const handleSelectSet = useCallback(
    async (id: string) => {
      setSelectedSetId(id);
      const expanded = await expandSet(id, {
        ...(action.scheduledAt ? { scheduledDate: action.scheduledAt } : {}),
        timezone,
      });
      const expandedIds = new Set(
        expanded.map((target) => target.credentialId),
      );
      setSelectedTargetIds(
        targetProposals
          .filter((target) => expandedIds.has(target.credentialId))
          .map((target) => target.id),
      );
      if (availablePlatforms.length > 0) {
        setSelectedPlatforms(
          new Set(
            expanded
              .map((target) => target.platform)
              .filter((platform) => availablePlatforms.includes(platform)),
          ),
        );
      }
    },
    [
      action.scheduledAt,
      availablePlatforms,
      expandSet,
      targetProposals,
      timezone,
    ],
  );

  const handleSaveCurrent = useCallback(
    async (label: string) => {
      const targets =
        selectedTargets.length > 0
          ? selectedTargets
          : availablePlatforms
              .filter((platform) => selectedPlatforms.has(platform))
              .map((platform) => ({
                credentialId: platform,
                platform,
                signatureIds: undefined,
                timezone,
              }));
      if (targets.length === 0) {
        return;
      }
      await createSet({
        label,
        targets: postingSetTargetsFromSelection({ targets }),
      });
    },
    [
      availablePlatforms,
      createSet,
      selectedPlatforms,
      selectedTargets,
      timezone,
    ],
  );

  const handleSchedule = useCallback(async () => {
    const isoScheduledAt = dateTime
      ? fromDateTimeLocalInput(dateTime, timezone)
      : null;
    const hasStructuredTargets = targetProposals.length > 0;
    const platforms = hasStructuredTargets
      ? Array.from(new Set(selectedTargets.map((target) => target.platform)))
      : Array.from(selectedPlatforms);

    if (
      !isoScheduledAt ||
      platforms.length === 0 ||
      (hasStructuredTargets &&
        (selectedTargets.length === 0 || hasSelectedTargetBlockers))
    ) {
      setValidationError(translate('validationRequired'));
      return;
    }

    setValidationError(null);
    const payloadTargets = selectedTargets.map((target) => {
      const signatureIds = signatureIdsByTarget[target.id] ?? [];
      const targetTime = scheduledAtByTarget[target.id]
        ? fromDateTimeLocalInput(scheduledAtByTarget[target.id], timezone)
        : isoScheduledAt;
      return {
        attachments: buildSignatureAttachments({
          platform: target.platform,
          selectedIds: signatureIds,
          signatures,
        }),
        credentialId: target.credentialId,
        platform: target.platform,
        ...(target.platform === CredentialPlatform.YOUTUBE
          ? {
              settings: {
                ...target.settings,
                ...(isMadeForKids === undefined
                  ? {}
                  : { madeForKids: isMadeForKids }),
              },
            }
          : {}),
        ...(targetTime ? { scheduledAt: targetTime } : {}),
        ...(signatureIds.length > 0 ? { signatureIds } : {}),
        timezone,
      };
    });

    onSchedule?.({
      platforms,
      ...(selectedSetId ? { postingSetId: selectedSetId } : {}),
      scheduledAt: isoScheduledAt,
      ...(payloadTargets.length > 0 ? { targets: payloadTargets } : {}),
      timezone,
    });

    if (onUiAction && action.contentId) {
      // The run's outcome (done, failed, or still pending) drives the card.
      await request.submit('confirm_publish_post', {
        contentId: action.contentId,
        platforms,
        ...(selectedSetId ? { postingSetId: selectedSetId } : {}),
        scheduledAt: isoScheduledAt,
        sourceActionId: action.id,
        ...(payloadTargets.length > 0 ? { targets: payloadTargets } : {}),
        timezone,
      });
      return;
    }

    setIsScheduledLocally(true);
  }, [
    action.contentId,
    action.id,
    dateTime,
    hasSelectedTargetBlockers,
    isMadeForKids,
    onSchedule,
    onUiAction,
    request,
    selectedPlatforms,
    selectedSetId,
    selectedTargets,
    scheduledAtByTarget,
    signatureIdsByTarget,
    signatures,
    targetProposals.length,
    timezone,
    translate,
  ]);

  const isResultCard =
    Boolean(action.ctas?.length) &&
    !action.contentId &&
    targetProposals.length === 0 &&
    availablePlatforms.length === 0;

  if (isScheduled || isResultCard) {
    const count =
      selectedTargets.length > 0
        ? selectedTargets.length
        : selectedPlatforms.size || 1;
    const scheduledPostId = readScheduledPostId(action);
    // A result without a time is one that still needs the user.
    const isUnscheduled = !isScheduled && !action.scheduledAt;
    const links = isUnscheduled
      ? (action.ctas ?? []).filter((cta) => cta.href)
      : [];
    return (
      <Alert className="my-2" variant={isUnscheduled ? 'warning' : 'success'}>
        <AlertTitle>
          {action.title || translate('scheduled', { count })}
        </AlertTitle>
        {action.description ? (
          <AlertDescription>{action.description}</AlertDescription>
        ) : null}
        {scheduledPostId || links.length > 0 ? (
          <div className="mt-3 flex flex-wrap gap-2">
            {scheduledPostId ? (
              <Button
                onClick={() =>
                  openResult({ id: scheduledPostId, kind: 'post' })
                }
                size={ButtonSize.SM}
                variant={ButtonVariant.SECONDARY}
              >
                {translateResult('details')}
              </Button>
            ) : null}
            {links.map((cta) => (
              <Button
                asChild
                key={cta.label}
                size={ButtonSize.SM}
                variant={ButtonVariant.SECONDARY}
              >
                <Link href={href(cta.href ?? '')}>{cta.label}</Link>
              </Button>
            ))}
          </div>
        ) : null}
      </Alert>
    );
  }

  const isConfirmDisabled =
    !dateTime ||
    isSubmitting ||
    (targetProposals.length > 0
      ? selectedTargets.length === 0 || hasSelectedTargetBlockers
      : selectedPlatforms.size === 0);

  return (
    <Card className="my-2" gap={CardGap.NONE} variant={CardVariant.BORDERED}>
      <div className="mb-3 flex items-center gap-2">
        <Calendar className="size-5 text-muted-foreground" />
        <h3 className="text-sm font-semibold">
          {action.title || translate('defaultTitle')}
        </h3>
      </div>

      {action.description ? (
        <p className="mb-3 text-xs text-muted-foreground">
          {action.description}
        </p>
      ) : null}

      <PostingSetPicker
        canSave={selectedTargets.length > 0 || selectedPlatforms.size > 0}
        expandError={expandError ?? undefined}
        isExpanding={isExpanding}
        isSaving={isSaving}
        onSaveCurrent={(label) => {
          void handleSaveCurrent(label);
        }}
        onSelectSet={(id) => {
          void handleSelectSet(id);
        }}
        saveError={saveError ?? undefined}
        selectedSetId={selectedSetId}
        sets={sets}
      />

      <div className="mb-3">
        <Text variant="eyebrow" className="mb-1 block">
          {translate('timezone')}
        </Text>
        <Select value={timezone} onValueChange={setTimezone}>
          <SelectTrigger aria-label={translate('timezoneAria')}>
            <SelectValue placeholder={translate('timezone')} />
          </SelectTrigger>
          <SelectContent>
            {TIMEZONES.map((zone) => (
              <SelectItem key={zone.value} value={zone.value}>
                {zone.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="flex flex-col gap-1.5 mb-3">
        <Label htmlFor="schedule-post-date-time">
          <Text variant="eyebrow">
            <Clock className="mr-1 inline size-3.5" />
            Date & Time
          </Text>
        </Label>
        <Input
          id="schedule-post-date-time"
          onChange={(event) => setDateTime(event.target.value)}
          type="datetime-local"
          value={dateTime}
        />
      </div>

      {targetProposals.length > 0 ? (
        <div className="mb-3">
          <Text variant="eyebrow" className="mb-1 block">
            {translate('channels')}
          </Text>
          <AccountPicker
            ariaLabel={translate('channels')}
            className="mb-3"
            items={targetProposals.map((target) => ({
              ...targetAccount(target),
              id: target.id,
              warning: isHealthyReferenceState(target.referenceState)
                ? undefined
                : postingSetsTranslate('disconnected'),
            }))}
            onValueChange={(nextIds) => {
              for (const targetId of [
                ...nextIds.filter((id) => !selectedTargetIdSet.has(id)),
                ...[...selectedTargetIdSet].filter(
                  (id) => !nextIds.includes(id),
                ),
              ]) {
                toggleTarget(targetId);
              }
            }}
            type="multiple"
            value={[...selectedTargetIdSet]}
          />
          <div className="space-y-3">
            {selectedTargets.map((target) => {
              const blockers = targetBlockers[target.id] ?? [];
              const account = targetAccount(target);
              const isUnhealthy = !isHealthyReferenceState(
                target.referenceState,
              );
              return (
                <div key={target.id} className="border border-border p-3">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <ConnectedAccount account={account} size="xs" />
                    {isUnhealthy ? (
                      <span className="text-xs text-muted-foreground">
                        {postingSetsTranslate('disconnected')}
                      </span>
                    ) : null}
                  </div>

                  <Input
                    className="mb-2"
                    id={`schedule-post-target-${target.id}`}
                    label={`${target.label} time`}
                    onChange={(event) => {
                      const nextValue = event.target.value;
                      setScheduledAtByTarget((current) => ({
                        ...current,
                        [target.id]: nextValue,
                      }));
                    }}
                    type="datetime-local"
                    value={scheduledAtByTarget[target.id] ?? dateTime}
                  />
                  <PostingSignaturePicker
                    onChange={(signatureIds) => {
                      setSignatureIdsByTarget((current) => ({
                        ...current,
                        [target.id]: signatureIds,
                      }));
                    }}
                    platform={target.platform}
                    selectedIds={signatureIdsByTarget[target.id] ?? []}
                    signatures={signatures}
                  />
                  {blockers.length > 0 ? (
                    <Alert size="sm" variant="destructive">
                      <AlertTitle>{translate('cannotSchedule')}</AlertTitle>
                      {blockers.map((blocker) => (
                        <AlertDescription
                          key={`${blocker.code}:${blocker.field ?? ''}:${blocker.message}`}
                        >
                          {blocker.message}
                        </AlertDescription>
                      ))}
                    </Alert>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      ) : availablePlatforms.length > 0 ? (
        <div className="mb-3">
          <Text as="div" variant="eyebrow" className="mb-1">
            {translate('channels')}
          </Text>
          <AccountPicker
            ariaLabel={translate('channels')}
            items={availablePlatforms.map((platform) => ({
              id: platform,
              platform,
            }))}
            onValueChange={(next) => {
              for (const platform of [
                ...next.filter((entry) => !selectedPlatforms.has(entry)),
                ...availablePlatforms.filter(
                  (entry) =>
                    selectedPlatforms.has(entry) && !next.includes(entry),
                ),
              ]) {
                togglePlatform(platform);
              }
            }}
            type="multiple"
            value={availablePlatforms.filter((platform) =>
              selectedPlatforms.has(platform),
            )}
          />
        </div>
      ) : (
        <p className="mb-3 text-xs text-muted-foreground">
          {translate('noChannels')}
        </p>
      )}

      {action.creditEstimate != null ? (
        <UsageCostNote
          className="mb-3"
          credits={action.creditEstimate}
          remaining={creditsRemaining}
        />
      ) : null}

      {validationError ? (
        <InlineMessage size="xs" tone="error" className="mb-3">
          {validationError}
        </InlineMessage>
      ) : null}
      {hasUnhealthySelectedTarget ? (
        <InlineMessage size="xs" tone="warning" className="mb-3">
          {postingSetsTranslate('disconnected')}
        </InlineMessage>
      ) : null}

      {hasYoutubeTarget ||
      (targetProposals.length === 0 &&
        selectedPlatforms.has(CredentialPlatform.YOUTUBE)) ? (
        <div className="mb-3">
          <YouTubeUploadDeclaration
            isDisabled={isSubmitting}
            madeForKids={isMadeForKids}
            onMadeForKidsChange={
              hasYoutubeTarget ? setIsMadeForKids : undefined
            }
          />
        </div>
      ) : null}

      <Button
        className="w-full justify-center"
        icon={<Calendar className="size-4" />}
        isDisabled={isConfirmDisabled}
        isLoading={isSubmitting}
        onClick={() => {
          void handleSchedule();
        }}
        variant={ButtonVariant.DEFAULT}
      >
        {isSubmitting ? translate('scheduling') : translate('confirmSchedule')}
      </Button>
      {phase === 'awaiting' ? (
        <InlineMessage size="xs" tone="muted" className="mt-2">
          {translate('awaitingResult')}
        </InlineMessage>
      ) : null}
    </Card>
  );
}
