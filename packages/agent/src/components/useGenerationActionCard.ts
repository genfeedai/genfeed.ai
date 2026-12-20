import { findUiActionState } from '@genfeedai/agent/hooks/agent-chat-container.ui-actions';
import { useGenerationDraftQuote } from '@genfeedai/agent/hooks/use-generation-draft-quote';
import { useGenerationHdOffer } from '@genfeedai/agent/hooks/use-generation-hd-offer';
import { useGenerationModelChoice } from '@genfeedai/agent/hooks/use-generation-model-choice';
import { useSavedGenerationModel } from '@genfeedai/agent/hooks/use-saved-generation-model';
import type {
  AgentUiActionHandler,
  AgentUiActionOf,
} from '@genfeedai/agent/models/agent-chat.model';
import type { GenerationActionCardStatus } from '@genfeedai/agent/models/generation-action-card.model';
import type {
  AgentApiService,
  GenerationModel,
} from '@genfeedai/agent/services/agent-api.service';
import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import {
  isWorkObjectGenerationBlocked,
  useAgentWorkObjectGateStore,
} from '@genfeedai/agent/stores/agent-work-object-gate.store';
import { buildDefaultAgentGenerationSetupValues } from '@genfeedai/agent/utils/agent-generation-setup.util';
import { formatStructuredPrompt } from '@genfeedai/agent/utils/format-structured-prompt.util';
import {
  createGenerationCardState,
  generationCardReducer,
  getGenerationCardError,
} from '@genfeedai/agent/utils/generation-card-state.util';
import { readAgentGenerationPreference } from '@genfeedai/agent/utils/generation-model-choice.util';
import {
  buildAgentGenerationRequestBody,
  DEFAULT_AGENT_GENERATION_PRIORITY,
  getPromptCategoryForGenerationType,
} from '@genfeedai/agent/utils/generation-request';
import {
  getDefaultGenerationResolution,
  getGenerationBlockReason,
  getGenerationMaxOutputs,
  getGenerationResolutionOptions,
} from '@genfeedai/agent/utils/generation-run-settings.util';
import {
  didGenerationUseIdentity,
  resolveStudioHandoffIdentityFromSettings,
  resolveStudioHandoffType,
} from '@genfeedai/agent/utils/studio-handoff-identity.util';
import { useBrand } from '@genfeedai/contexts/user/brand-context/brand-context';
import {
  ModelCategory,
  type RouterPriority,
  toRouterPriority,
} from '@genfeedai/contracts';
import {
  APP_ROUTES,
  getModelMaxVideoReferences,
  hasEndFrame,
  hasInterpolation,
  hasVideoReferences,
  type ModelChoiceSelection,
  resolveGenerationChoice,
} from '@genfeedai/contracts/constants';
import { resolveGenerationModelControls } from '@helpers/generation-controls.helper';
import {
  resolveOrgAllowlistedModels,
  shouldOfferAutoModel,
} from '@helpers/model-allowlist.helper';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { useResetOnChange } from '@hooks/utils/use-reset-on-change/use-reset-on-change';
import {
  buildAgentGenerationSetupScope,
  setGenerationSetupField,
} from '@ui/dropdowns/generation-setup/generation-setup.store';
import { toModelChoiceSelection } from '@ui/dropdowns/model-selector/model-selector.utils';
import {
  type RefObject,
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react';

export type { GenerationActionCardStatus };

function isKnownInvalidModelVersionError(message: string): boolean {
  const normalized = message.toLowerCase();

  return (
    normalized.includes('status 422') &&
    (normalized.includes('invalid version') ||
      normalized.includes('version does not exist') ||
      normalized.includes('unprocessable entity'))
  );
}

function formatGenerationError(
  message: string,
  options: { isAutoMode: boolean },
): string {
  if (isKnownInvalidModelVersionError(message)) {
    const intro = options.isAutoMode
      ? 'The routed provider model is misconfigured or unavailable. Try another priority or choose a specific model.'
      : 'The selected model is misconfigured or unavailable. Choose another model or switch back to Auto.';

    return `${intro}\n\nOriginal error: ${message}`;
  }

  return message;
}

/** What one run renders with, whichever button started it. */
interface GenerationRun {
  choiceId: string;
  duration: number;
  isDraft: boolean;
  isFullRun?: boolean;
  modelKey: string;
  outputs: number;
  resolution: string | undefined;
}

interface UseGenerationActionCardParams {
  action: AgentUiActionOf<'generation_action_card'>;
  apiService: AgentApiService;
  onRegenerate?: () => void;
  onUiAction?: AgentUiActionHandler;
  /** #4670 — called with a ready-to-navigate Studio generate URL once the
   * handoff is created. */
  onOpenInStudio?: (studioUrl: string) => void;
}

export function useGenerationActionCard({
  action,
  apiService,
  onRegenerate: onRegenerateProp,
  onUiAction,
  onOpenInStudio,
}: UseGenerationActionCardParams) {
  const { brandId, organizationId, selectedBrand, settings, settingsLoading } =
    useBrand();
  const { activeHref } = useOrgUrl();
  const generationType = action.generationType ?? 'image';
  const initParams = action.generationParams;
  const activeThreadId = useAgentChatStore((s) => s.activeThreadId);
  const isReviewBlocked = useAgentWorkObjectGateStore((state) =>
    isWorkObjectGenerationBlocked(activeThreadId, state),
  );
  const setupScope = useMemo(
    () => buildAgentGenerationSetupScope(activeThreadId, generationType),
    [activeThreadId, generationType],
  );
  const setupDefaults = useMemo(
    () => buildDefaultAgentGenerationSetupValues(generationType),
    [generationType],
  );
  const initialPreference = readAgentGenerationPreference(
    setupScope,
    setupDefaults,
  );
  const preferredPriority = initialPreference.priority;
  const preferredOutputs = initialPreference.outputs;
  const actionPriority = toRouterPriority(initParams?.prioritize);

  const [prompt, setPrompt] = useState(() =>
    formatStructuredPrompt(initParams?.prompt ?? ''),
  );
  const [aspectRatio, setAspectRatio] = useState(
    initParams?.aspectRatio ?? '1:1',
  );
  const [duration, setDuration] = useState(initParams?.duration ?? 5);
  const [resolution, setResolution] = useState(initParams?.resolution ?? '');
  const [startFrameId, setStartFrameId] = useState<string | null>(
    generationType === 'video' ? (initParams?.references?.[0] ?? null) : null,
  );
  const [endFrameId, setEndFrameId] = useState<string | null>(
    initParams?.endFrame ?? null,
  );
  const [videoReferenceIds, setVideoReferenceIds] = useState<string[]>(
    initParams?.videoReferences ?? [],
  );
  const [referenceNotice, setReferenceNotice] = useState<string | null>(null);
  const [outputs, setOutputs] = useState(() => {
    const requested = preferredOutputs ?? initParams?.outputs;
    return typeof requested === 'number' &&
      Number.isFinite(requested) &&
      requested >= 1
      ? Math.min(8, Math.round(requested))
      : 1;
  });
  const [card, dispatchCard] = useReducer(
    generationCardReducer,
    action.data?.decision,
    createGenerationCardState,
  );
  const status: GenerationActionCardStatus = card.phase.status;
  const error = getGenerationCardError(card);
  const {
    clearModelChoice,
    modelChoice,
    modelChoiceFailure,
    pickModelChoice,
    setCardChoice,
  } = useGenerationModelChoice({
    apiService,
    generationType,
    isFollowingConversation:
      !card.isFullRun && (status === 'idle' || status === 'error'),
    requestedModel: initParams?.model,
  });
  const {
    hasStarted,
    isDeclining,
    isFullRun,
    isPilotCeilingReached,
    lastChoiceId,
    paidRejectedCount,
    pilotDurationSeconds,
    startedAt: generationStartedAt,
  } = card;
  const {
    harness: generationHarness,
    id: resultId,
    url: resultUrl,
  } = card.result;
  const [prioritize, setPrioritize] = useState<RouterPriority>(
    preferredPriority ?? actionPriority ?? DEFAULT_AGENT_GENERATION_PRIORITY,
  );
  const [models, setModels] = useState<GenerationModel[]>([]);
  const [modelsLoading, setModelsLoading] = useState(true);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const [modelsReloadToken, setModelsReloadToken] = useState(0);
  /** Ingredient IDs selected on the generation canvas as model references. */
  const [referenceIds, setReferenceIds] = useState<string[]>(
    generationType === 'image' ? (initParams?.references ?? []) : [],
  );
  // The generate or decline this card's source last ran, from the thread's
  // ui-action states — so a remount mid-run still shows it running, and its
  // settlement lands whether or not this instance started it.
  const uiActionStates = useAgentChatStore((s) =>
    activeThreadId ? s.uiActionStatesByThread[activeThreadId] : undefined,
  );
  const sourcePayload = useMemo(
    () => ({ sourceActionId: action.id }),
    [action.id],
  );
  const generateRun = findUiActionState(
    uiActionStates,
    'confirm_generate_media',
    sourcePayload,
  );
  const declineRun = findUiActionState(
    uiActionStates,
    'decline_generate_media',
    sourcePayload,
  );
  const isDeclineRunPending = declineRun?.status === 'pending';
  const setThreadUiBusy = useAgentChatStore((s) => s.setThreadUiBusy);
  const setComposerError = useAgentChatStore((s) => s.setError);
  const abortRef = useRef<AbortController | null>(null);
  const busyThreadIdRef = useRef<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const next = readAgentGenerationPreference(setupScope, setupDefaults);
    if (next.priority) {
      setPrioritize(next.priority);
    }
    if (typeof next.outputs === 'number') {
      setOutputs(next.outputs);
    }
  }, [setupScope, setupDefaults]);

  // Fetch models on mount.
  // A failure here used to write into the card's generation `error` slot and
  // leave `models` empty while `modelsLoading` flipped false — the picker then
  // rendered fully enabled with nothing in it, so clicking a model did nothing
  // and the card looked stuck on Auto. Track load failure separately so the
  // control can say so and offer a retry.
  // biome-ignore lint/correctness/useExhaustiveDependencies: modelsReloadToken intentionally re-fires the fetch after a manual retry
  useEffect(() => {
    const controller = new AbortController();
    setModelsLoading(true);
    setModelsError(null);
    apiService
      .getModels(
        {
          category:
            generationType === 'video'
              ? ModelCategory.VIDEO
              : ModelCategory.IMAGE,
          organizationId,
        },
        controller.signal,
      )
      .then((data) => {
        setModels(data);
        setModelsError(null);
      })
      .catch((loadError) => {
        if (controller.signal.aborted) {
          return;
        }
        const message =
          loadError instanceof Error
            ? loadError.message
            : 'Failed to load generation models';
        setModelsError(message);
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setModelsLoading(false);
        }
      });
    return () => controller.abort();
  }, [apiService, generationType, modelsReloadToken, organizationId]);

  const retryLoadModels = useCallback(
    () => setModelsReloadToken((token) => token + 1),
    [],
  );

  // use-effect-audit: ignore aborts the in-flight request and releases the thread busy flag on unmount
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (busyThreadIdRef.current) {
        setThreadUiBusy(busyThreadIdRef.current, false);
        busyThreadIdRef.current = null;
      }
    };
  }, [setThreadUiBusy]);

  const pickerLoading =
    modelsLoading || (Boolean(organizationId) && settingsLoading);

  const allowlistedModels = useMemo(
    () =>
      resolveOrgAllowlistedModels(models, {
        enabledModelIds: settings?.enabledModelIds,
        isSettingsReady: !settingsLoading,
        organizationId,
      }),
    [models, organizationId, settings?.enabledModelIds, settingsLoading],
  );

  // Filter models by generation type after the org allowlist.
  const filteredModels = useMemo(() => {
    const targetCategory =
      generationType === 'video' ? ModelCategory.VIDEO : ModelCategory.IMAGE;
    return allowlistedModels.filter((m) => m.category === targetCategory);
  }, [allowlistedModels, generationType]);

  const isAllowlistEmpty =
    Boolean(organizationId) &&
    !pickerLoading &&
    !modelsError &&
    !shouldOfferAutoModel(filteredModels);

  const hasImageInput =
    generationType === 'video'
      ? startFrameId !== null
      : referenceIds.length > 0;
  // A picked result runs on the model that serves it best right now.
  const choiceModelKey = resolveGenerationChoice(
    generationType,
    modelChoice.choiceId,
    filteredModels,
    { hasImageInput },
  )?.key;
  // Nobody chose a model: the card starts on the saved default, once known.
  const savedModel = useSavedGenerationModel({
    generationType,
    hasStartFrame: startFrameId !== null,
    isUnchosen: modelChoice.isUnchosen,
    models: filteredModels,
  });
  const modelKey =
    choiceModelKey ?? savedModel?.modelKey ?? modelChoice.modelKey;
  // Draft saved as the default is the Draft result too, not just its model.
  const choiceId =
    (choiceModelKey ? undefined : savedModel?.choiceId) ?? modelChoice.choiceId;
  const isAutoMode = modelChoice.isAutoMode && !modelKey;

  if (isAllowlistEmpty && (isAutoMode || modelKey)) {
    clearModelChoice();
  }

  if (
    !pickerLoading &&
    !isAutoMode &&
    modelKey &&
    !filteredModels.some((model) => model.key === modelKey)
  ) {
    clearModelChoice();
  }

  const selectedModel = useMemo(
    () => filteredModels.find((model) => model.key === modelKey) ?? null,
    [filteredModels, modelKey],
  );

  const modelSelection = useMemo(
    () =>
      toModelChoiceSelection({
        choiceId,
        hasImageInput,
        modelKey,
        models: filteredModels,
        type: generationType,
      }),
    [choiceId, filteredModels, generationType, hasImageInput, modelKey],
  );

  const modelControls = useMemo(
    () =>
      resolveGenerationModelControls(
        selectedModel,
        generationType,
        resolution || null,
      ),
    [generationType, resolution, selectedModel],
  );
  const {
    availableAspectRatios,
    defaultAspectRatio,
    defaultDuration,
    durationOptions,
    showDuration,
  } = modelControls;
  const supportsEndFrame =
    generationType === 'video' && !isAutoMode && hasEndFrame(modelKey);
  const supportsInterpolation = supportsEndFrame && hasInterpolation(modelKey);
  const supportsVideoReferences =
    generationType === 'video' && !isAutoMode && hasVideoReferences(modelKey);
  const maxVideoReferences = supportsVideoReferences
    ? getModelMaxVideoReferences(modelKey)
    : 0;
  const resolutionOptions = useMemo(
    () => getGenerationResolutionOptions(generationType, modelKey),
    [generationType, modelKey],
  );
  const maxOutputs = getGenerationMaxOutputs(selectedModel);

  // Reset invalid values when model changes
  if (
    !pickerLoading &&
    availableAspectRatios.length > 0 &&
    !availableAspectRatios.includes(aspectRatio) &&
    aspectRatio !== defaultAspectRatio
  ) {
    setAspectRatio(defaultAspectRatio);
  }

  const fallbackDuration = defaultDuration ?? durationOptions[0] ?? duration;
  if (
    showDuration &&
    !durationOptions.includes(duration) &&
    fallbackDuration !== duration
  ) {
    setDuration(fallbackDuration);
  }

  if (outputs > maxOutputs) {
    setOutputs(maxOutputs);
  }

  const fallbackResolution = getDefaultGenerationResolution(
    modelKey,
    resolutionOptions,
  );
  if (
    !resolutionOptions.some((option) => option.value === resolution) &&
    fallbackResolution !== resolution
  ) {
    setResolution(fallbackResolution);
  }

  // Settings the chosen model cannot use are cleared while rendering, like the
  // resolution above, so the stale pick never paints.
  const cleared: string[] = [];
  if (!supportsEndFrame && endFrameId) {
    setEndFrameId(null);
    cleared.push('End Frame');
  } else if (supportsInterpolation && !startFrameId && endFrameId) {
    setEndFrameId(null);
    cleared.push('End Frame');
  } else if (
    supportsEndFrame &&
    !supportsInterpolation &&
    startFrameId &&
    endFrameId
  ) {
    setEndFrameId(null);
    cleared.push('End Frame');
  }
  if (!supportsVideoReferences && videoReferenceIds.length > 0) {
    setVideoReferenceIds([]);
    cleared.push('Video Reference');
  } else if (
    supportsVideoReferences &&
    videoReferenceIds.length > maxVideoReferences
  ) {
    setVideoReferenceIds((current) => current.slice(0, maxVideoReferences));
    setReferenceNotice(
      `Video References limited to ${maxVideoReferences} for the selected model.`,
    );
  }
  if (cleared.length > 0) {
    setReferenceNotice(
      `${cleared.join(' and ')} cleared because the selected model does not support it.`,
    );
  }

  // use-effect-audit: ignore auto-resizes the textarea element to its content
  useEffect(() => {
    const el = textareaRef.current;
    if (el) {
      Object.assign(el.style, { height: 'auto' });
      Object.assign(el.style, { height: `${el.scrollHeight}px` });
    }
  }, []);

  // #4813 The quote carries every input the charge prices: the aspect ratio
  // resolves the executed dimensions for per-megapixel models.
  const fullEstimateInput = useMemo(
    () => ({
      aspectRatio,
      autoSelectModel: isAutoMode || undefined,
      brandId: brandId || undefined,
      category: generationType,
      duration: generationType === 'video' ? duration : undefined,
      modelKey: isAutoMode ? undefined : modelKey || undefined,
      outputs: generationType === 'image' ? outputs : undefined,
      prioritize,
      prompt: prompt.trim(),
      resolution: resolution || undefined,
    }),
    [
      aspectRatio,
      brandId,
      generationType,
      duration,
      isAutoMode,
      modelKey,
      outputs,
      prioritize,
      prompt,
      resolution,
    ],
  );
  const quoteScope = [
    referenceIds,
    startFrameId,
    endFrameId,
    videoReferenceIds,
    organizationId,
    brandId,
    activeThreadId,
  ];
  const {
    draftDuration,
    draftResolution,
    estimatedCredits,
    isDraftRun,
    isEstimateAvailable,
    isEstimatePending,
    resolvedModelKey,
    unavailableReason: estimateUnavailableReason,
  } = useGenerationDraftQuote({
    apiService,
    duration,
    fullEstimateInput,
    // Until the models load, a picked result or a saved default may still
    // replace Auto.
    isAutoMode: isAutoMode && !(modelChoice.isUnchosen && pickerLoading),
    // The Draft result is the cheap render already: no draft of a draft.
    isDraftAllowed:
      initParams?.isDraft !== false && modelSelection.choiceId !== 'draft',
    isFullRun,
    modelKey,
    models: filteredModels,
    quoteScope,
    resolution,
  });
  const hdOffer = useGenerationHdOffer({
    apiService,
    aspectRatio,
    duration,
    fullEstimateInput,
    generationType,
    hasImageInput,
    inputs: { endFrameId, startFrameId, videoReferenceIds },
    isDraftFinished:
      status === 'done' &&
      lastChoiceId === 'draft' &&
      modelSelection.choiceId === 'draft' &&
      !isReviewBlocked,
    models: filteredModels,
    outputs,
    quoteScope,
  });

  const canStartRun = useCallback(
    () =>
      !isWorkObjectGenerationBlocked(
        activeThreadId,
        useAgentWorkObjectGateStore.getState(),
      ) &&
      prompt.trim() !== '' &&
      status !== 'declined' &&
      status !== 'generating' &&
      !isDeclining &&
      !isDeclineRunPending &&
      !isAllowlistEmpty &&
      !isPilotCeilingReached,
    [
      activeThreadId,
      isAllowlistEmpty,
      isDeclineRunPending,
      isDeclining,
      isPilotCeilingReached,
      prompt,
      status,
    ],
  );

  const runGeneration = useCallback(
    async (run: GenerationRun) => {
      const requestDuration =
        generationType === 'video' ? run.duration : undefined;
      const requestOutputs =
        generationType === 'image' ? run.outputs : undefined;
      dispatchCard({
        choiceId: run.choiceId,
        isFullRun: run.isFullRun,
        pilotDurationSeconds: run.isDraft ? (requestDuration ?? null) : null,
        startedAt: Date.now(),
        type: 'generation_started',
      });
      // Dismiss the sticky composer error stack so it cannot cover this card's
      // Generate control while the user retries from the card itself.
      setComposerError(null);

      const controller = new AbortController();
      abortRef.current = controller;
      const requestThreadId = activeThreadId;
      busyThreadIdRef.current = requestThreadId;
      if (requestThreadId) {
        setThreadUiBusy(requestThreadId, true);
      }

      try {
        if (onUiAction) {
          const outcome = await onUiAction('confirm_generate_media', {
            ...(initParams?.requestedSkillSlugs?.length
              ? { requestedSkillSlugs: initParams.requestedSkillSlugs }
              : {}),
            ...(initParams?.harness !== undefined
              ? { harness: initParams.harness }
              : {}),
            aspectRatio,
            duration: requestDuration,
            endFrame: endFrameId ?? undefined,
            generationType,
            ...(run.isDraft ? { isDraft: true } : {}),
            model: run.modelKey,
            outputs: requestOutputs,
            prioritize,
            prompt: prompt.trim(),
            references:
              generationType === 'video' && startFrameId
                ? [startFrameId]
                : referenceIds.length > 0
                  ? referenceIds
                  : undefined,
            resolution: run.resolution,
            sourceActionId: action.id,
            videoReferences:
              videoReferenceIds.length > 0 ? videoReferenceIds : undefined,
          });
          // handleAgentUiAction returns false and writes the composer error
          // instead of throwing. Treating that as success marked the card Done
          // and hid Generate after a 401.
          if (outcome === false) {
            const composerError = useAgentChatStore.getState().error;
            throw new Error(
              composerError?.trim() ? composerError : 'Generation failed',
            );
          }
          // Accepted: the run generates server side, and its settlement (see
          // the effect on `generateRun`) moves the card on.
          if (outcome === 'pending') {
            return;
          }
          dispatchCard({ type: 'generation_succeeded' });
          return;
        }

        const promptDoc = await apiService.createPrompt(
          {
            category: getPromptCategoryForGenerationType(generationType),
            duration: requestDuration,
            isSkipEnhancement: true,
            model: run.modelKey,
            original: prompt.trim(),
            ratio: aspectRatio,
          },
          controller.signal,
        );

        const body = buildAgentGenerationRequestBody({
          aspectRatio,
          brandId: brandId || undefined,
          duration: requestDuration,
          endFrame: endFrameId ?? undefined,
          isDraft: run.isDraft,
          modelKey: run.modelKey,
          outputs: requestOutputs,
          prioritize,
          promptId: promptDoc.id,
          promptText: prompt.trim(),
          references:
            generationType === 'video' && startFrameId
              ? [startFrameId]
              : referenceIds.length > 0
                ? referenceIds
                : undefined,
          resolution: run.resolution,
          videoReferences:
            videoReferenceIds.length > 0 ? videoReferenceIds : undefined,
        });

        const result = await apiService.generateIngredient(
          generationType,
          {
            ...body,
            ...(initParams?.requestedSkillSlugs?.length
              ? { requestedSkillSlugs: initParams.requestedSkillSlugs }
              : {}),
            ...(initParams?.harness !== undefined
              ? { harness: initParams.harness }
              : {}),
          },
          controller.signal,
        );
        dispatchCard({
          result: {
            harness: result.generationHarness,
            id: result.id,
            url: result.url || null,
          },
          type: 'result_received',
        });
        if (!result.url) {
          throw new Error(
            'Generation completed without a renderable asset preview.',
          );
        }
        dispatchCard({ type: 'generation_succeeded' });
      } catch (err: unknown) {
        if (controller.signal.aborted) {
          dispatchCard({ type: 'generation_aborted' });
          return;
        }
        const rawMessage =
          err instanceof Error ? err.message : 'Generation failed';
        dispatchCard({
          message: formatGenerationError(rawMessage, { isAutoMode }),
          type: 'generation_failed',
        });
        // Keep Generate reachable — the sticky composer stack covers the card
        // when this error also lives there.
        setComposerError(null);
      } finally {
        abortRef.current = null;
        if (requestThreadId) {
          setThreadUiBusy(requestThreadId, false);
        }
        if (busyThreadIdRef.current === requestThreadId) {
          busyThreadIdRef.current = null;
        }
      }
    },
    [
      initParams,
      activeThreadId,
      action.id,
      brandId,
      prompt,
      isAutoMode,
      aspectRatio,
      endFrameId,
      generationType,
      apiService,
      prioritize,
      referenceIds,
      startFrameId,
      onUiAction,
      setComposerError,
      setThreadUiBusy,
      videoReferenceIds,
    ],
  );

  const handleGenerate = useCallback(async () => {
    if (!isEstimateAvailable || !resolvedModelKey || !canStartRun()) {
      return;
    }
    const blockReason =
      generationType === 'video'
        ? getGenerationBlockReason({
            endFrameId,
            modelKey,
            resolution,
            startFrameId,
            videoReferenceIds,
          })
        : null;
    if (blockReason) {
      dispatchCard({ message: blockReason, type: 'generation_blocked' });
      return;
    }
    await runGeneration({
      choiceId: modelSelection.choiceId,
      duration: draftDuration ?? duration,
      isDraft: isDraftRun,
      modelKey: resolvedModelKey,
      outputs,
      resolution: (isDraftRun ? draftResolution : resolution) || undefined,
    });
  }, [
    canStartRun,
    draftDuration,
    draftResolution,
    duration,
    endFrameId,
    generationType,
    isDraftRun,
    isEstimateAvailable,
    modelKey,
    modelSelection.choiceId,
    outputs,
    resolution,
    resolvedModelKey,
    runGeneration,
    startFrameId,
    videoReferenceIds,
  ]);

  const handleMakeHd = () => {
    if (!hdOffer || !canStartRun()) {
      return;
    }
    // The card takes the settings over, so a retry runs the same HD render.
    setCardChoice('hd');
    setDuration(hdOffer.duration);
    setOutputs(hdOffer.outputs);
    setResolution(hdOffer.resolution);
    void runGeneration({
      ...hdOffer,
      choiceId: 'hd',
      isDraft: false,
      isFullRun: true,
      resolution: hdOffer.resolution || undefined,
    });
  };

  const handleRetry = useCallback(async () => {
    if (isPilotCeilingReached) {
      return;
    }
    dispatchCard({ type: 'retry' });
    await handleGenerate();
  }, [handleGenerate, isPilotCeilingReached]);

  const handleAcceptPilot = useCallback(async () => {
    dispatchCard({ type: 'pilot_accepted' });
  }, []);

  const handleRejectPilot = useCallback(() => {
    dispatchCard({ type: 'pilot_rejected' });
  }, []);

  const generateRunId = generateRun?.runId;
  const generateRunStatus = generateRun?.status;
  const generateRunError = generateRun?.error;
  // biome-ignore lint/correctness/useExhaustiveDependencies: settles once per run transition; auto mode only formats the message
  useEffect(() => {
    if (!generateRunStatus) {
      return;
    }
    if (generateRunStatus === 'pending') {
      dispatchCard({ type: 'run_pending' });
      return;
    }
    if (generateRunStatus === 'completed') {
      dispatchCard({ type: 'generation_succeeded' });
      return;
    }
    dispatchCard({
      message: formatGenerationError(generateRunError ?? 'Generation failed', {
        isAutoMode,
      }),
      type: 'generation_failed',
    });
  }, [generateRunId, generateRunStatus, generateRunError]);

  const declineRunId = declineRun?.runId;
  const declineRunStatus = declineRun?.status;
  // A failed decline leaves the card as it was; the composer shows the error.
  // biome-ignore lint/correctness/useExhaustiveDependencies: settles once per run transition
  useEffect(() => {
    if (!declineRunStatus || declineRunStatus === 'pending') {
      return;
    }
    dispatchCard({
      isDeclined: declineRunStatus === 'completed',
      type: 'decline_finished',
    });
  }, [declineRunId, declineRunStatus]);
  const savedDecision = action.data?.decision;
  useResetOnChange([savedDecision], () => {
    if (savedDecision === 'declined' || savedDecision === 'approved') {
      dispatchCard({ decision: savedDecision, type: 'decision_restored' });
    }
  });
  // A decline the server accepted stays declining until its run settles.
  const isDeclineInFlight = isDeclining || isDeclineRunPending;
  const canDecline = Boolean(
    onUiAction &&
      activeThreadId &&
      status === 'idle' &&
      !hasStarted &&
      !isDeclineInFlight,
  );
  const handleDecline = useCallback(async () => {
    if (!canDecline || !onUiAction) return;
    dispatchCard({ type: 'decline_started' });
    let isDeclined = false;
    try {
      const outcome = await onUiAction('decline_generate_media', {
        sourceActionId: action.id,
      });
      if (outcome === false) throw new Error('Failed to decline generation.');
      isDeclined = outcome !== 'pending';
    } catch {
      setComposerError('Failed to decline generation. Try again.');
    } finally {
      dispatchCard({ isDeclined, type: 'decline_finished' });
    }
  }, [action.id, canDecline, onUiAction, setComposerError]);

  // #4670 Open in Studio: a concrete model is required — the resolved
  // org-scoped estimate model when the operator left Auto, or their explicit
  // pick. Neither being available (estimate still unavailable, no pick)
  // means there is nothing honest to hand off yet.
  const concreteModelKeyForHandoff = isAutoMode
    ? resolvedModelKey
    : modelKey || resolvedModelKey;
  const canOpenInStudio = Boolean(
    onOpenInStudio && prompt.trim() && concreteModelKeyForHandoff && brandId,
  );
  const usedIdentity = didGenerationUseIdentity({
    generationType,
    useIdentity: initParams?.useIdentity,
  });
  const identityHandoffFields = useMemo(
    () =>
      usedIdentity
        ? resolveStudioHandoffIdentityFromSettings({
            brandAgentConfig: selectedBrand?.agentConfig,
            organizationSettings: settings,
          })
        : {},
    [selectedBrand?.agentConfig, settings, usedIdentity],
  );

  const handleOpenInStudio = useCallback(async () => {
    if (
      !onOpenInStudio ||
      !concreteModelKeyForHandoff ||
      !prompt.trim() ||
      !brandId
    ) {
      return;
    }
    try {
      const { id } = await apiService.createStudioHandoff({
        ...(initParams?.requestedSkillSlugs?.length
          ? { requestedSkillSlugs: initParams.requestedSkillSlugs }
          : {}),
        ...(initParams?.harness !== undefined
          ? { harness: initParams.harness }
          : {}),
        aspectRatio,
        brandId,
        duration: generationType === 'video' ? duration : undefined,
        modelKey: concreteModelKeyForHandoff,
        outputs: generationType === 'image' ? outputs : undefined,
        prompt,
        references:
          generationType === 'image'
            ? referenceIds.length > 0
              ? referenceIds
              : undefined
            : startFrameId
              ? [startFrameId]
              : undefined,
        resolution: resolution || undefined,
        type: resolveStudioHandoffType({
          generationType,
          useIdentity: usedIdentity,
        }),
        ...(usedIdentity
          ? {
              useIdentity: true,
              ...identityHandoffFields,
            }
          : {}),
      });
      onOpenInStudio(
        activeHref(
          `${APP_ROUTES.STUDIO.PLAYGROUND}?handoff=${encodeURIComponent(id)}`,
        ),
      );
    } catch {
      setComposerError('Failed to open in Studio. Try again.');
    }
  }, [
    initParams,
    activeHref,
    apiService,
    aspectRatio,
    brandId,
    concreteModelKeyForHandoff,
    duration,
    generationType,
    identityHandoffFields,
    onOpenInStudio,
    outputs,
    prompt,
    referenceIds,
    resolution,
    setComposerError,
    startFrameId,
    usedIdentity,
  ]);

  const handleOpenInStudioVoid = useCallback(() => {
    void handleOpenInStudio();
  }, [handleOpenInStudio]);

  const handleRetryVoid = useCallback(() => {
    void handleRetry();
  }, [handleRetry]);

  const handleGenerateVoid = useCallback(() => {
    void handleGenerate();
  }, [handleGenerate]);

  const handleAcceptPilotVoid = useCallback(() => {
    void handleAcceptPilot();
  }, [handleAcceptPilot]);

  const handleStop = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const handleToggleReference = useCallback((assetId: string) => {
    setReferenceIds((current) =>
      current.includes(assetId)
        ? current.filter((id) => id !== assetId)
        : [...current, assetId],
    );
  }, []);

  const handleUseResultAsReference = useCallback(() => {
    if (!resultId) {
      return;
    }
    if (generationType === 'video') {
      if (!supportsVideoReferences) {
        setReferenceNotice(
          'The selected model accepts stills only and cannot use this video as a reference.',
        );
        return;
      }
      setVideoReferenceIds([resultId]);
      setReferenceNotice(null);
      dispatchCard({ type: 'result_used_as_input' });
      return;
    }
    setReferenceIds((current) =>
      current.includes(resultId) ? current : [...current, resultId],
    );
    // Return to idle so the user can re-generate with the result as input.
    dispatchCard({ type: 'result_used_as_input' });
  }, [generationType, resultId, supportsVideoReferences]);

  const handleModelChange = useCallback(
    (selection: ModelChoiceSelection) => {
      if (!selection.choiceId && !selection.modelKey) {
        setGenerationSetupField(
          setupScope,
          'prioritize',
          DEFAULT_AGENT_GENERATION_PRIORITY,
          setupDefaults,
        );
        setPrioritize(DEFAULT_AGENT_GENERATION_PRIORITY);
      }
      pickModelChoice(selection);
    },
    [pickModelChoice, setupScope, setupDefaults],
  );

  const handleAspectRatioChange = useCallback(
    (_name: string, value: string) => setAspectRatio(value),
    [],
  );

  const handleDurationChange = useCallback(
    (value: number) => setDuration(value),
    [],
  );

  const handleResolutionChange = useCallback((value: string) => {
    setResolution(value);
  }, []);

  const handleToggleStartFrame = useCallback(
    (assetId: string) => {
      setStartFrameId((current) => (current === assetId ? null : assetId));
      if (!supportsInterpolation) {
        setEndFrameId(null);
      }
      setReferenceNotice(null);
    },
    [supportsInterpolation],
  );

  const handleToggleEndFrame = useCallback(
    (assetId: string) => {
      if (supportsInterpolation && !startFrameId) {
        setReferenceNotice('Choose a Start Frame before the End Frame.');
        return;
      }
      setEndFrameId((current) => (current === assetId ? null : assetId));
      if (!supportsInterpolation) {
        setStartFrameId(null);
      }
      setReferenceNotice(null);
    },
    [startFrameId, supportsInterpolation],
  );

  const handleToggleVideoReference = useCallback(
    (assetId: string) => {
      if (videoReferenceIds.includes(assetId)) {
        setVideoReferenceIds((current) =>
          current.filter((id) => id !== assetId),
        );
        setReferenceNotice(null);
        return;
      }
      if (videoReferenceIds.length >= maxVideoReferences) {
        setReferenceNotice(
          `The selected model accepts at most ${maxVideoReferences} video references.`,
        );
        return;
      }
      setVideoReferenceIds((current) => [...current, assetId]);
      setReferenceNotice(null);
    },
    [maxVideoReferences, videoReferenceIds],
  );

  const handleOutputsChange = useCallback(
    (value: number) => {
      setOutputs(value);
      setGenerationSetupField(setupScope, 'outputs', value, setupDefaults);
    },
    [setupScope, setupDefaults],
  );

  return {
    generationType,
    prompt,
    setPrompt,
    aspectRatio,
    duration,
    endFrameId,
    outputs,
    maxOutputs,
    status,
    resultUrl,
    resultId,
    generationHarness,
    error,
    generationStartedAt,
    modelsLoading: pickerLoading,
    modelsError,
    isAllowlistEmpty,
    isReviewBlocked,
    retryLoadModels,
    filteredModels,
    hasImageInput,
    modelChoiceFailure,
    modelSelection,
    availableAspectRatios,
    showDuration,
    durationOptions,
    estimatedCredits,
    isEstimateAvailable,
    isEstimatePending,
    estimateUnavailableReason,
    resolvedModelKey,
    referenceIds,
    referenceNotice,
    resolution,
    resolutionOptions,
    startFrameId,
    supportsEndFrame,
    supportsInterpolation,
    supportsVideoReferences,
    textareaRef: textareaRef as RefObject<HTMLTextAreaElement | null>,
    onRegenerateProp,
    handleRetryVoid,
    handleGenerateVoid,
    handleMakeHd,
    hdOffer,
    handleAcceptPilotVoid,
    handleRejectPilot,
    handleDecline,
    canDecline,
    hasStarted,
    isDeclineInFlight,
    canOpenInStudio,
    handleOpenInStudioVoid,
    handleStop,
    isPilotCeilingReached,
    paidRejectedCount,
    pilotDurationSeconds,
    handleToggleReference,
    handleUseResultAsReference,
    handleModelChange,
    handleAspectRatioChange,
    handleDurationChange,
    handleResolutionChange,
    handleToggleEndFrame,
    handleToggleStartFrame,
    handleToggleVideoReference,
    handleOutputsChange,
    videoReferenceIds,
  };
}
