import { PublishPostCardSummary } from '@genfeedai/agent/components/PublishPostCardSummary';
import { useAgentUiActionRequest } from '@genfeedai/agent/hooks/use-agent-ui-action-request';
import type {
  AgentPublishSettingField,
  AgentPublishTargetProposal,
  AgentUiActionHandler,
  AgentUiActionOf,
} from '@genfeedai/agent/models/agent-chat.model';
import {
  ButtonVariant,
  CardGap,
  CardVariant,
  CredentialPlatform,
  PostVisibility,
} from '@genfeedai/contracts';
import { usePostingSets } from '@hooks/data/content/use-posting-sets/use-posting-sets';
import { usePostingSignatures } from '@hooks/data/content/use-posting-signatures/use-posting-signatures';
import Card from '@ui/card/Card';
import AccountPicker from '@ui/display/connected-account/AccountPicker';
import ConnectedAccount from '@ui/display/connected-account/ConnectedAccount';
import { Alert, AlertDescription, AlertTitle } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { Checkbox } from '@ui/primitives/checkbox';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@ui/primitives/collapsible';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Input } from '@ui/primitives/input';
import { Label } from '@ui/primitives/label';
import { OptionTile, OptionTileGroup } from '@ui/primitives/option-tile';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import { Textarea } from '@ui/primitives/textarea';
import PostingSetPicker from '@ui/publisher/PostingSetPicker';
import PostingSignaturePicker from '@ui/publisher/PostingSignaturePicker';
import YouTubeUploadDeclaration from '@ui/publisher/YouTubeUploadDeclaration';
import { Text } from '@ui/typography/text';
import { Calendar, Send } from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  type ChangeEvent,
  type ReactElement,
  useCallback,
  useMemo,
  useState,
} from 'react';
import {
  readPostVisibilityValue,
  readPublishTargetProposals,
  resolveEffectiveCaption,
  resolveLiveTargetBlockers,
  resolvePublishCardMedia,
  targetAccount,
  VISIBILITY_VALUES,
} from './publish-post-card.helpers';
import {
  buildSignatureAttachments,
  postingSetTargetsFromSelection,
} from './schedule-post-card.helpers';

const VISIBILITY_MESSAGE_KEYS = {
  [PostVisibility.PRIVATE]: 'visibilityPrivate',
  [PostVisibility.PUBLIC]: 'visibilityPublic',
  [PostVisibility.UNLISTED]: 'visibilityUnlisted',
} as const;

interface PublishPostCardProps {
  action: AgentUiActionOf<'publish_post_card'>;
  onUiAction?: AgentUiActionHandler;
}

function toDatetimeLocalValue(value: string | undefined): string {
  if (!value) {
    return '';
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }

  const pad = (part: number): string => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function PublishTargetSettingField(params: {
  field: AgentPublishSettingField;
  fieldId: string;
  onChange: (value: unknown) => void;
  value: unknown;
}): ReactElement {
  const { field, fieldId, onChange, value } = params;

  if (field.type === 'boolean') {
    return (
      <Label className="flex items-center gap-2 border border-border px-2.5 py-2 text-sm text-foreground font-normal leading-normal">
        <Checkbox
          id={fieldId}
          isChecked={value === true}
          onChange={(event) => onChange(event.target.checked)}
        />
        <span>{field.label}</span>
      </Label>
    );
  }

  if (field.type === 'select' && field.options) {
    return (
      <Select
        value={typeof value === 'string' ? value : ''}
        onValueChange={onChange}
      >
        <SelectTrigger id={fieldId} aria-label={field.label}>
          <SelectValue placeholder={field.label} />
        </SelectTrigger>
        <SelectContent>
          {field.options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }

  if (field.type === 'multi_select' && field.options) {
    const selected = Array.isArray(value)
      ? value.filter((item): item is string => typeof item === 'string')
      : [];

    return (
      <OptionTileGroup
        ariaLabel={field.label}
        columns={2}
        onValueChange={onChange}
        type="multiple"
        value={selected}
      >
        {field.options.map((option) => (
          <OptionTile
            key={option.value}
            size="sm"
            title={option.label}
            value={option.value}
          />
        ))}
      </OptionTileGroup>
    );
  }

  if (field.type === 'number') {
    return (
      <Input
        id={fieldId}
        type="number"
        value={
          typeof value === 'number' || typeof value === 'string' ? value : ''
        }
        onChange={(event) => {
          const next = event.target.value;
          if (next.trim().length === 0) {
            onChange(undefined);
            return;
          }
          const parsed = Number(next);
          onChange(Number.isFinite(parsed) ? parsed : next);
        }}
      />
    );
  }

  if (field.type === 'text') {
    return (
      <Textarea
        id={fieldId}
        rows={3}
        value={typeof value === 'string' ? value : ''}
        onChange={(event) => onChange(event.target.value)}
      />
    );
  }

  return (
    <Input
      id={fieldId}
      type={field.type === 'url' ? 'url' : 'text'}
      value={typeof value === 'string' ? value : ''}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

export function PublishPostCard({
  action,
  onUiAction,
}: PublishPostCardProps): ReactElement {
  const translate = useTranslations('agent.publishPostCard');
  const targetProposals = useMemo(
    () => readPublishTargetProposals(action.targets),
    [action.targets],
  );
  const availablePlatforms = useMemo(
    () =>
      Array.isArray(action.data?.availablePlatforms)
        ? (action.data.availablePlatforms as string[])
        : (action.platforms ?? []),
    [action.data?.availablePlatforms, action.platforms],
  );
  const availablePlatformSet = useMemo(
    () => new Set(availablePlatforms),
    [availablePlatforms],
  );
  const initialPlatforms =
    action.platforms && action.platforms.length > 0
      ? action.platforms.filter((platform) =>
          availablePlatformSet.has(platform),
        )
      : availablePlatforms;

  const [caption, setCaption] = useState(action.textContent ?? '');
  const [scheduledAt, setScheduledAt] = useState(() =>
    toDatetimeLocalValue(action.scheduledAt),
  );
  const [selectedPlatforms, setSelectedPlatforms] =
    useState<string[]>(initialPlatforms);
  const [visibility, setVisibility] = useState<PostVisibility>(
    action.visibility ?? PostVisibility.PUBLIC,
  );
  const [selectedTargetIds, setSelectedTargetIds] = useState<string[]>(() =>
    targetProposals
      .filter((target) => target.isSelected !== false)
      .map((target) => target.id),
  );
  const [captionOverrides, setCaptionOverrides] = useState<
    Record<string, string>
  >(() => {
    const initial: Record<string, string> = {};
    const shared = action.textContent ?? '';
    for (const target of targetProposals) {
      if (target.caption && target.caption !== shared) {
        initial[target.id] = target.caption;
      }
    }
    return initial;
  });
  const [settingsByTarget, setSettingsByTarget] = useState<
    Record<string, Record<string, unknown>>
  >(() => {
    const initial: Record<string, Record<string, unknown>> = {};
    for (const target of targetProposals) {
      initial[target.id] = { ...target.settings };
    }
    return initial;
  });
  const [visibilityByTarget, setVisibilityByTarget] = useState<
    Record<string, PostVisibility>
  >(() => {
    const initial: Record<string, PostVisibility> = {};
    for (const target of targetProposals) {
      initial[target.id] = target.visibility;
    }
    return initial;
  });
  const [mountedAt] = useState(() => Date.now());
  const request = useAgentUiActionRequest(onUiAction);
  // The run is keyed by this card, so the phase is known before the payload.
  const phase = request.getPhase('confirm_publish_post', {
    sourceActionId: action.id,
  });
  const isSubmitting = phase === 'running' || phase === 'awaiting';
  const isSubmitted = phase === 'completed';
  const [selectedSetId, setSelectedSetId] = useState<string | undefined>();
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
  const selectedPlatformSet = useMemo(
    () => new Set(selectedPlatforms),
    [selectedPlatforms],
  );
  const selectedTargetIdSet = useMemo(
    () => new Set(selectedTargetIds),
    [selectedTargetIds],
  );
  const publishMode = scheduledAt.trim() ? 'scheduled' : 'publish_now';

  const selectedTargets = useMemo(
    () =>
      targetProposals.filter((target) => selectedTargetIdSet.has(target.id)),
    [selectedTargetIdSet, targetProposals],
  );

  const targetBlockers = useMemo(() => {
    const blockersById: Record<string, AgentPublishTargetProposal['blockers']> =
      {};
    for (const target of selectedTargets) {
      blockersById[target.id] = resolveLiveTargetBlockers({
        caption: resolveEffectiveCaption(caption, captionOverrides[target.id]),
        credentialId: target.credentialId,
        media: target.media,
        platform: target.platform,
        publishMode,
        settings: settingsByTarget[target.id] ?? target.settings,
        visibility: visibilityByTarget[target.id] ?? visibility,
      });
    }
    return blockersById;
  }, [
    caption,
    captionOverrides,
    publishMode,
    selectedTargets,
    settingsByTarget,
    visibility,
    visibilityByTarget,
  ]);

  const hasSelectedTargetBlockers = selectedTargets.some(
    (target) => (targetBlockers[target.id] ?? []).length > 0,
  );

  const cardMedia = useMemo(
    () => resolvePublishCardMedia(action.contentId, targetProposals),
    [action.contentId, targetProposals],
  );
  // The reason only holds for the time and the channel it was given for.
  const timeSuggestion =
    action.timeSuggestion &&
    scheduledAt === toDatetimeLocalValue(action.timeSuggestion.scheduledAt) &&
    selectedTargets.some(
      (target) => target.platform === action.timeSuggestion?.platform,
    )
      ? action.timeSuggestion
      : undefined;
  const hasPassedTime =
    scheduledAt.trim().length > 0 &&
    new Date(scheduledAt).getTime() < mountedAt;
  // A ready post only needs a tap. One that is missing something opens its
  // editor, where the missing part is.
  const isReady =
    selectedTargets.length > 0 &&
    selectedTargets.every((target) =>
      resolveEffectiveCaption(caption, captionOverrides[target.id]),
    ) &&
    !hasSelectedTargetBlockers &&
    !hasPassedTime;
  const [isEditorOpen, setIsEditorOpen] = useState(!isReady);
  const channels = selectedTargets.map((target) => ({
    account: targetAccount(target),
    caption: resolveEffectiveCaption(caption, captionOverrides[target.id]),
    id: target.id,
    // The open editor lists each channel's issues itself.
    issues: isEditorOpen
      ? []
      : [...(targetBlockers[target.id] ?? []), ...(target.warnings ?? [])],
  }));

  const togglePlatform = useCallback((platform: string) => {
    setSelectedPlatforms((current) => {
      const next = new Set(current);
      if (next.has(platform)) {
        next.delete(platform);
      } else {
        next.add(platform);
      }
      return [...next];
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
        ...(scheduledAt.trim()
          ? { scheduledDate: new Date(scheduledAt).toISOString() }
          : {}),
      });
      const expandedIds = new Set(
        expanded.map((target) => target.credentialId),
      );
      setSelectedTargetIds(
        targetProposals
          .filter((target) => expandedIds.has(target.credentialId))
          .map((target) => target.id),
      );
    },
    [expandSet, scheduledAt, targetProposals],
  );

  const handleSaveCurrent = useCallback(
    async (label: string) => {
      if (selectedTargets.length === 0) {
        return;
      }
      await createSet({
        label,
        targets: postingSetTargetsFromSelection({
          targets: selectedTargets.map((target) => ({
            credentialId: target.credentialId,
            platform: target.platform,
            signatureIds: signatureIdsByTarget[target.id],
          })),
        }),
      });
    },
    [createSet, selectedTargets, signatureIdsByTarget],
  );

  const handleCaptionChange = useCallback(
    (event: ChangeEvent<HTMLTextAreaElement>) => {
      setCaption(event.target.value);
    },
    [],
  );

  const handleScheduleChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      setScheduledAt(event.target.value);
    },
    [],
  );

  const handleConfirm = useCallback(async () => {
    const hasStructuredTargets = targetProposals.length > 0;
    const platforms = hasStructuredTargets
      ? Array.from(new Set(selectedTargets.map((target) => target.platform)))
      : selectedPlatforms;

    if (
      !onUiAction ||
      !action.contentId ||
      platforms.length === 0 ||
      isSubmitting ||
      isSubmitted ||
      hasPassedTime ||
      (hasStructuredTargets && hasSelectedTargetBlockers)
    ) {
      return;
    }

    {
      const scheduleInput = scheduledAt.trim();
      const scheduleDate = scheduleInput ? new Date(scheduleInput) : undefined;
      const normalizedScheduledAt = scheduleDate
        ? Number.isNaN(scheduleDate.getTime())
          ? scheduleInput
          : scheduleDate.toISOString()
        : undefined;
      await request.submit('confirm_publish_post', {
        caption: caption.trim() || undefined,
        contentId: action.contentId,
        platforms,
        scheduledAt: normalizedScheduledAt,
        sourceActionId: action.id,
        ...(selectedSetId ? { postingSetId: selectedSetId } : {}),
        ...(hasStructuredTargets
          ? {
              targets: selectedTargets.map((target) => {
                const signatureIds = signatureIdsByTarget[target.id] ?? [];
                return {
                  attachments: buildSignatureAttachments({
                    platform: target.platform,
                    selectedIds: signatureIds,
                    signatures,
                  }),
                  caption: resolveEffectiveCaption(
                    caption,
                    captionOverrides[target.id],
                  ),
                  credentialId: target.credentialId,
                  platform: target.platform,
                  settings: settingsByTarget[target.id] ?? target.settings,
                  ...(signatureIds.length > 0 ? { signatureIds } : {}),
                  visibility: visibilityByTarget[target.id] ?? visibility,
                };
              }),
            }
          : {}),
        visibility,
      });
    }
  }, [
    action.contentId,
    action.id,
    caption,
    captionOverrides,
    hasPassedTime,
    hasSelectedTargetBlockers,
    isSubmitted,
    isSubmitting,
    onUiAction,
    request,
    scheduledAt,
    selectedPlatforms,
    selectedSetId,
    selectedTargets,
    signatureIdsByTarget,
    signatures,
    settingsByTarget,
    targetProposals.length,
    visibility,
    visibilityByTarget,
  ]);

  const isConfirmDisabled =
    !action.contentId ||
    isSubmitting ||
    hasPassedTime ||
    (targetProposals.length > 0
      ? selectedTargets.length === 0 || hasSelectedTargetBlockers
      : selectedPlatforms.length === 0);

  if (isSubmitted) {
    return (
      <Alert className="my-2" variant="success">
        {scheduledAt ? translate('scheduled') : translate('confirmed')}
      </Alert>
    );
  }

  return (
    <Card className="my-2" gap={CardGap.NONE} variant={CardVariant.BORDERED}>
      <div className="mb-3 flex items-center gap-2">
        <Send className="size-5 text-muted-foreground" />
        <h3 className="text-sm font-semibold text-foreground">
          {action.title || translate('defaultTitle')}
        </h3>
      </div>

      {action.description ? (
        <p className="mb-3 text-xs text-muted-foreground">
          {action.description}
        </p>
      ) : null}

      {channels.length > 0 ? (
        <PublishPostCardSummary
          channels={channels}
          media={cardMedia}
          scheduledAt={scheduledAt}
          timeSuggestion={timeSuggestion}
          title={action.title || translate('defaultTitle')}
        />
      ) : null}

      <Collapsible
        className="mb-3"
        onOpenChange={setIsEditorOpen}
        open={isEditorOpen}
      >
        <CollapsibleTrigger className="gap-2 py-1 hover:no-underline">
          {translate('editPost')}
        </CollapsibleTrigger>
        <CollapsibleContent className="pt-3">
          <PostingSetPicker
            canSave={selectedTargets.length > 0 || selectedPlatforms.length > 0}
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

          <div className="flex flex-col gap-1.5 mb-3">
            <Label htmlFor="publish-caption">
              <Text variant="eyebrow">{translate('caption')}</Text>
            </Label>
            <Textarea
              id="publish-caption"
              value={caption}
              onChange={handleCaptionChange}
              rows={4}
              placeholder={translate('captionPlaceholder')}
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
                  const effectiveCaption = resolveEffectiveCaption(
                    caption,
                    captionOverrides[target.id],
                  );
                  const blockers = targetBlockers[target.id] ?? [];
                  const warnings = target.warnings ?? [];
                  const account = targetAccount(target);
                  const settingFields = target.settingFields ?? [];

                  return (
                    <div key={target.id} className="border border-border p-3">
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <ConnectedAccount account={account} size="xs" />
                      </div>

                      <div className="flex flex-col gap-1.5 mb-2">
                        <Label htmlFor={`publish-caption-${target.id}`}>
                          <Text variant="eyebrow">
                            {translate('channelCaption', {
                              platform: target.label,
                            })}
                          </Text>
                        </Label>
                        <Textarea
                          id={`publish-caption-${target.id}`}
                          value={captionOverrides[target.id] ?? ''}
                          onChange={(event) => {
                            const nextValue = event.target.value;
                            setCaptionOverrides((current) => ({
                              ...current,
                              [target.id]: nextValue,
                            }));
                          }}
                          rows={3}
                          placeholder={
                            effectiveCaption ||
                            translate('channelCaptionPlaceholder')
                          }
                        />
                      </div>

                      <div className="mb-2">
                        <Text variant="eyebrow" className="mb-1 block">
                          {translate('visibility')}
                        </Text>
                        <Select
                          value={
                            visibilityByTarget[target.id] ?? target.visibility
                          }
                          onValueChange={(value) => {
                            setVisibilityByTarget((current) => ({
                              ...current,
                              [target.id]: readPostVisibilityValue(value),
                            }));
                          }}
                        >
                          <SelectTrigger
                            aria-label={`${target.label} ${translate('visibilityAria')}`}
                          >
                            <SelectValue
                              placeholder={translate('visibilityPlaceholder')}
                            />
                          </SelectTrigger>
                          <SelectContent>
                            {VISIBILITY_VALUES.map((value) => (
                              <SelectItem key={value} value={value}>
                                {translate(VISIBILITY_MESSAGE_KEYS[value])}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>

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

                      {settingFields.length > 0 ? (
                        <div className="mb-2 space-y-2">
                          <Text variant="eyebrow" className="block">
                            {translate('channelSettings')}
                          </Text>
                          {settingFields.map((field) => {
                            const fieldId = `${target.id}-${field.key}`;
                            return (
                              <div
                                className="flex flex-col gap-1.5"
                                key={field.key}
                              >
                                {field.type === 'boolean' ? null : (
                                  <Label htmlFor={fieldId}>
                                    <Text variant="eyebrow">
                                      {field.label}
                                      {field.required ? ' *' : ''}
                                    </Text>
                                  </Label>
                                )}
                                <PublishTargetSettingField
                                  field={field}
                                  fieldId={fieldId}
                                  value={
                                    settingsByTarget[target.id]?.[field.key]
                                  }
                                  onChange={(nextValue) => {
                                    setSettingsByTarget((current) => ({
                                      ...current,
                                      [target.id]: {
                                        ...(current[target.id] ?? {}),
                                        [field.key]: nextValue,
                                      },
                                    }));
                                  }}
                                />
                              </div>
                            );
                          })}
                        </div>
                      ) : null}

                      {blockers.length > 0 ? (
                        <Alert className="mb-2" size="sm" variant="destructive">
                          <AlertTitle>{translate('cannotPublish')}</AlertTitle>
                          {blockers.map((blocker) => (
                            <AlertDescription
                              key={`${blocker.code}:${blocker.field ?? ''}:${blocker.message}`}
                            >
                              {blocker.message}
                            </AlertDescription>
                          ))}
                        </Alert>
                      ) : null}

                      {warnings.length > 0 ? (
                        <Alert size="sm" variant="warning">
                          <AlertTitle>{translate('reviewWarnings')}</AlertTitle>
                          {warnings.map((warning) => (
                            <AlertDescription
                              key={`${warning.code}:${warning.field ?? ''}:${warning.message}`}
                            >
                              {warning.message}
                            </AlertDescription>
                          ))}
                        </Alert>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="mb-3">
              <Text variant="eyebrow" className="mb-1 block">
                {translate('platforms')}
              </Text>
              <AccountPicker
                ariaLabel={translate('platforms')}
                items={availablePlatforms.map((platform) => ({
                  id: platform,
                  platform,
                }))}
                onValueChange={(next) => {
                  const changed = [
                    ...next.filter(
                      (platform) => !selectedPlatformSet.has(platform),
                    ),
                    ...availablePlatforms.filter(
                      (platform) =>
                        selectedPlatformSet.has(platform) &&
                        !next.includes(platform),
                    ),
                  ];
                  for (const platform of changed) {
                    togglePlatform(platform);
                  }
                }}
                type="multiple"
                value={availablePlatforms.filter((platform) =>
                  selectedPlatformSet.has(platform),
                )}
              />
            </div>
          )}

          <div className="mb-4">
            <Text variant="eyebrow" className="mb-1 block">
              {translate('visibility')}
            </Text>
            <Select
              value={visibility}
              onValueChange={(value) =>
                setVisibility(readPostVisibilityValue(value))
              }
            >
              <SelectTrigger aria-label={translate('visibilityAria')}>
                <SelectValue placeholder={translate('visibilityPlaceholder')} />
              </SelectTrigger>
              <SelectContent>
                {VISIBILITY_VALUES.map((value) => (
                  <SelectItem key={value} value={value}>
                    {translate(VISIBILITY_MESSAGE_KEYS[value])}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="flex flex-col gap-1.5 mb-4">
            <Label htmlFor="publish-schedule">
              <Text variant="eyebrow">
                <Calendar className="mr-1 inline size-3.5" />
                {translate('scheduleForLater')}
              </Text>
            </Label>
            <Input
              id="publish-schedule"
              type="datetime-local"
              value={scheduledAt}
              onChange={handleScheduleChange}
            />
          </div>
        </CollapsibleContent>
      </Collapsible>

      {hasPassedTime ? (
        <InlineMessage className="mb-2" size="xs" tone="error">
          {translate('timePassed')}
        </InlineMessage>
      ) : null}

      {(targetProposals.length > 0
        ? selectedTargets.map((target) => target.platform)
        : selectedPlatforms
      ).includes(CredentialPlatform.YOUTUBE) ? (
        <div className="mb-3">
          <YouTubeUploadDeclaration />
        </div>
      ) : null}

      <Button
        variant={ButtonVariant.SUCCESS}
        withWrapper={false}
        onClick={() => {
          void handleConfirm();
        }}
        isDisabled={isConfirmDisabled}
        className="w-full justify-center"
      >
        <Send className="size-4" />
        {isSubmitting
          ? translate('publishing')
          : scheduledAt
            ? translate('confirmSchedule')
            : translate('confirmPublish')}
      </Button>
      {phase === 'failed' ? (
        <InlineMessage size="xs" tone="error" className="mt-2">
          {request.getError('confirm_publish_post', {
            sourceActionId: action.id,
          }) ?? translate('failed')}
        </InlineMessage>
      ) : null}
      {phase === 'awaiting' ? (
        <InlineMessage size="xs" tone="muted" className="mt-2">
          {translate('awaitingResult')}
        </InlineMessage>
      ) : null}
    </Card>
  );
}
