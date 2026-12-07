'use client';
import { useOnboarding } from '@contexts/onboarding/onboarding-context';
import { useBrand } from '@contexts/user/brand-context/brand-context';
import { useCurrentUser } from '@contexts/user/user-context/user-context';
import {
  APP_ROUTES,
  ONBOARDING_CAMPAIGN_IMAGE_SLOTS,
  ONBOARDING_DRAFT_PLATFORMS,
  ONBOARDING_MAX_DRAFT_REWRITES,
  ONBOARDING_MAX_DRAFT_ROUNDS,
  ONBOARDING_MAX_MEDIA_RETRIES,
} from '@genfeedai/contracts/constants';
import type {
  IOnboardingDraftContext,
  IOnboardingDraftRun,
  IOnboardingFirstDraft,
  IOnboardingFirstDraftsResult,
  IOnboardingScanResult,
  OnboardingDraftPlatform,
} from '@genfeedai/contracts/interfaces';
import { resolveSignupBrandDomain } from '@genfeedai/helpers';
import { resolveAuthToken } from '@helpers/auth/auth.helper';
import { useAuthIdentity } from '@hooks/auth/use-auth-identity/use-auth-identity';
import { BrandedGenerationReceiptsService } from '@services/ai/branded-generation-receipts.service';
import { logger } from '@services/core/logger.service';
import { OnboardingService } from '@services/onboarding/onboarding.service';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  FirstDraftsCheckout,
  FirstDraftsError,
  FirstDraftsPhase,
  FirstDraftsState,
  FirstDraftsStepId,
  FirstDraftsUnderstood,
  FirstDraftsWorkingStep,
  FirstDraftVerdict,
} from '@/features/onboarding/props/first-drafts.props';
import { useIsDesktopClient } from '@/hooks/ui/use-is-desktop-client/use-is-desktop-client';
import { useIsMacBrowser } from '@/hooks/ui/use-is-mac-browser/use-is-mac-browser';
import { ONBOARDING_STORAGE_KEYS } from '@/lib/onboarding/onboarding-access.util';
import {
  readIsNeverPaid,
  useCompleteOnboarding,
} from '../../_expert/use-complete-onboarding.hook';
import { isValidOnboardingLink, toOnboardingLink } from './first-drafts.util';

const FULL_REWRITES = Object.fromEntries(
  ONBOARDING_DRAFT_PLATFORMS.map((platform) => [
    platform,
    ONBOARDING_MAX_DRAFT_REWRITES,
  ]),
) as FirstDraftsState['draftRewritesRemaining'];

const RESUMABLE_PHASES: readonly FirstDraftsPhase[] = [
  'activate',
  'channels',
  'desktop',
];

function toStepId(phase: FirstDraftsPhase): FirstDraftsStepId {
  return phase === 'activate' || phase === 'channels' || phase === 'desktop'
    ? phase
    : 'output';
}

function readCheckout(value: string | null): FirstDraftsCheckout | null {
  return value === 'success' || value === 'cancelled' ? value : null;
}

/**
 * The step a member left from or was sent back to (an account provider's
 * return URL, a link from the workspace). Only the steps after the drafts can
 * resume, and only once a run exists.
 */
function resolveResumePhase(
  step: string | null,
  view: unknown,
): FirstDraftsPhase | null {
  const saved =
    typeof view === 'object' &&
    view !== null &&
    'phase' in view &&
    typeof view.phase === 'string'
      ? view.phase
      : null;
  return (
    RESUMABLE_PHASES.find((phase) => phase === step) ??
    RESUMABLE_PHASES.find((phase) => phase === saved) ??
    null
  );
}

function readUnderstood(view: unknown): FirstDraftsUnderstood | null {
  if (typeof view !== 'object' || view === null || !('understood' in view))
    return null;
  const saved = view.understood;
  if (typeof saved !== 'object' || saved === null) return null;
  const offer =
    'offer' in saved && typeof saved.offer === 'string' ? saved.offer : '';
  const audience =
    'audience' in saved && typeof saved.audience === 'string'
      ? saved.audience
      : '';
  return offer || audience
    ? { ...(audience ? { audience } : {}), ...(offer ? { offer } : {}) }
    : null;
}

/** The first offer and audience the scan found on the site, if it found any. */
function readScanUnderstood(
  scan: IOnboardingScanResult,
): FirstDraftsUnderstood | null {
  const suggestions = scan.summary?.suggestions;
  const offer = suggestions?.offers[0];
  const audience = suggestions?.audiences[0];
  return offer || audience
    ? { ...(audience ? { audience } : {}), ...(offer ? { offer } : {}) }
    : null;
}

export function useFirstDrafts(): FirstDraftsState {
  const { getToken } = useAuthIdentity();
  const { brandId, organizationId, isBrandScopeResolved } = useBrand();
  const { currentUser, isLoading } = useCurrentUser();
  const { handleStepComplete, steps } = useOnboarding();
  const completeOnboarding = useCompleteOnboarding();
  const searchParams = useSearchParams();
  const { replace } = useRouter();
  const [url, setUrl] = useState('');
  const [savedPhase, setPhase] = useState<FirstDraftsPhase>('url');
  const [isNeverPaid, setIsNeverPaid] = useState(false);
  const [checkout, setCheckout] = useState<FirstDraftsCheckout | null>(null);
  const isMacBrowser = useIsMacBrowser();
  const isDesktopClient = useIsDesktopClient();
  const [workingStep, setWorkingStep] =
    useState<FirstDraftsWorkingStep>('scanning');
  const [scan, setScan] = useState<IOnboardingScanResult | null>(null);
  const [result, setResult] = useState<IOnboardingFirstDraftsResult | null>(
    null,
  );
  const [round, setRound] = useState(0);
  const [understood, setUnderstood] = useState<FirstDraftsUnderstood | null>(
    null,
  );
  const [savingPostIds, setSavingPostIds] = useState<string[]>([]);
  const pendingFeedback = useRef(new Set<string>());
  const [error, setError] = useState<FirstDraftsError | null>(null);
  const [isContinuing, setIsContinuing] = useState(false);
  const [resolvedScope, setResolvedScope] = useState('');
  const [isRestoring, setIsRestoring] = useState(true);
  const [isGenerating, setIsGenerating] = useState(false);
  const [mediaRetriesRemaining, setMediaRetriesRemaining] = useState(
    ONBOARDING_MAX_MEDIA_RETRIES,
  );
  const [draftRewritesRemaining, setDraftRewritesRemaining] =
    useState(FULL_REWRITES);
  const [rewritingPlatform, setRewritingPlatform] =
    useState<OnboardingDraftPlatform | null>(null);
  const [verdicts, setVerdicts] = useState<
    Readonly<Record<string, FirstDraftVerdict>>
  >({});
  const controllerRef = useRef<AbortController | null>(null);
  const tokenRef = useRef(getToken);
  tokenRef.current = getToken;
  const scopeKey = JSON.stringify([currentUser?.id, organizationId, brandId]);
  const liveScope = useRef(scopeKey);
  liveScope.current = scopeKey;
  const storageKey = `genfeed.onboarding.view.${scopeKey}`;
  const getService = useCallback(async () => {
    const token = await resolveAuthToken(tokenRef.current);
    if (!token) throw new Error('Not authenticated');
    return OnboardingService.getInstance(token);
  }, []);

  const acceptRun = useCallback((run: IOnboardingDraftRun, initial = false) => {
    setResult(run.result);
    setMediaRetriesRemaining(run.mediaRetriesRemaining);
    setDraftRewritesRemaining(run.draftRewritesRemaining);
    setIsGenerating(run.status === 'running');
    if (initial) setVerdicts(run.verdicts);
    if (run.result) {
      setRound((current) => Math.max(current, 1));
      setPhase((current) =>
        initial || current === 'working' ? 'review' : current,
      );
    } else setPhase(run.status === 'running' ? 'working' : 'url');
    if (run.status === 'interrupted') setError('recovery');
  }, []);

  // A finished user lands here to replay the flow. The replay reads the saved
  // run but never starts a generation: that is the free allowance, and the
  // trial credits are not a replay's to grant.
  const isReplay = currentUser?.isOnboardingCompleted === true;
  // use-effect-audit: ignore abortable request
  useEffect(() => {
    if (!brandId || !currentUser?.id || isLoading || !isBrandScopeResolved)
      return;
    const controller = new AbortController();
    controllerRef.current?.abort();
    controllerRef.current = controller;
    const epoch = scopeKey;
    setIsRestoring(true);
    setResult(null);
    setVerdicts({});
    setSavingPostIds([]);
    pendingFeedback.current.clear();
    setScan(null);
    setUnderstood(null);
    setRound(0);
    setError(null);
    setPhase('url');
    setIsGenerating(false);
    setMediaRetriesRemaining(ONBOARDING_MAX_MEDIA_RETRIES);
    setDraftRewritesRemaining(FULL_REWRITES);
    setRewritingPlatform(null);
    void (async () => {
      try {
        let requestedDomain = searchParams.get('brandDomain');
        try {
          requestedDomain ??= localStorage.getItem(
            ONBOARDING_STORAGE_KEYS.brandDomain,
          );
        } catch {}
        const resolved = resolveSignupBrandDomain({
          email: currentUser.email,
          requestedDomain,
        });
        let saved: string | null = null;
        try {
          saved = sessionStorage.getItem(storageKey);
        } catch {}
        let view: unknown = null;
        try {
          view = saved ? JSON.parse(saved) : null;
        } catch {}
        const storedUrl =
          typeof view === 'object' &&
          view !== null &&
          'url' in view &&
          typeof view.url === 'string'
            ? view.url
            : '';
        setUrl(storedUrl || resolved.websiteUrl || '');
        setUnderstood(readUnderstood(view));
        const returned = readCheckout(searchParams.get('checkout'));
        if (returned) setCheckout(returned);
        const token = await resolveAuthToken(tokenRef.current);
        const [run, neverPaid] = await Promise.all([
          (await getService()).readDrafts(brandId, controller.signal),
          token ? readIsNeverPaid(token) : Promise.resolve(false),
        ]);
        if (controller.signal.aborted || liveScope.current !== epoch) return;
        setIsNeverPaid(neverPaid);
        if (run) {
          acceptRun(run, true);
          const resumed = resolveResumePhase(searchParams.get('step'), view);
          if (run.result && resumed) setPhase(resumed);
        }
      } catch (caught) {
        if (controller.signal.aborted || liveScope.current !== epoch) return;
        logger.error('Failed to restore onboarding', caught);
        setError('recovery');
      } finally {
        if (!controller.signal.aborted && liveScope.current === epoch) {
          setResolvedScope(epoch);
          setIsRestoring(false);
        }
      }
    })();
    return () => controller.abort();
  }, [
    brandId,
    currentUser?.id,
    currentUser?.email,
    isLoading,
    isBrandScopeResolved,
    scopeKey,
    storageKey,
    searchParams,
    getService,
    acceptRun,
  ]);

  // use-effect-audit: ignore writes to browser storage
  useEffect(() => {
    if (isRestoring || resolvedScope !== scopeKey) return;
    try {
      sessionStorage.setItem(
        storageKey,
        JSON.stringify({ phase: savedPhase, understood, url }),
      );
    } catch {}
  }, [
    isRestoring,
    resolvedScope,
    scopeKey,
    storageKey,
    understood,
    url,
    savedPhase,
  ]);

  // use-effect-audit: ignore abortable request
  useEffect(() => {
    if (!isGenerating || !brandId) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const run = await (await getService()).readDrafts(
          brandId,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        if (run) acceptRun(run);
        if (run?.status === 'running') timer = setTimeout(poll, 2000);
      } catch (caught) {
        if (!controller.signal.aborted) {
          logger.error('Failed to reconcile onboarding', caught);
          timer = setTimeout(poll, 4000);
        }
      }
    };
    timer = setTimeout(poll, 2000);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [isGenerating, brandId, getService, acceptRun]);

  const startGeneration = useCallback(
    async (context?: IOnboardingDraftContext) => {
      if (!brandId || isRestoring || isGenerating) return;
      const epoch = scopeKey;
      const controller = new AbortController();
      controllerRef.current?.abort();
      controllerRef.current = controller;
      setError(null);
      setPhase('working');
      setWorkingStep('scanning');
      // The member's answers replace the understood line only once the posts
      // they produced are shown; a failed redo keeps the line that matches the
      // posts still on screen.
      const previousRequestKey = result?.requestKey;
      const applyContext = () => {
        if (context)
          setUnderstood((current) => ({
            ...(current ?? {}),
            ...(context.audience ? { audience: context.audience } : {}),
            ...(context.offer ? { offer: context.offer } : {}),
          }));
      };
      try {
        const service = await getService();
        const existing = await service.readDrafts(brandId, controller.signal);
        if (controller.signal.aborted || liveScope.current !== epoch) return;
        if (existing && !context) {
          acceptRun(existing, true);
          return;
        }
        if (isReplay) {
          setPhase('url');
          setError('replay');
          return;
        }
        if (!context) {
          const scanned = await service.scanBrand(
            brandId,
            toOnboardingLink(url),
            controller.signal,
          );
          if (controller.signal.aborted || liveScope.current !== epoch) return;
          setScan(scanned);
          setUnderstood(readScanUnderstood(scanned));
          if (scanned.status !== 'scanned') {
            setPhase('context');
            return;
          }
        }
        setWorkingStep('drafting');
        setIsGenerating(true);
        const next = await service.generateDrafts(
          brandId,
          {
            ...(context ? { context } : {}),
            ...(context && result?.requestKey
              ? { previousRequestKey: result.requestKey }
              : {}),
          },
          controller.signal,
        );
        if (controller.signal.aborted || liveScope.current !== epoch) return;
        applyContext();
        setResult(next);
        setRound((current) => current + 1);
        setPhase('review');
        setIsGenerating(
          Boolean(
            next.campaignImages?.some((image) => image.status === 'pending'),
          ),
        );
      } catch (caught) {
        if (controller.signal.aborted || liveScope.current !== epoch) return;
        logger.error('Onboarding request needs reconciliation', caught);
        try {
          const run = await (await getService()).readDrafts(
            brandId,
            controller.signal,
          );
          if (controller.signal.aborted || liveScope.current !== epoch) return;
          if (run) {
            acceptRun(run, true);
            if (context && run.result?.requestKey !== previousRequestKey)
              applyContext();
            else if (context) setError('generate');
            return;
          }
        } catch {}
        setIsGenerating(false);
        setError('recovery');
        setPhase('url');
      }
    },
    [
      acceptRun,
      brandId,
      getService,
      isGenerating,
      isReplay,
      isRestoring,
      result?.requestKey,
      scopeKey,
      url,
    ],
  );

  const retryMedia = useCallback(async () => {
    if (!brandId || isRestoring || isGenerating || isReplay) return;
    const epoch = scopeKey;
    const controller = new AbortController();
    controllerRef.current?.abort();
    controllerRef.current = controller;
    setError(null);
    setIsGenerating(true);
    try {
      const next = await (await getService()).retryDraftMedia(
        brandId,
        controller.signal,
      );
      if (controller.signal.aborted || liveScope.current !== epoch) return;
      setResult(next);
    } catch (caught) {
      if (controller.signal.aborted || liveScope.current !== epoch) return;
      logger.error('Failed to retry onboarding media', caught);
      setError('mediaRetry');
    }
    // The saved run is the truth after a retry: it carries the retries left and,
    // if the request was cut off, whether the server is still working.
    try {
      const run = await (await getService()).readDrafts(
        brandId,
        controller.signal,
      );
      if (controller.signal.aborted || liveScope.current !== epoch) return;
      if (run) acceptRun(run);
      else setIsGenerating(false);
    } catch (caught) {
      if (controller.signal.aborted || liveScope.current !== epoch) return;
      logger.error('Failed to reconcile onboarding media retry', caught);
      setIsGenerating(false);
    }
  }, [
    acceptRun,
    brandId,
    getService,
    isGenerating,
    isReplay,
    isRestoring,
    scopeKey,
  ]);

  const rewriteDraft = useCallback(
    async (platform: OnboardingDraftPlatform) => {
      if (
        !brandId ||
        isRestoring ||
        isGenerating ||
        isReplay ||
        rewritingPlatform
      )
        return;
      const epoch = scopeKey;
      const controller = new AbortController();
      controllerRef.current?.abort();
      controllerRef.current = controller;
      setError(null);
      setRewritingPlatform(platform);
      try {
        const next = await (await getService()).redoDraft(
          brandId,
          platform,
          controller.signal,
        );
        if (controller.signal.aborted || liveScope.current !== epoch) return;
        setResult(next);
      } catch (caught) {
        if (controller.signal.aborted || liveScope.current !== epoch) return;
        logger.error('Failed to write another onboarding post', caught);
        setError('rewrite');
      }
      // The saved run is the truth after a rewrite: it carries the rewrites
      // left even when the request was cut off.
      try {
        const run = await (await getService()).readDrafts(
          brandId,
          controller.signal,
        );
        if (controller.signal.aborted || liveScope.current !== epoch) return;
        if (run) acceptRun(run);
      } catch (caught) {
        if (controller.signal.aborted || liveScope.current !== epoch) return;
        logger.error('Failed to reconcile onboarding rewrite', caught);
      } finally {
        if (liveScope.current === epoch) setRewritingPlatform(null);
      }
    },
    [
      acceptRun,
      brandId,
      getService,
      isGenerating,
      isReplay,
      isRestoring,
      rewritingPlatform,
      scopeKey,
    ],
  );

  const onVerdict = useCallback(
    (item: IOnboardingFirstDraft, verdict: FirstDraftVerdict | null) => {
      if (!brandId || pendingFeedback.current.has(item.postId)) return;
      setError(null);
      pendingFeedback.current.add(item.postId);
      setSavingPostIds((current) => [...current, item.postId]);
      const epoch = scopeKey;
      const previous = verdicts[item.postId];
      setVerdicts((current) => {
        const { [item.postId]: _dropped, ...rest } = current;
        return verdict ? { ...rest, [item.postId]: verdict } : rest;
      });
      void (async () => {
        try {
          const token = await resolveAuthToken(tokenRef.current);
          if (!token) throw new Error('Not authenticated');
          const service = BrandedGenerationReceiptsService.getInstance(token);
          if (verdict)
            await service.rateFeedback(brandId, item.receiptId, {
              rating: verdict,
              reasons: [],
            });
          else await service.withdrawFeedback(brandId, item.receiptId);
        } catch (caught) {
          if (liveScope.current !== epoch) return;
          logger.error('Failed to save onboarding feedback', caught);
          setError('feedback');
          setVerdicts((current) => {
            const { [item.postId]: _dropped, ...rest } = current;
            return previous ? { ...rest, [item.postId]: previous } : rest;
          });
        } finally {
          if (liveScope.current === epoch) {
            pendingFeedback.current.delete(item.postId);
            setSavingPostIds((current) =>
              current.filter((id) => id !== item.postId),
            );
          }
        }
      })();
    },
    [brandId, scopeKey, verdicts],
  );

  const hasMissingMedia =
    (result?.drafts.length ?? 0) > 0 &&
    (!result?.imageUrl ||
      result.campaignImages?.length !==
        ONBOARDING_CAMPAIGN_IMAGE_SLOTS.length ||
      result.campaignImages.some((image) => image.status !== 'ready'));
  const likedDrafts = (result?.drafts ?? []).filter(
    (item) => verdicts[item.postId] === 'up',
  );
  const finish = useCallback(
    (isPlanChoiceSeen: boolean) => {
      if (isContinuing) return;
      setIsContinuing(true);
      setError(null);

      // Someone who just read their first drafts should land on them: the
      // workspace has no pointer to the drafts, so they never reach a publish.
      const done =
        steps.length > 1
          ? handleStepComplete('brand')
          : completeOnboarding({
              isLandingOnDrafts: (result?.drafts.length ?? 0) > 0,
              isPlanChoiceSeen,
            });
      void done.catch((caught: unknown) => {
        logger.error('Failed to finish onboarding', caught);
        setError('continue');
        setIsContinuing(false);
      });
    },
    [
      completeOnboarding,
      handleStepComplete,
      isContinuing,
      result?.drafts.length,
      steps.length,
    ],
  );

  // An organization that never paid is offered its first payment; one that
  // just paid keeps the step so the stepper does not move under it. Genfeed
  // Desktop is built for Apple silicon, so only a Mac browser is sent there.
  const hasActivate = isNeverPaid || checkout === 'success';
  const stepIds: FirstDraftsStepId[] = [
    'output',
    ...(hasActivate ? (['activate'] as const) : []),
    'channels',
    ...(isMacBrowser && !isDesktopClient ? (['desktop'] as const) : []),
  ];
  // A step saved or linked to that this member does not see falls back to the
  // channels, which every member has.
  const phase: FirstDraftsPhase = stepIds.includes(toStepId(savedPhase))
    ? savedPhase
    : 'channels';
  const stepIndex = stepIds.indexOf(toStepId(phase));
  const phaseOf = (stepId: FirstDraftsStepId): FirstDraftsPhase =>
    stepId === 'output'
      ? result
        ? 'review'
        : isGenerating
          ? 'working'
          : 'url'
      : stepId;
  const onContinue = useCallback(() => finish(false), [finish]);

  const onStart = () => {
    if (result) setPhase('review');
    else if (isGenerating) setPhase('working');
    else if (!isValidOnboardingLink(url)) setError('invalidUrl');
    else void startGeneration();
  };

  return {
    canRetry: round < ONBOARDING_MAX_DRAFT_ROUNDS && !isReplay,
    checkout,
    canRetryMedia:
      hasMissingMedia &&
      mediaRetriesRemaining > 0 &&
      !isReplay &&
      !isRestoring &&
      !isGenerating &&
      !rewritingPlatform &&
      !isContinuing,
    canRewrite: !isReplay && !isRestoring && !isGenerating && !isContinuing,
    draftRewritesRemaining,
    isReady:
      isBrandScopeResolved && Boolean(brandId) && resolvedScope === scopeKey,
    isRestoring,
    isGenerating,
    rewritingPlatform,
    savingPostIds,
    error,
    isContinuing,
    isScanFailed: scan?.status === 'failed',
    likedDrafts,
    maxRounds: ONBOARDING_MAX_DRAFT_ROUNDS,
    onCancelRedo: () => setPhase(result ? 'review' : 'url'),
    onContinue,
    onNotRight: () => setPhase('context'),
    onNavigate: (step) => {
      if (isRestoring || isContinuing || resolvedScope !== scopeKey) return;
      const stepId = stepIds[step];
      if (!stepId || (step > 0 && !result)) return;
      const next = phaseOf(stepId);
      if (searchParams.get('step') && next !== searchParams.get('step'))
        replace(APP_ROUTES.ONBOARDING.BRAND);
      setPhase(next);
    },
    onBack: () => {
      if (searchParams.get('step')) replace(APP_ROUTES.ONBOARDING.BRAND);
      setPhase(
        stepIndex > 0 ? phaseOf(stepIds[stepIndex - 1] ?? 'output') : 'url',
      );
    },
    onAdvance: () => {
      if (phase === 'url') {
        onStart();
        return;
      }
      if (!brandId || !result || phase === 'working' || phase === 'context')
        return;
      const next = stepIds[stepIndex + 1];
      if (searchParams.get('step')) replace(APP_ROUTES.ONBOARDING.BRAND);
      if (next) setPhase(phaseOf(next));
      else finish(hasActivate);
    },
    onRetryMedia: () => void retryMedia(),
    onRewrite: (platform) => void rewriteDraft(platform),
    onVerdict,
    onSkipLink: () => setPhase('context'),
    onStart,
    onSubmitContext: (context) => {
      void startGeneration(context);
    },
    onUrlChange: (value: string) => {
      setUrl(value);
      setError((current) => (current === 'invalidUrl' ? null : current));
    },
    phase,
    stepIds,
    stepIndex,
    result,
    round,
    scan,
    understood,
    url,
    verdicts,
    workingStep,
  };
}
