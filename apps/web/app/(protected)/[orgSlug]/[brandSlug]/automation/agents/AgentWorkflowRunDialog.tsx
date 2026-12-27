import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useResetOnChange } from '@hooks/utils/use-reset-on-change/use-reset-on-change';
import { ImagesService } from '@services/ingredients/images.service';
import LibraryGrid from '@ui/content/library-picker/LibraryGrid';
import InsetSurface from '@ui/display/inset-surface/InsetSurface';
import PaginationStepper from '@ui/navigation/pagination/PaginationStepper';
import { Alert } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import {
  DefinitionDetail,
  DefinitionList,
  DefinitionRow,
  DefinitionTerm,
} from '@ui/primitives/definition-list';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@ui/primitives/dialog';
import Field from '@ui/primitives/field';
import { Form } from '@ui/primitives/form';
import { Input } from '@ui/primitives/input';
import { Textarea } from '@ui/primitives/textarea';
import { Workflow } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import type { AgentWorkflowRunDialogProps } from '@/features/automation/props/agent-workflow-run-dialog.props';
import {
  buildAgentWorkflowRunInput,
  listEditableExtraSlots,
  listUnfilledRequiredAfterForm,
  seedExtraInputsFromBinding,
  type WorkflowIngredientSelection,
} from './agent-workflow-run-input.util';

const LIBRARY_IMAGE_LIMIT = 40;

function resolveIngredientUrl(row: Record<string, unknown>): string {
  for (const key of [
    'ingredientUrl',
    'url',
    'src',
    'imageUrl',
    'cdnUrl',
    'publicUrl',
  ] as const) {
    const value = row[key];
    if (typeof value === 'string' && value.trim()) {
      return value.trim();
    }
  }
  const file = row.file;
  if (file && typeof file === 'object' && !Array.isArray(file)) {
    const fileRecord = file as Record<string, unknown>;
    for (const key of ['url', 'cdnUrl', 'publicUrl'] as const) {
      const fileUrl = fileRecord[key];
      if (typeof fileUrl === 'string' && fileUrl.trim()) {
        return fileUrl.trim();
      }
    }
  }
  return '';
}

function resolveIngredientLabel(
  row: Record<string, unknown>,
  fallbackLabel: string,
): string {
  for (const key of [
    'metadataLabel',
    'label',
    'name',
    'title',
    'prompt',
  ] as const) {
    const value = row[key];
    if (typeof value === 'string' && value.trim()) {
      return value.trim().slice(0, 80);
    }
  }
  return fallbackLabel;
}

function toLibraryImages(
  rows: unknown,
  untitled: string,
): WorkflowIngredientSelection[] {
  return (Array.isArray(rows) ? rows : []).flatMap((row: unknown) => {
    if (!row || typeof row !== 'object') {
      return [];
    }
    const record = row as Record<string, unknown>;
    const id = typeof record.id === 'string' ? record.id : '';
    const url = resolveIngredientUrl(record);
    if (!id || !url) {
      return [];
    }
    return [
      {
        id,
        label: resolveIngredientLabel(record, untitled),
        url,
      } satisfies WorkflowIngredientSelection,
    ];
  });
}

export default function AgentWorkflowRunDialog({
  binding,
  isLoadingBinding,
  isOpen,
  isSubmitting,
  onOpenChange,
  onSubmit,
  strategy,
}: AgentWorkflowRunDialogProps) {
  const translate = useTranslations('pages.automation.workflowRun');
  const [topic, setTopic] = useState('');
  const [prompt, setPrompt] = useState('');
  const [referenceImage, setReferenceImage] = useState('');
  const [cta, setCta] = useState('');
  const [extraInputs, setExtraInputs] = useState<Record<string, string>>({});
  const [page, setPage] = useState(1);
  const untitled = useTranslations('ui.assetLabel')('untitled');
  const pager = useTranslations('pages.automation.workflows.library');
  // The picked image is kept as chosen, so a background refresh of the
  // library that no longer lists it never drops the workflow's reference.
  const [selectedImage, setSelectedImage] =
    useState<WorkflowIngredientSelection | null>(null);
  // The brand's library images are cached per viewer and brand, so reopening
  // the dialog lists them at once and refreshes them in the background.
  const libraryBrandId = strategy?.brandId ?? strategy?.brand?.id ?? null;
  useResetOnChange([isOpen, libraryBrandId, strategy?.id], () => {
    setPage(1);
    setSelectedImage(null);
  });
  // Use the Library overlay's shared grid with the original images endpoint.
  // Run inputs need the image URL too, and organization agents have no brand.
  const libraryQuery = useAuthedQuery({
    enabled: isOpen && Boolean(strategy),
    queryFn: (service, signal) =>
      service.findAllPage(
        {
          ...(libraryBrandId && { brandId: libraryBrandId }),
          limit: LIBRARY_IMAGE_LIMIT,
          page,
        },
        signal,
      ),
    queryKey: [
      'agent-workflow-run-library-images',
      libraryBrandId,
      { limit: LIBRARY_IMAGE_LIMIT, page },
    ],
    service: (token: string) => ImagesService.getInstance(token),
  });
  const loaded = useMemo(
    () => toLibraryImages(libraryQuery.data?.items, untitled),
    [libraryQuery.data, untitled],
  );
  const images = selectedImage
    ? [
        selectedImage,
        ...loaded.filter((image) => image.id !== selectedImage.id),
      ]
    : loaded;
  const pages = libraryQuery.data?.totalPages ?? page;

  // Each time the dialog opens on a strategy, or the binding changes while it
  // is open, the form is seeded again during render, strategy first.
  const [seededStrategy, setSeededStrategy] = useState<
    AgentWorkflowRunDialogProps['strategy'] | null
  >(null);
  const [seededBinding, setSeededBinding] = useState<
    AgentWorkflowRunDialogProps['binding'] | null
  >(null);
  const strategySeedKey = isOpen && strategy ? strategy : null;
  const bindingSeedKey = isOpen && binding ? binding : null;

  if (strategySeedKey !== seededStrategy) {
    setSeededStrategy(strategySeedKey);
    if (strategySeedKey) {
      setTopic(
        (Array.isArray(strategySeedKey.topics) && strategySeedKey.topics[0]) ||
          strategySeedKey.label ||
          '',
      );
      setPrompt(strategySeedKey.voice || '');
      setReferenceImage('');
      setCta('');

      setSelectedImage(null);
      setExtraInputs({});
    }
  }

  if (bindingSeedKey !== seededBinding) {
    setSeededBinding(bindingSeedKey);
    if (bindingSeedKey) {
      setExtraInputs(seedExtraInputsFromBinding(bindingSeedKey.inputs));
    }
  }

  const extraSlots = useMemo(
    () => listEditableExtraSlots(binding?.inputs),
    [binding?.inputs],
  );

  const formState = useMemo(
    () => ({
      cta,
      extraInputs,
      prompt,
      referenceImageUrl: referenceImage,
      selectedIngredient: selectedImage,
      topic,
    }),
    [
      cta,
      extraInputs,

      prompt,
      referenceImage,
      selectedImage,
      topic,
    ],
  );

  const unfilledRequired = useMemo(
    () => listUnfilledRequiredAfterForm(binding?.inputs, formState),
    [binding?.inputs, formState],
  );

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (unfilledRequired.length > 0) {
      return;
    }

    await onSubmit(buildAgentWorkflowRunInput(formState));
  }

  const missing = binding?.missingRequiredKeys ?? [];
  const workflowLabel =
    binding?.workflowLabel ||
    binding?.preferredWorkflowTemplateId ||
    translate('defaultWorkflow');
  const canSubmit =
    !isSubmitting && !isLoadingBinding && unfilledRequired.length === 0;

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Workflow className="size-4" />
            {translate('title')}
          </DialogTitle>
          <DialogDescription>
            {strategy
              ? `Fill prompt slots for ${strategy.label}, then run the bound deterministic workflow.`
              : 'Fill prompt slots and run the agent workflow.'}
          </DialogDescription>
        </DialogHeader>

        <Form className="min-h-0 flex-1" onSubmit={handleSubmit}>
          <DialogBody className="flex flex-col gap-4">
            <Alert size="sm" variant="note">
              {isLoadingBinding ? (
                <span>{translate('loading')}</span>
              ) : (
                <>
                  <span className="font-medium text-foreground">
                    {workflowLabel}
                  </span>
                  {binding?.templateDescription ? (
                    <p className="mt-1 text-foreground/50">
                      {binding.templateDescription}
                    </p>
                  ) : null}
                  {unfilledRequired.length > 0 ? (
                    <p className="mt-1 text-warning">
                      {translate('requiredMissing', {
                        slots: unfilledRequired.join(', '),
                      })}
                    </p>
                  ) : missing.length > 0 ? (
                    <p className="mt-1 text-foreground/50">
                      {translate('bindingPreview', {
                        slots: missing.join(', '),
                      })}
                    </p>
                  ) : (
                    <p className="mt-1 text-success">
                      {translate('requiredReady')}
                    </p>
                  )}
                </>
              )}
            </Alert>

            <Field
              htmlFor="agent-workflow-topic"
              label={translate('fields.topic')}
            >
              <Input
                value={topic}
                onChange={(event) => setTopic(event.target.value)}
                placeholder="What should this run be about?"
              />
            </Field>

            <Field
              htmlFor="agent-workflow-prompt"
              label={translate('fields.prompt')}
            >
              <Textarea
                value={prompt}
                onChange={(event) => setPrompt(event.target.value)}
                placeholder="Optional: override voice, angle, or full script"
                rows={4}
              />
            </Field>

            <Field label={translate('fields.referenceLibrary')}>
              {selectedImage && (
                <Button
                  size={ButtonSize.SM}
                  variant={ButtonVariant.GHOST}
                  onClick={() => setSelectedImage(null)}
                  label={translate('fields.noLibraryImage')}
                />
              )}
              {libraryQuery.isLoading && <p>{translate('fields.loading')}</p>}
              {libraryQuery.isError && (
                <Button
                  size={ButtonSize.SM}
                  variant={ButtonVariant.GHOST}
                  onClick={() => void libraryQuery.refetch()}
                  label={translate('fields.retry')}
                />
              )}
              {!libraryQuery.isLoading &&
                !libraryQuery.isError &&
                !images.length && (
                  <p className="text-sm text-muted-foreground">
                    {translate('fields.noImages')}
                  </p>
                )}
              {images.length > 0 && (
                <div className="max-h-80 overflow-y-auto" key={page}>
                  <LibraryGrid
                    ariaLabel={translate('fields.referenceLibrary')}
                    items={images.map((image) => ({
                      id: image.id,
                      title: image.label || untitled,
                      thumbnailUrl: image.url,
                      kind: translate('fields.image'),
                    }))}
                    selectedIds={
                      new Set(selectedImage ? [selectedImage.id] : [])
                    }
                    onSelect={(item) =>
                      setSelectedImage(
                        images.find((image) => image.id === item.id) ?? null,
                      )
                    }
                  />
                </div>
              )}
              {(page > 1 || pages > 1) && (
                <PaginationStepper
                  hasNext={page < pages}
                  hasPrevious={page > 1}
                  isDisabled={libraryQuery.isLoading}
                  nextLabel={pager('next')}
                  previousLabel={pager('previous')}
                  status={pager('pageStatus', { page, pages })}
                  onNext={() => setPage(page + 1)}
                  onPrevious={() => setPage(page - 1)}
                />
              )}
            </Field>
            <Field
              htmlFor="agent-workflow-asset"
              label={translate('fields.referenceUrl')}
            >
              <Input
                value={referenceImage}
                onChange={(event) => setReferenceImage(event.target.value)}
                placeholder="https://… if not using a library image"
                disabled={Boolean(selectedImage)}
              />
            </Field>

            <Field htmlFor="agent-workflow-cta" label={translate('fields.cta')}>
              <Input
                value={cta}
                onChange={(event) => setCta(event.target.value)}
                placeholder="Follow for more"
              />
            </Field>

            {extraSlots.length > 0 ? (
              <InsetSurface className="flex flex-col gap-3" density="compact">
                <p className="text-sm font-medium text-foreground">
                  {translate('fields.additionalSlots')}
                </p>
                {extraSlots.map((slot) => (
                  <Field
                    key={slot.key}
                    helpText={slot.description ?? undefined}
                    htmlFor={`agent-workflow-slot-${slot.key}`}
                    isRequired={slot.required}
                    label={slot.label || slot.key}
                  >
                    <Input
                      value={extraInputs[slot.key] ?? ''}
                      onChange={(event) =>
                        setExtraInputs((prev) => ({
                          ...prev,
                          [slot.key]: event.target.value,
                        }))
                      }
                      placeholder={slot.key}
                    />
                  </Field>
                ))}
              </InsetSurface>
            ) : null}

            {binding && binding.inputs.length > 0 ? (
              <InsetSurface
                className="flex max-h-28 flex-col gap-1 overflow-y-auto"
                density="compact"
              >
                <p className="text-xs font-medium text-foreground">
                  {translate('fields.slotPreview')}
                </p>
                <DefinitionList variant="properties">
                  {binding.inputs.map((input) => (
                    <DefinitionRow key={input.key}>
                      <DefinitionTerm variant="muted">
                        {input.label}
                        {input.required ? ' *' : ''}
                      </DefinitionTerm>
                      <DefinitionDetail
                        className="truncate text-right"
                        variant="compact"
                      >
                        {extraInputs[input.key]?.trim() ||
                          (input.filledValue != null && input.filledValue !== ''
                            ? String(input.filledValue)
                            : '—')}
                      </DefinitionDetail>
                    </DefinitionRow>
                  ))}
                </DefinitionList>
              </InsetSurface>
            ) : null}
          </DialogBody>
          <DialogFooter>
            <Button
              label="Cancel"
              type="button"
              size={ButtonSize.SM}
              variant={ButtonVariant.GHOST}
              onClick={() => onOpenChange(false)}
            />
            <Button
              label={isSubmitting ? 'Starting…' : 'Run workflow'}
              type="submit"
              size={ButtonSize.SM}
              variant={ButtonVariant.DEFAULT}
              disabled={!canSubmit}
            />
          </DialogFooter>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
