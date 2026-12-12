import { useAgentUiActionRequest } from '@genfeedai/agent/hooks/use-agent-ui-action-request';
import type {
  AgentUiActionOf,
  AgentUiActionOutcome,
} from '@genfeedai/agent/models/agent-chat.model';
import { ButtonVariant } from '@genfeedai/contracts';
import { readRecord } from '@genfeedai/utils/data/extract.util';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Input } from '@ui/primitives/input';
import { Label } from '@ui/primitives/label';
import { Textarea } from '@ui/primitives/textarea';
import { Building2, CircleCheck } from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  type ChangeEvent,
  type ReactElement,
  useCallback,
  useId,
  useMemo,
  useState,
} from 'react';

interface BrandIdentityConfirmationCardProps {
  action: AgentUiActionOf<'brand_identity_confirmation_card'>;
  onUiAction?: (
    action: string,
    payload?: Record<string, unknown>,
  ) => Promise<AgentUiActionOutcome>;
}

type BrandIdentityOperation = 'create' | 'rename';

interface BrandIdentityValue {
  description: string;
  label: string;
  slug: string;
}

function readStringOrEmpty(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export function BrandIdentityConfirmationCard({
  action,
  onUiAction,
}: BrandIdentityConfirmationCardProps): ReactElement {
  const translate = useTranslations('agent.brandIdentityConfirmation');
  const labelInputId = useId();
  const slugInputId = useId();
  const descriptionInputId = useId();
  const data = useMemo(() => readRecord(action.data), [action.data]);
  const operation: BrandIdentityOperation =
    data.operation === 'rename' ? 'rename' : 'create';
  const proposal = useMemo(() => readRecord(data.proposal), [data.proposal]);
  const currentIdentity = useMemo(
    () => readRecord(data.currentIdentity),
    [data.currentIdentity],
  );
  const initialValue = useMemo<BrandIdentityValue>(
    () => ({
      description: readStringOrEmpty(proposal.description),
      label: readStringOrEmpty(proposal.label),
      slug: readStringOrEmpty(proposal.slug),
    }),
    [proposal],
  );
  const confirmationCta = action.ctas?.find((cta) => cta.action);
  const sourceActionId =
    readStringOrEmpty(data.sourceActionId) ||
    readStringOrEmpty(confirmationCta?.payload?.sourceActionId) ||
    action.id;
  const [description, setDescription] = useState(initialValue.description);
  const [label, setLabel] = useState(initialValue.label);
  const [slug, setSlug] = useState(initialValue.slug);
  const request = useAgentUiActionRequest(onUiAction, { isVoidSuccess: false });
  // Keyed by the source action, so the phase is known before the edits.
  const phase = confirmationCta?.action
    ? request.getPhase(confirmationCta.action, { sourceActionId })
    : 'idle';
  const isPending = phase === 'running' || phase === 'awaiting';
  const isConfirmed = phase === 'completed';
  const error =
    phase === 'failed'
      ? operation === 'create'
        ? translate('createError')
        : translate('renameError')
      : null;
  const isInteractive = Boolean(onUiAction && confirmationCta?.action);

  const handleLabelChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      setLabel(event.target.value);
    },
    [],
  );

  const handleSlugChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      setSlug(event.target.value);
    },
    [],
  );

  const handleDescriptionChange = useCallback(
    (event: ChangeEvent<HTMLTextAreaElement>) => {
      setDescription(event.target.value);
    },
    [],
  );

  const handleConfirm = useCallback(async () => {
    const trimmedLabel = label.trim();
    const trimmedSlug = slug.trim();

    if (
      !confirmationCta?.action ||
      !onUiAction ||
      !trimmedLabel ||
      !trimmedSlug ||
      isPending ||
      isConfirmed
    ) {
      return;
    }

    await request.submit(confirmationCta.action, {
      ...confirmationCta.payload,
      label: trimmedLabel,
      slug: trimmedSlug,
      ...(operation === 'create' ? { description: description.trim() } : {}),
      sourceActionId,
    });
  }, [
    confirmationCta?.action,
    confirmationCta?.payload,
    description,
    isConfirmed,
    isPending,
    label,
    onUiAction,
    operation,
    request,
    slug,
    sourceActionId,
  ]);

  if (isConfirmed) {
    return (
      <div className="my-2 bg-card p-4 shadow-border" role="status">
        <div className="flex items-center gap-2 text-success">
          <CircleCheck className="size-5" aria-hidden />
          <span className="text-sm font-medium">
            {operation === 'create'
              ? translate('created', { label: label.trim() })
              : translate('renamed', { label: label.trim() })}
          </span>
        </div>
      </div>
    );
  }

  const actionLabel =
    operation === 'create'
      ? translate('createBrand')
      : translate('renameBrand');

  return (
    <div className="my-2 bg-card p-4 shadow-border">
      <div className="mb-3 flex items-start gap-2">
        <Building2
          className="mt-0.5 size-5 shrink-0 text-muted-foreground"
          aria-hidden
        />
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-foreground">
            {action.title ||
              (operation === 'create'
                ? translate('confirmCreateTitle')
                : translate('confirmRenameTitle'))}
          </h3>
          <InlineMessage
            role="none"
            size="xs"
            tone="warning"
            className="mt-0.5 font-medium uppercase tracking-label"
          >
            {translate('awaitingConfirmation')}
          </InlineMessage>
        </div>
      </div>

      {action.description ? (
        <p className="mb-3 text-xs leading-5 text-muted-foreground">
          {action.description}
        </p>
      ) : null}

      {operation === 'rename' && readStringOrEmpty(currentIdentity.label) ? (
        <p className="mb-3 bg-tertiary px-3 py-2 text-xs text-muted-foreground">
          {translate('currentBrand')}{' '}
          <span className="font-medium text-foreground">
            {readStringOrEmpty(currentIdentity.label)}
          </span>
          {readStringOrEmpty(currentIdentity.slug)
            ? ` (${readStringOrEmpty(currentIdentity.slug)})`
            : null}
        </p>
      ) : null}

      <div className="grid gap-3">
        <div className="flex flex-col gap-1.5">
          <Label
            className="text-2xs uppercase tracking-label text-muted-foreground"
            htmlFor={labelInputId}
          >
            {translate('labelField')}
          </Label>
          <Input
            id={labelInputId}
            value={label}
            onChange={handleLabelChange}
            isDisabled={!isInteractive || isPending}
            placeholder={translate('labelPlaceholder')}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label
            className="text-2xs uppercase tracking-label text-muted-foreground"
            htmlFor={slugInputId}
          >
            {translate('slugField')}
          </Label>
          <Input
            id={slugInputId}
            value={slug}
            onChange={handleSlugChange}
            isDisabled={!isInteractive || isPending}
            placeholder={translate('slugPlaceholder')}
          />
        </div>

        {operation === 'create' ? (
          <div className="flex flex-col gap-1.5">
            <Label
              className="text-2xs uppercase tracking-label text-muted-foreground"
              htmlFor={descriptionInputId}
            >
              {translate('descriptionField')}
            </Label>
            <Textarea
              id={descriptionInputId}
              value={description}
              onChange={handleDescriptionChange}
              isDisabled={!isInteractive || isPending}
              rows={3}
              placeholder={translate('descriptionPlaceholder')}
            />
          </div>
        ) : null}
      </div>

      {error ? (
        <InlineMessage size="xs" tone="error" className="mt-3">
          {error}
        </InlineMessage>
      ) : null}

      {confirmationCta?.action ? (
        <Button
          variant={ButtonVariant.DEFAULT}
          withWrapper={false}
          className="mt-4 w-full justify-center"
          icon={<Building2 className="size-4" />}
          isDisabled={
            !isInteractive || !label.trim() || !slug.trim() || isPending
          }
          isLoading={isPending}
          onClick={() => {
            void handleConfirm();
          }}
        >
          {isPending
            ? operation === 'create'
              ? translate('creating')
              : translate('renaming')
            : (confirmationCta.label ?? actionLabel)}
        </Button>
      ) : null}
    </div>
  );
}
