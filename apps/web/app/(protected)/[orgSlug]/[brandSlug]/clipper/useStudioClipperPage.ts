import { useBrand } from '@contexts/user/brand-context/brand-context';
import { GenerationType } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import {
  type ClipProcessingFlow,
  type ClipperDraftSourceKind,
  type ClipperProjectReadResponse,
  type IBrand,
  type IOrganizationSetting,
  isClipperResultMode,
} from '@genfeedai/contracts/interfaces';
import { useAuthIdentity } from '@genfeedai/hooks/auth/use-auth-identity/use-auth-identity';
import { readString } from '@genfeedai/utils/data/extract.util';
import { resolveAuthToken } from '@helpers/auth/auth.helper';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { useDocumentVisibility } from '@hooks/ui/use-document-visibility/use-document-visibility';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ANALYTICS_EVENTS, captureAnalyticsEvent } from '@/lib/analytics';
import type {
  AvatarProvider,
  ClipperAvatarQualityChoice,
  ClipperDraftSaveState,
  ClipperResultMode,
  ClipperStep,
  IHighlight,
  ProjectState,
  StudioClipperIdentityContext,
  StudioClipperIdentityDefaults,
  StudioClipperIdentityField,
} from '@/props/studio/clipper.props';
import type {
  QueuedClipperDraftSave,
  SaveClipperDraftPayload,
} from '@/props/studio/clipper-api.props';
import { ClipperApiService } from './services/clipper-api.service';
import { buildGenerateClipsPayload } from './utils/build-generate-clips-payload';

/** Debounce for new-project form autosave; a save lands well inside 2 s. */
export const CLIPPER_DRAFT_AUTOSAVE_DELAY_MS = 800;

const TERMINAL_PROJECT_STATUSES = new Set([
  'completed',
  'failed',
  'partially-completed',
]);

function isHeygenProvider(provider?: string | null): boolean {
  return provider?.toLowerCase() === 'heygen';
}

function resolveHeygenVoiceRef(
  ref:
    | NonNullable<IBrand['agentConfig']>['defaultVoiceRef']
    | IOrganizationSetting['defaultVoiceRef']
    | undefined,
): string | undefined {
  if (
    ref?.source !== 'catalog' ||
    !isHeygenProvider(ref.provider) ||
    !ref.externalVoiceId
  ) {
    return undefined;
  }

  return readString(ref.externalVoiceId);
}

/**
 * Mirrors the API's legacy voice fallback (`defaultVoiceProvider` +
 * `defaultVoiceId`) so a brand configured that way is not blocked locally
 * before the server resolver ever runs.
 */
function resolveHeygenVoiceFallback(
  provider?: string | null,
  voiceId?: string | null,
): string | undefined {
  return isHeygenProvider(provider) ? readString(voiceId) : undefined;
}

export function resolveStudioClipperIdentityDefaults({
  selectedBrand,
  settings,
}: StudioClipperIdentityContext): StudioClipperIdentityDefaults {
  const brandConfig = selectedBrand?.agentConfig;
  const brandAvatarId =
    readString(brandConfig?.defaultAvatarRef?.lookId) ??
    readString(brandConfig?.heygenAvatarId);
  const organizationAvatarId = readString(settings?.defaultAvatarRef?.lookId);
  const brandVoiceId =
    readString(brandConfig?.heygenVoiceId) ??
    resolveHeygenVoiceRef(brandConfig?.defaultVoiceRef) ??
    resolveHeygenVoiceFallback(
      brandConfig?.defaultVoiceProvider,
      brandConfig?.defaultVoiceId,
    );
  const organizationVoiceId =
    resolveHeygenVoiceRef(settings?.defaultVoiceRef) ??
    resolveHeygenVoiceFallback(
      settings?.defaultVoiceProvider,
      settings?.defaultVoiceId,
    );
  const avatarId = brandAvatarId ?? organizationAvatarId;
  const voiceId = brandVoiceId ?? organizationVoiceId;
  const missing: StudioClipperIdentityField[] = [];

  if (!avatarId) {
    missing.push('avatar');
  }

  if (!voiceId) {
    missing.push('voice');
  }

  return {
    avatarId,
    avatarProvider: 'heygen',
    isComplete: missing.length === 0,
    missing,
    source:
      brandAvatarId || brandVoiceId
        ? 'brand'
        : organizationAvatarId || organizationVoiceId
          ? 'organization'
          : 'missing',
    voiceId,
  };
}

export function resolveQuickAvatarIdentity({
  avatarId,
  avatarProvider,
  identityDefaults,
  voiceId,
}: {
  avatarId: string;
  avatarProvider: AvatarProvider;
  identityDefaults: StudioClipperIdentityDefaults;
  voiceId: string;
}): { avatarId?: string; voiceId?: string } {
  const usesIdentityDefaults =
    avatarProvider === identityDefaults.avatarProvider;

  return {
    avatarId:
      avatarId ||
      (usesIdentityDefaults ? identityDefaults.avatarId : undefined),
    voiceId:
      voiceId || (usesIdentityDefaults ? identityDefaults.voiceId : undefined),
  };
}

export function resolveAvatarProviderSelection({
  avatarProvider,
  identityDefaults,
  provider,
}: {
  avatarProvider: AvatarProvider;
  identityDefaults: StudioClipperIdentityDefaults;
  provider: AvatarProvider;
}): { avatarId: string; voiceId: string } | null {
  if (provider === avatarProvider) {
    return null;
  }

  return provider === identityDefaults.avatarProvider
    ? {
        avatarId: identityDefaults.avatarId ?? '',
        voiceId: identityDefaults.voiceId ?? '',
      }
    : { avatarId: '', voiceId: '' };
}

const PROGRESS_STATUSES = new Set([
  'captioning',
  'clipping',
  'completed',
  'failed',
  'generating',
  'partially-completed',
]);

export function resolveClipperStepFromStatus(status?: string): ClipperStep {
  if (status === 'draft') {
    return 'input';
  }

  if (status && PROGRESS_STATUSES.has(status)) {
    return 'progress';
  }

  return 'review';
}

export function useStudioClipperPage(options?: { projectId?: string }) {
  const projectIdFromRoute = options?.projectId;
  const { getToken, orgId, userId } = useAuthIdentity();
  const { selectedBrand, settings } = useBrand();
  const router = useRouter();
  const { href } = useOrgUrl();

  // Session refreshes replace getToken. Recreating the client would rehydrate
  // the project and overwrite the reviewer's unsaved edits.
  const auth = useRef({ getToken, orgId, userId });
  // use-effect-audit: ignore keeps the API client on the latest token reader
  useEffect(() => {
    auth.current = { getToken, orgId, userId };
  }, [getToken, orgId, userId]);

  const clipsService = useMemo(
    () =>
      new ClipperApiService(async () => {
        const current = auth.current;
        if (current.orgId !== orgId || current.userId !== userId) {
          throw new DOMException('Clipper account changed', 'AbortError');
        }
        return (await resolveAuthToken(current.getToken)) ?? '';
      }),
    [orgId, userId],
  );

  const goToProject = useCallback(
    (projectId: string) => {
      router.push(href(`${APP_ROUTES.STUDIO.CLIPPER}/${projectId}`));
    },
    [href, router],
  );

  // Step tracking
  const [step, setStep] = useState<ClipperStep>(
    projectIdFromRoute ? 'review' : 'input',
  );

  // Form state
  const [youtubeUrl, setYoutubeUrl] = useState('');
  const [sourceKind, setSourceKind] =
    useState<ClipperDraftSourceKind>('youtube');
  const [sourceFile, setSourceFileState] = useState<File | null>(null);
  // An upload draft restores only the filename; the file must be re-picked.
  const [draftFilename, setDraftFilename] = useState<string | undefined>();
  const [draftSaveState, setDraftSaveState] =
    useState<ClipperDraftSaveState>('idle');
  const lastSavedDraftRef = useRef<string | null>(null);
  const queuedDraftSaveRef = useRef<QueuedClipperDraftSave | null>(null);
  const draftSaveInFlightRef = useRef<Promise<void> | null>(null);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [avatarId, setAvatarId] = useState('');
  const [voiceId, setVoiceId] = useState('');
  const [avatarProvider, setAvatarProvider] =
    useState<AvatarProvider>('heygen');
  const [generationMode, setGenerationMode] =
    useState<ClipperResultMode>('avatar');
  const [maxClips, setMaxClips] = useState(10);
  const [minViralityScore, setMinViralityScore] = useState(50);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isHydrating, setIsHydrating] = useState(Boolean(projectIdFromRoute));
  const [error, setError] = useState<string | null>(null);

  const [project, setProject] = useState<ProjectState | null>(null);
  const [pendingReferenceFrameId, setPendingReferenceFrameId] = useState<
    string | null
  >(null);
  const [failedReferenceFrameId, setFailedReferenceFrameId] = useState<
    string | null
  >(null);
  const [referenceFrameError, setReferenceFrameError] = useState<string | null>(
    null,
  );

  // Highlight selection state (maps highlight id -> highlight with edits)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [editedHighlights, setEditedHighlights] = useState<IHighlight[]>([]);

  const analysisPollTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const clipsPollTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  // Guards against re-emitting a completion event when the poll effect re-runs
  // (e.g. tab visibility toggles) after a project already reached a terminal state.
  const clipCompletionReportedRef = useRef<string | null>(null);
  const isDocumentVisible = useDocumentVisibility();
  const identityDefaults = useMemo(
    () => resolveStudioClipperIdentityDefaults({ selectedBrand, settings }),
    [selectedBrand, settings],
  );

  const selectAvatarProvider = useCallback(
    (provider: AvatarProvider) => {
      const selection = resolveAvatarProviderSelection({
        avatarProvider,
        identityDefaults,
        provider,
      });
      if (!selection) {
        return;
      }

      setAvatarProvider(provider);
      setAvatarId(selection.avatarId);
      setVoiceId(selection.voiceId);
    },
    [avatarProvider, identityDefaults],
  );
  // use-effect-audit: ignore fills the avatar and voice from the brand's saved identity defaults
  useEffect(() => {
    if (
      avatarProvider === identityDefaults.avatarProvider &&
      identityDefaults.avatarId &&
      !avatarId
    ) {
      setAvatarId(identityDefaults.avatarId);
      setAvatarProvider(identityDefaults.avatarProvider);
    }

    if (
      avatarProvider === identityDefaults.avatarProvider &&
      identityDefaults.voiceId &&
      !voiceId
    ) {
      setVoiceId(identityDefaults.voiceId);
    }
  }, [
    avatarId,
    avatarProvider,
    identityDefaults.avatarId,
    identityDefaults.avatarProvider,
    identityDefaults.voiceId,
    voiceId,
  ]);
  // use-effect-audit: ignore loads the saved project named in the route, aborting on cleanup
  useEffect(() => {
    if (!projectIdFromRoute) {
      setIsHydrating(false);
      return;
    }

    const abortController = new AbortController();
    let cancelled = false;
    setIsHydrating(true);

    void (async () => {
      const [data, hookApproval] = await Promise.all([
        clipsService.getProject(projectIdFromRoute, abortController.signal),
        clipsService.getHookApproval(
          projectIdFromRoute,
          abortController.signal,
        ),
      ]);
      const highlightsResponse =
        data.status === 'analyzed'
          ? await clipsService.getHighlights(
              projectIdFromRoute,
              abortController.signal,
            )
          : null;
      return [data, hookApproval, highlightsResponse] as const;
    })()
      .then(([data, hookApproval, highlightsResponse]) => {
        if (cancelled) {
          return;
        }

        const status = data.status ?? 'pending';
        const mode = isClipperResultMode(data.settings?.mode)
          ? data.settings.mode
          : 'avatar';
        const highlights = highlightsResponse?.highlights ?? [];

        if (status === 'draft') {
          const restored: SaveClipperDraftPayload = {
            filename: data.draft?.filename,
            maxClips: data.settings?.maxClips ?? 10,
            minViralityScore: data.settings?.minViralityScore ?? 50,
            mode,
            sourceKind:
              data.draft?.sourceKind === 'upload' ? 'upload' : 'youtube',
            youtubeUrl: data.draft?.youtubeUrl ?? '',
          };
          lastSavedDraftRef.current = JSON.stringify(restored);
          setDraftFilename(restored.filename);
          setGenerationMode(restored.mode);
          setMaxClips(restored.maxClips);
          setMinViralityScore(restored.minViralityScore);
          setSourceKind(restored.sourceKind);
          setYoutubeUrl(restored.youtubeUrl);
          setProject({
            clips: [],
            highlights: [],
            mode,
            projectId: projectIdFromRoute,
            name: data.name,
            sourceVideoUrl: data.sourceVideoUrl ?? restored.youtubeUrl,
            transcriptText: data.transcriptText,
            source: data.source,
            status,
          });
          setStep('input');
          setError(null);
          return;
        }

        setProject({
          clips: [],
          error: data.error,
          highlights,
          hookApproval,
          mode,
          projectId: projectIdFromRoute,
          name: data.name,
          sourceVideoUrl: data.sourceVideoUrl,
          transcriptText: data.transcriptText,
          referenceFrames: data.referenceFrames,
          source: data.source,
          status,
        });
        setEditedHighlights(highlights);
        setSelectedIds(new Set(highlights.map((highlight) => highlight.id)));
        setGenerationMode(mode);
        setStep(resolveClipperStepFromStatus(status));
        setError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) {
          return;
        }

        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }

        setError(
          err instanceof Error ? err.message : 'Could not load this project.',
        );
      })
      .finally(() => {
        if (!cancelled) {
          setIsHydrating(false);
        }
      });

    return () => {
      cancelled = true;
      abortController.abort();
    };
  }, [clipsService, projectIdFromRoute]);

  const setSourceFile = useCallback((file: File | null) => {
    setSourceFileState(file);
    setUploadProgress(0);
    if (file) {
      setDraftFilename(file.name);
    }
    if (file?.type.startsWith('audio/')) {
      setGenerationMode('avatar');
    }
  }, []);

  const draftProjectId =
    project?.status === 'draft' ? project.projectId : undefined;

  const draftPayload = useMemo<SaveClipperDraftPayload>(
    () => ({
      filename: draftFilename,
      maxClips,
      minViralityScore,
      mode: generationMode,
      sourceKind,
      youtubeUrl,
    }),
    [
      draftFilename,
      generationMode,
      maxClips,
      minViralityScore,
      sourceKind,
      youtubeUrl,
    ],
  );

  // Draft autosave
  // Saves run one at a time and are never aborted: an aborted request can
  // still land on the server. After each save the latest form state is
  // compared with what was confirmed saved, so a change made while a save
  // was in flight (including reverting to an earlier value) is saved next.
  const flushDraftSaves = useCallback(() => {
    if (draftSaveInFlightRef.current) {
      return;
    }

    draftSaveInFlightRef.current = (async () => {
      let queued = queuedDraftSaveRef.current;
      while (queued && queued.snapshot !== lastSavedDraftRef.current) {
        setDraftSaveState('saving');
        try {
          await clipsService.saveDraft(queued.projectId, queued.payload);
          lastSavedDraftRef.current = queued.snapshot;
        } catch {
          setDraftSaveState('error');
          return;
        }
        queued = queuedDraftSaveRef.current;
      }
      if (queued) {
        setDraftSaveState('saved');
      }
    })().finally(() => {
      draftSaveInFlightRef.current = null;
    });
  }, [clipsService]);
  // use-effect-audit: ignore debounces the input draft save on a timer outside React
  useEffect(() => {
    if (!draftProjectId || step !== 'input' || isSubmitting) {
      queuedDraftSaveRef.current = null;
      return;
    }

    const snapshot = JSON.stringify(draftPayload);
    queuedDraftSaveRef.current = {
      payload: draftPayload,
      projectId: draftProjectId,
      snapshot,
    };
    if (snapshot === lastSavedDraftRef.current) {
      return;
    }

    const timeout = setTimeout(
      flushDraftSaves,
      CLIPPER_DRAFT_AUTOSAVE_DELAY_MS,
    );
    return () => {
      clearTimeout(timeout);
    };
  }, [draftPayload, draftProjectId, flushDraftSaves, isSubmitting, step]);

  /**
   * A started draft keeps its id, so the page shows the run in place; a
   * project with a new id opens on its own route, which hydrates it.
   */
  const showStartedProject = useCallback(
    (started: ProjectState, nextStep: ClipperStep) => {
      if (started.projectId !== projectIdFromRoute) {
        goToProject(started.projectId);
        return;
      }

      setProject(started);
      setSelectedIds(new Set());
      setEditedHighlights([]);
      setStep(nextStep);
    },
    [goToProject, projectIdFromRoute],
  );

  const startUploadedSource = useCallback(
    async (flow: ClipProcessingFlow) => {
      if (!sourceFile) {
        throw new Error('Choose an audio or video file.');
      }

      const { avatarId: quickAvatarId, voiceId: quickVoiceId } =
        resolveQuickAvatarIdentity({
          avatarId,
          avatarProvider,
          identityDefaults,
          voiceId,
        });

      if (
        flow === 'quick' &&
        generationMode === 'avatar' &&
        (!quickAvatarId || !quickVoiceId)
      ) {
        throw new Error(
          'Saved HeyGen avatar and voice defaults are required for one-click generation. Review highlights first to enter IDs manually.',
        );
      }

      const prepared = await clipsService.prepareUpload({
        ...(generationMode === 'avatar'
          ? {
              avatarId: quickAvatarId,
              avatarProvider,
              voiceId: quickVoiceId,
            }
          : {}),
        brandId: selectedBrand?.id,
        contentType: sourceFile.type || 'video/mp4',
        draftProjectId,
        filename: sourceFile.name,
        flow,
        language: 'en',
        maxClips,
        minViralityScore,
        mode: generationMode,
        sizeBytes: sourceFile.size,
      });

      try {
        await clipsService.uploadSource(
          prepared.uploadUrl,
          sourceFile,
          setUploadProgress,
        );
      } catch (uploadError: unknown) {
        // Nothing reached storage, so the project prepared for it would sit as
        // pending forever. A draft stays: the form can retry against it.
        if (prepared.projectId !== draftProjectId) {
          await clipsService
            .updateProject(prepared.projectId, { isDeleted: true })
            .catch(() => undefined);
        }
        throw uploadError;
      }
      const started = await clipsService.finalizeUpload(
        prepared.projectId,
        prepared.ingredientId,
      );

      if (flow === 'review') {
        showStartedProject(
          {
            clips: [],
            highlights: [],
            mode: generationMode,
            projectId: prepared.projectId,
            status: started.status,
          },
          'review',
        );
        return;
      }

      const persistedProject = await clipsService.getProject(
        prepared.projectId,
      );

      setProject({
        clips: [],
        estimatedClips: started.estimatedClips,
        highlights: [],
        mode: generationMode,
        projectId: prepared.projectId,
        source: persistedProject.source,
        name: persistedProject.name,
        sourceVideoUrl: persistedProject.sourceVideoUrl,
        transcriptText: persistedProject.transcriptText,
        status: started.status,
      });
      setSelectedIds(new Set());
      setEditedHighlights([]);
      setStep('progress');
      if (prepared.projectId !== projectIdFromRoute) {
        goToProject(prepared.projectId);
      }
    },
    [
      avatarId,
      avatarProvider,
      clipsService,
      draftProjectId,
      generationMode,
      goToProject,
      identityDefaults,
      maxClips,
      minViralityScore,
      projectIdFromRoute,
      selectedBrand?.id,
      showStartedProject,
      sourceFile,
      voiceId,
    ],
  );

  // Step 1: Analyze
  const handleAnalyze = useCallback(async () => {
    if (sourceKind === 'youtube' && !youtubeUrl) {
      setError('YouTube URL is required.');
      return;
    }
    if (sourceKind === 'upload' && !sourceFile) {
      setError('Choose an audio or video file.');
      return;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      if (sourceKind === 'upload') {
        await startUploadedSource('review');
        return;
      }
      const data = await clipsService.analyzeVideo({
        brandId: selectedBrand?.id,
        draftProjectId,
        language: 'en',
        maxClips,
        minViralityScore,
        youtubeUrl,
      });

      showStartedProject(
        {
          clips: [],
          highlights: [],
          mode: generationMode,
          projectId: data.projectId,
          status: 'analyzing',
        },
        'review',
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
    } finally {
      setIsSubmitting(false);
    }
  }, [
    youtubeUrl,
    sourceFile,
    sourceKind,
    selectedBrand?.id,
    maxClips,
    minViralityScore,
    clipsService,
    draftProjectId,
    generationMode,
    showStartedProject,
    startUploadedSource,
  ]);

  // Step 1: One-click YouTube clip factory
  const handleStartFromYoutube = useCallback(async () => {
    if (sourceKind === 'youtube' && !youtubeUrl) {
      setError('YouTube URL is required.');
      return;
    }
    if (sourceKind === 'upload' && !sourceFile) {
      setError('Choose an audio or video file.');
      return;
    }

    const { avatarId: quickAvatarId, voiceId: quickVoiceId } =
      resolveQuickAvatarIdentity({
        avatarId,
        avatarProvider,
        identityDefaults,
        voiceId,
      });

    if (generationMode === 'avatar' && (!quickAvatarId || !quickVoiceId)) {
      setError(
        'Saved HeyGen avatar and voice defaults are required for one-click generation. Review highlights first to enter IDs manually.',
      );
      return;
    }

    setIsSubmitting(true);
    setError(null);
    clipCompletionReportedRef.current = null;
    captureAnalyticsEvent(ANALYTICS_EVENTS.GENERATION_STARTED, {
      clipFlow: 'quick',
      clipperMode: generationMode,
      clipperSourceKind: sourceKind,
      generationType: GenerationType.CLIP,
    });

    try {
      if (sourceKind === 'upload') {
        await startUploadedSource('quick');
        return;
      }
      const data = await clipsService.createFromYoutube({
        ...(generationMode === 'avatar'
          ? {
              avatarId: quickAvatarId,
              avatarProvider,
              voiceId: quickVoiceId,
            }
          : {}),
        brandId: selectedBrand?.id,
        draftProjectId,
        language: 'en',
        maxClips,
        minViralityScore,
        mode: generationMode,
        youtubeUrl,
      });

      if (generationMode === 'avatar') {
        setAvatarId(quickAvatarId ?? '');
        setVoiceId(quickVoiceId ?? '');
      }
      setProject({
        clips: [],
        estimatedClips: data.estimatedClips,
        highlights: [],
        mode: generationMode,
        projectId: data.projectId,
        status: data.status ?? 'processing',
      });
      setSelectedIds(new Set());
      setEditedHighlights([]);
      setStep('progress');
      if (data.projectId !== projectIdFromRoute) {
        goToProject(data.projectId);
      }
    } catch (err: unknown) {
      captureAnalyticsEvent(ANALYTICS_EVENTS.GENERATION_COMPLETED, {
        clipFlow: 'quick',
        clipperMode: generationMode,
        clipperSourceKind: sourceKind,
        generationType: GenerationType.CLIP,
        outcome: 'failure',
      });
      setError(err instanceof Error ? err.message : 'Something went wrong');
    } finally {
      setIsSubmitting(false);
    }
  }, [
    youtubeUrl,
    sourceFile,
    sourceKind,
    avatarId,
    voiceId,
    identityDefaults,
    selectedBrand?.id,
    generationMode,
    avatarProvider,
    maxClips,
    minViralityScore,
    clipsService,
    draftProjectId,
    goToProject,
    projectIdFromRoute,
    startUploadedSource,
  ]);

  // use-effect-audit: ignore polls analysis completion on a timer and aborts on cleanup
  useEffect(() => {
    if (step !== 'review' || !project?.projectId) return;
    if (project.status === 'failed') return;
    if (project.status === 'analyzed' && project.highlights.length > 0) return;
    if (!isDocumentVisible) return;

    let cancelled = false;
    const abortController = new AbortController();
    const clearPendingPoll = () => {
      if (analysisPollTimeoutRef.current) {
        clearTimeout(analysisPollTimeoutRef.current);
        analysisPollTimeoutRef.current = null;
      }
    };

    const scheduleNextPoll = () => {
      clearPendingPoll();

      if (cancelled) {
        return;
      }

      analysisPollTimeoutRef.current = setTimeout(() => {
        void pollAnalysis();
      }, 2_000);
    };

    const pollAnalysis = async () => {
      try {
        const data = await clipsService.getHighlights(
          project.projectId,
          abortController.signal,
        );
        const projectData = await clipsService
          .getProject(project.projectId, abortController.signal)
          .catch((): ClipperProjectReadResponse => ({}));

        if (cancelled) {
          return;
        }

        if (data.status === 'analyzed') {
          const highlights: IHighlight[] = data.highlights ?? [];
          setProject((prev) =>
            prev
              ? {
                  ...prev,
                  name: projectData.name ?? prev.name,
                  sourceVideoUrl:
                    projectData.sourceVideoUrl ?? prev.sourceVideoUrl,
                  transcriptText:
                    projectData.transcriptText ?? prev.transcriptText,
                  source: projectData.source ?? prev.source,
                  highlights,
                  referenceFrames:
                    projectData.referenceFrames ?? prev.referenceFrames,
                  status: 'analyzed',
                }
              : prev,
          );
          setEditedHighlights(highlights);
          setSelectedIds(new Set(highlights.map((h: IHighlight) => h.id)));
          clearPendingPoll();
        } else if (data.status === 'failed') {
          setProject((prev) =>
            prev
              ? {
                  ...prev,
                  name: projectData.name ?? prev.name,
                  sourceVideoUrl:
                    projectData.sourceVideoUrl ?? prev.sourceVideoUrl,
                  transcriptText:
                    projectData.transcriptText ?? prev.transcriptText,
                  source: projectData.source ?? prev.source,
                  error: projectData.error ?? prev.error,
                  status: 'failed',
                }
              : prev,
          );
          clearPendingPoll();
        } else {
          setProject((prev) =>
            prev
              ? {
                  ...prev,
                  name: projectData.name ?? prev.name,
                  sourceVideoUrl:
                    projectData.sourceVideoUrl ?? prev.sourceVideoUrl,
                  transcriptText:
                    projectData.transcriptText ?? prev.transcriptText,
                  source: projectData.source ?? prev.source,
                  referenceFrames:
                    projectData.referenceFrames ?? prev.referenceFrames,
                }
              : prev,
          );
          scheduleNextPoll();
        }
      } catch (pollError: unknown) {
        if (
          pollError instanceof DOMException &&
          pollError.name === 'AbortError'
        ) {
          return;
        }

        scheduleNextPoll();
      }
    };

    void pollAnalysis();

    return () => {
      cancelled = true;
      abortController.abort();
      if (analysisPollTimeoutRef.current) {
        clearTimeout(analysisPollTimeoutRef.current);
        analysisPollTimeoutRef.current = null;
      }
    };
  }, [
    step,
    project?.projectId,
    project?.status,
    project?.highlights.length,
    clipsService,
    isDocumentVisible,
  ]);

  const handleSelectReferenceFrame = useCallback(
    async (candidateId: string) => {
      if (
        !project?.projectId ||
        candidateId === project.referenceFrames?.selectedCandidateId
      ) {
        return;
      }

      setPendingReferenceFrameId(candidateId);
      setFailedReferenceFrameId(candidateId);
      setReferenceFrameError(null);

      try {
        const referenceFrames = await clipsService.selectReferenceFrame(
          project.projectId,
          candidateId,
        );

        setProject((previous) => {
          if (!previous) {
            return previous;
          }

          return {
            ...previous,
            referenceFrames:
              referenceFrames ??
              (previous.referenceFrames
                ? {
                    ...previous.referenceFrames,
                    selectedCandidateId: candidateId,
                    status: 'selected',
                  }
                : undefined),
          };
        });
        setFailedReferenceFrameId(null);
      } catch (err: unknown) {
        setReferenceFrameError(
          err instanceof Error && err.message
            ? err.message
            : 'Reference frame selection could not be saved. Try again.',
        );
      } finally {
        setPendingReferenceFrameId(null);
      }
    },
    [
      clipsService,
      project?.projectId,
      project?.referenceFrames?.selectedCandidateId,
    ],
  );

  const retryReferenceFrameSelection = useCallback(() => {
    if (failedReferenceFrameId) {
      void handleSelectReferenceFrame(failedReferenceFrameId);
    }
  }, [failedReferenceFrameId, handleSelectReferenceFrame]);

  const handleRetrySource = useCallback(async () => {
    if (!project?.projectId) {
      return;
    }

    setIsSubmitting(true);
    setError(null);
    try {
      await clipsService.retrySource(project.projectId);
      setStep(project.source?.flow === 'review' ? 'review' : 'progress');
      setProject((previous) =>
        previous
          ? {
              ...previous,
              source: previous.source
                ? {
                    ...previous.source,
                    failure: null,
                    retryCount: previous.source.retryCount + 1,
                    status: 'queued',
                    updatedAt: new Date().toISOString(),
                  }
                : undefined,
              error: null,
              status: 'pending',
            }
          : previous,
      );
    } catch (retryError: unknown) {
      setError(
        retryError instanceof Error
          ? retryError.message
          : 'The source could not be retried.',
      );
    } finally {
      setIsSubmitting(false);
    }
  }, [clipsService, project?.projectId, project?.source?.flow]);

  const handleRetryFailedClips = useCallback(async () => {
    if (!project?.projectId) {
      return;
    }
    setIsSubmitting(true);
    setError(null);
    try {
      await clipsService.retryFailedClips(project.projectId);
      clipCompletionReportedRef.current = null;
      setProject((previous) =>
        previous
          ? { ...previous, error: null, status: 'generating' }
          : previous,
      );
    } catch (retryError: unknown) {
      setError(
        retryError instanceof Error
          ? retryError.message
          : 'Failed clips could not be retried.',
      );
    } finally {
      setIsSubmitting(false);
    }
  }, [clipsService, project?.projectId]);

  // Step 2: Generate selected highlights
  const handleGenerate = useCallback(
    async (avatarQuality?: ClipperAvatarQualityChoice) => {
      if (!project?.projectId) {
        setError('Clip project is required to generate clips.');
        return;
      }

      if (
        generationMode === 'avatar' &&
        avatarProvider !== 'genfeedai' &&
        (!avatarId || !voiceId)
      ) {
        setError('Avatar ID and Voice ID are required to generate clips.');
        return;
      }

      if (
        generationMode === 'avatar' &&
        avatarProvider === 'genfeedai' &&
        !project.referenceFrames?.selectedCandidateId
      ) {
        setError('Select a reference frame for managed GenfeedAI generation.');
        return;
      }

      const ids = Array.from(selectedIds);

      if (ids.length === 0) {
        setError('Select at least one highlight to generate.');
        return;
      }

      setIsSubmitting(true);
      setError(null);
      clipCompletionReportedRef.current = null;
      captureAnalyticsEvent(ANALYTICS_EVENTS.GENERATION_STARTED, {
        clipFlow: 'review',
        clipperMode: generationMode,
        clipperSourceKind: project.source?.kind ?? 'youtube',
        generationType: GenerationType.CLIP,
      });

      try {
        await clipsService.generateClips(
          project.projectId,
          buildGenerateClipsPayload({
            avatarId,
            avatarProvider,
            avatarQuality,
            editedHighlights,
            mode: generationMode,
            selectedHighlightIds: ids,
            voiceId,
          }),
        );

        setProject((prev) =>
          prev ? { ...prev, mode: generationMode, status: 'generating' } : prev,
        );
        setStep('progress');
      } catch (err: unknown) {
        clipCompletionReportedRef.current = project.projectId;
        captureAnalyticsEvent(ANALYTICS_EVENTS.GENERATION_COMPLETED, {
          clipFlow: 'review',
          clipperMode: generationMode,
          clipperSourceKind: project.source?.kind ?? 'youtube',
          generationType: GenerationType.CLIP,
          outcome: 'failure',
        });
        setError(err instanceof Error ? err.message : 'Something went wrong');
      } finally {
        setIsSubmitting(false);
      }
    },
    [
      project?.projectId,
      project?.source?.kind,
      project?.referenceFrames?.selectedCandidateId,
      avatarId,
      voiceId,
      avatarProvider,
      generationMode,
      selectedIds,
      editedHighlights,
      clipsService,
    ],
  );

  // use-effect-audit: ignore polls clip results on a timer and aborts on cleanup
  useEffect(() => {
    if (step !== 'progress' || !project?.projectId) return;
    if (!isDocumentVisible) return;

    let cancelled = false;
    const abortController = new AbortController();
    const clearPendingPoll = () => {
      if (clipsPollTimeoutRef.current) {
        clearTimeout(clipsPollTimeoutRef.current);
        clipsPollTimeoutRef.current = null;
      }
    };

    const scheduleNextPoll = () => {
      clearPendingPoll();

      if (cancelled) {
        return;
      }

      clipsPollTimeoutRef.current = setTimeout(() => {
        void pollClips();
      }, 3_000);
    };

    const pollClips = async () => {
      try {
        const projectData = await clipsService.getProject(
          project.projectId,
          abortController.signal,
        );
        const [clips, hookApproval] = await Promise.all([
          clipsService.getClipperResults(
            project.projectId,
            abortController.signal,
          ),
          clipsService.getHookApproval(
            project.projectId,
            abortController.signal,
          ),
        ]);

        if (cancelled) {
          return;
        }

        const projectStatus = projectData.status ?? 'generating';

        setProject((prev) =>
          prev
            ? {
                ...prev,
                name: projectData.name ?? prev.name,
                sourceVideoUrl:
                  projectData.sourceVideoUrl ?? prev.sourceVideoUrl,
                transcriptText:
                  projectData.transcriptText ?? prev.transcriptText,
                clips,
                error: projectData.error ?? null,
                hookApproval,
                source: projectData.source ?? prev.source,
                status: projectStatus,
              }
            : prev,
        );

        if (TERMINAL_PROJECT_STATUSES.has(projectStatus)) {
          clearPendingPoll();
          if (clipCompletionReportedRef.current !== project.projectId) {
            clipCompletionReportedRef.current = project.projectId;
            captureAnalyticsEvent(ANALYTICS_EVENTS.GENERATION_COMPLETED, {
              clipFlow: project.source?.flow ?? 'quick',
              clipperMode: project.mode,
              clipperSourceKind: project.source?.kind ?? 'youtube',
              generationType: GenerationType.CLIP,
              outcome: projectStatus === 'failed' ? 'failure' : 'success',
            });
          }
        } else {
          scheduleNextPoll();
        }
      } catch (pollError: unknown) {
        if (
          pollError instanceof DOMException &&
          pollError.name === 'AbortError'
        ) {
          return;
        }

        scheduleNextPoll();
      }
    };

    void pollClips();

    return () => {
      cancelled = true;
      abortController.abort();
      if (clipsPollTimeoutRef.current) {
        clearTimeout(clipsPollTimeoutRef.current);
        clipsPollTimeoutRef.current = null;
      }
    };
  }, [
    step,
    project?.projectId,
    project?.mode,
    project?.source?.flow,
    project?.source?.kind,
    clipsService,
    isDocumentVisible,
  ]);

  // Highlight edit helpers
  const toggleHighlight = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const updateHighlightTitle = useCallback((id: string, title: string) => {
    setEditedHighlights((prev) =>
      prev.map((h) => (h.id === id ? { ...h, title } : h)),
    );
  }, []);

  const updateHighlightScript = useCallback((id: string, script: string) => {
    setEditedHighlights((prev) =>
      prev.map((h) => (h.id === id ? { ...h, script } : h)),
    );
  }, []);

  const resetToInput = useCallback(() => {
    setStep('input');
    setProject(null);
    setSelectedIds(new Set());
    setEditedHighlights([]);
    setError(null);
    setPendingReferenceFrameId(null);
    setFailedReferenceFrameId(null);
    setReferenceFrameError(null);
    setSourceFileState(null);
    setUploadProgress(0);
    router.push(href(APP_ROUTES.STUDIO.CLIPPER));
  }, [href, router]);

  const selectedCount = selectedIds.size;

  return {
    avatarId,
    avatarProvider,
    clipsService,
    draftFilename,
    draftSaveState,
    editedHighlights,
    error,
    generationMode,
    handleAnalyze,
    handleGenerate,
    handleRetryFailedClips,
    handleRetrySource,
    handleSelectReferenceFrame,
    handleStartFromYoutube,
    identityDefaults,
    isHydrating,
    isSubmitting,
    maxClips,
    minViralityScore,
    pendingReferenceFrameId,
    project,
    referenceFrameError,
    resetToInput,
    retryReferenceFrameSelection,
    selectedCount,
    selectedIds,
    setAvatarId,
    setAvatarProvider: selectAvatarProvider,
    setGenerationMode,
    setMaxClips,
    setMinViralityScore,
    setSourceFile,
    setSourceKind,
    setVoiceId,
    setYoutubeUrl,
    step,
    sourceFile,
    sourceKind,
    toggleHighlight,
    updateHighlightScript,
    updateHighlightTitle,
    voiceId,
    youtubeUrl,
    uploadProgress,
  };
}
