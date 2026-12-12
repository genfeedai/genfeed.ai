import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { ImagesService } from '@services/ingredients/images.service';
import InsetSurface from '@ui/display/inset-surface/InsetSurface';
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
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

const NONE_INGREDIENT = '__none__';
const LIBRARY_IMAGE_LIMIT = 40;
const EMPTY_LIBRARY_IMAGES: WorkflowIngredientSelection[] = [];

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
  fallbackId: string,
): string {
  for (const key of ['label', 'name', 'title', 'prompt'] as const) {
    const value = row[key];
    if (typeof value === 'string' && value.trim()) {
      return value.trim().slice(0, 80);
    }
  }
  return fallbackId.slice(0, 12);
}

function toLibraryImages(rows: unknown): WorkflowIngredientSelection[] {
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
        label: resolveIngredientLabel(record, id),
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
  const translate = useTranslations('common.automation.workflowRun');
  const [topic, setTopic] = useState('');
  const [prompt, setPrompt] = useState('');
  const [referenceImage, setReferenceImage] = useState('');
  const [cta, setCta] = useState('');
  const [extraInputs, setExtraInputs] = useState<Record<string, string>>({});
  const [selectedIngredientId, setSelectedIngredientId] =
    useState(NONE_INGREDIENT);
  // The picked image is kept as chosen, so a background refresh of the
  // library that no longer lists it never drops the workflow's reference.
  const [selectedImage, setSelectedImage] =
    useState<WorkflowIngredientSelection | null>(null);
  // The brand's library images are cached per viewer and brand, so reopening
  // the dialog lists them at once and refreshes them in the background.
  const libraryBrandId = strategy?.brandId ?? strategy?.brand?.id ?? null;
  const libraryQuery = useAuthedQuery<
    ImagesService,
    WorkflowIngredientSelection[]
  >({
    enabled: isOpen,
    queryFn: async (service, signal) => {
      const rows = await service.findAll(
        libraryBrandId
          ? { brandId: libraryBrandId, limit: LIBRARY_IMAGE_LIMIT }
          : { limit: LIBRARY_IMAGE_LIMIT },
        signal,
      );
      return toLibraryImages(rows);
    },
    queryKey: [
      'agent-workflow-run-library-images',
      libraryBrandId,
      { limit: LIBRARY_IMAGE_LIMIT },
    ],
    service: (token: string) => ImagesService.getInstance(token),
  });
  const loadedLibraryImages = libraryQuery.data ?? EMPTY_LIBRARY_IMAGES;
  const libraryImages = useMemo(
    () =>
      selectedImage &&
      !loadedLibraryImages.some((image) => image.id === selectedImage.id)
        ? [selectedImage, ...loadedLibraryImages]
        : loadedLibraryImages,
    [loadedLibraryImages, selectedImage],
  );

  function handleSelectIngredient(id: string) {
    setSelectedIngredientId(id);
    setSelectedImage(libraryImages.find((image) => image.id === id) ?? null);
  }
  const isLoadingLibrary = libraryQuery.isLoading;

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
      setSelectedIngredientId(NONE_INGREDIENT);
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
      selectedIngredient:
        selectedIngredientId === NONE_INGREDIENT
          ? null
          : (libraryImages.find((item) => item.id === selectedIngredientId) ??
            null),
      topic,
    }),
    [
      cta,
      extraInputs,
      libraryImages,
      prompt,
      referenceImage,
      selectedIngredientId,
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

            <Field
              helpText={
                libraryImages.length === 0 && !isLoadingLibrary
                  ? translate('fields.noImages')
                  : undefined
              }
              htmlFor="agent-workflow-library"
              label={translate('fields.referenceLibrary')}
            >
              <Select
                value={selectedIngredientId}
                onValueChange={handleSelectIngredient}
              >
                <SelectTrigger id="agent-workflow-library">
                  <SelectValue
                    placeholder={
                      isLoadingLibrary
                        ? 'Loading library…'
                        : 'Pick a brand library image'
                    }
                  />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE_INGREDIENT}>
                    {translate('fields.noLibraryImage')}
                  </SelectItem>
                  {libraryImages.map((image) => (
                    <SelectItem key={image.id} value={image.id}>
                      {image.label || image.id}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>

            <Field
              htmlFor="agent-workflow-asset"
              label={translate('fields.referenceUrl')}
            >
              <Input
                value={referenceImage}
                onChange={(event) => setReferenceImage(event.target.value)}
                placeholder="https://… if not using a library image"
                disabled={selectedIngredientId !== NONE_INGREDIENT}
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
