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
  BrandInterviewAnswerValue,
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

const RESUMABLE_PHASES: readonly FirstDraftsPhase[] = ['channels', 'desktop'];

/** How long the wallet gets to show a payment before the member is told to retry. */
const PAYMENT_POLL_ATTEMPTS = 30;
const PAYMENT_POLL_INTERVAL_MS = 2000;

function toStepId(
  phase: FirstDraftsPhase,
  workingStep: FirstDraftsWorkingStep,
): FirstDraftsStepId {
  if (phase === 'url' || phase === 'context' || phase === 'interview')
    return 'brand';
  if (phase === 'working')
    return workingStep === 'scanning' ? 'brand' : 'posts';
  return phase === 'review' ? 'posts' : phase;
}

function waitFor(milliseconds: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, milliseconds);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });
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

/** The answers a member gave in place of a link; they wait for the payment. */
function readContext(view: unknown): IOnboardingDraftContext | null {
  if (typeof view !== 'object' || view === null || !('context' in view))
    return null;
  const saved = view.context;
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

function readInterviewView(view: unknown): {
  isInterview: boolean;
  answers: Record<string, BrandInterviewAnswerValue>;
} {
  if (
    typeof view !== 'object' ||
    view === null ||
    !('isInterview' in view) ||
    view.isInterview !== true
  )
    return { isInterview: false, answers: {} };
  const answers: Record<string, BrandInterviewAnswerValue> = {};
  if (
    'interviewAnswers' in view &&
    typeof view.interviewAnswers === 'object' &&
    view.interviewAnswers !== null
  ) {
    for (const [key, value] of Object.entries(view.interviewAnswers)) {
      if (
        typeof value === 'string' ||
        (Array.isArray(value) &&
          value.every((item) => typeof item === 'string'))
      )
        answers[key] = value;
    }
  }
  return { isInterview: true, answers };
}

function readHasBrandInput(view: unknown): boolean {
  return (
    typeof view === 'object' &&
    view !== null &&
    'hasBrandInput' in view &&
    view.hasBrandInput === true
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

function readScannedTone(view: unknown): string | null {
  if (typeof view !== 'object' || view === null || !('tone' in view))
    return null;
  return typeof view.tone === 'string' && view.tone.trim()
    ? view.tone.trim()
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
  const [hasBrandInput, setHasBrandInput] = useState(false);
  const [isInterview, setIsInterview] = useState(false);
  const [interviewAnswers, setInterviewAnswers] = useState<
    Record<string, BrandInterviewAnswerValue>
  >({});
  const [isScanning, setIsScanning] = useState(false);
  const [isPaymentPending, setIsPaymentPending] = useState(false);
  const [savedContext, setSavedContext] =
    useState<IOnboardingDraftContext | null>(null);
  const startRef = useRef<
    (
      context?: IOnboardingDraftContext,
      options?: { isPaidStart?: boolean },
    ) => Promise<void>
  >(async () => {});
  const scanPromise = useRef<Promise<boolean> | null>(null);
  const scannedUrl = useRef('');
  const [checkout, setCheckout] = useState<FirstDraftsCheckout | null>(null);
  const isMacBrowser = useIsMacBrowser();
  const isDesktopClient = useIsDesktopClient();
  const [workingStep, setWorkingStep] =
    useState<FirstDraftsWorkingStep>('scanning');
  const [scan, setScan] = useState<IOnboardingScanResult | null>(null);
  const [scannedTone, setScannedTone] = useState<string | null>(null);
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

  // Back from Checkout the run starts once the wallet shows the payment: the
  // webhook that credits it can land a moment after the redirect.
  const startAfterPayment = useCallback(
    async (signal: AbortSignal, context: IOnboardingDraftContext | null) => {
      setIsPaymentPending(true);
      for (
        let attempt = 0;
        attempt < PAYMENT_POLL_ATTEMPTS && !signal.aborted;
        attempt += 1
      ) {
        const token = await resolveAuthToken(tokenRef.current);
        const stillUnpaid = token ? await readIsNeverPaid(token) : false;
        if (signal.aborted) return;
        if (!stillUnpaid) {
          localStorage.removeItem(ONBOARDING_STORAGE_KEYS.selectedPlan);
          setIsNeverPaid(false);
          setIsPaymentPending(false);
          await startRef.current(context ?? undefined, { isPaidStart: true });
          return;
        }
        await waitFor(PAYMENT_POLL_INTERVAL_MS, signal);
      }
      if (signal.aborted) return;
      setIsPaymentPending(false);
      setError('payment');
    },
    [],
  );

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
    }
    // The posts screen keeps its empty slots while the run is still being written.
    else
      setPhase((current) =>
        current === 'review'
          ? current
          : run.status === 'running'
            ? 'working'
            : 'url',
      );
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
    setScannedTone(null);
    setUnderstood(null);
    setRound(0);
    setError(null);
    setPhase('url');
    setHasBrandInput(false);
    setIsInterview(false);
    setInterviewAnswers({});
    setIsScanning(false);
    setIsPaymentPending(false);
    setSavedContext(null);
    scanPromise.current = null;
    scannedUrl.current = '';
    setIsGenerating(false);
    setMediaRetriesRemaining(ONBOARDING_MAX_MEDIA_RETRIES);
    setDraftRewritesRemaining(FULL_REWRITES);
    setRewritingPlatform(null);
    void (async () => {
      let isPaidReturn = false;
      let returnedContext: IOnboardingDraftContext | null = null;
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
        setScannedTone(readScannedTone(view));
        setUnderstood(readUnderstood(view));
        const savedInput = readHasBrandInput(view);
        setHasBrandInput(savedInput);
        const interviewView = readInterviewView(view);
        setIsInterview(interviewView.isInterview);
        setInterviewAnswers(interviewView.answers);
        returnedContext = readContext(view);
        setSavedContext(returnedContext);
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
        } else if (returned === 'success') {
          // Back from Checkout: the posts screen opens at once and the run
          // starts when the wallet shows the payment.
          setPhase('review');
          setIsPaymentPending(true);
          isPaidReturn = true;
        } else if (returned === 'cancelled') setPhase('trial');
        else if (interviewView.isInterview && !savedInput)
          setPhase('interview');
        else if (
          neverPaid &&
          savedInput &&
          typeof view === 'object' &&
          view !== null &&
          'phase' in view &&
          view.phase === 'trial'
        )
          setPhase('trial');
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
      if (
        isPaidReturn &&
        !controller.signal.aborted &&
        liveScope.current === epoch
      )
        await startAfterPayment(controller.signal, returnedContext);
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
    startAfterPayment,
  ]);

  // use-effect-audit: ignore writes to browser storage
  useEffect(() => {
    if (isRestoring || resolvedScope !== scopeKey) return;
    try {
      sessionStorage.setItem(
        storageKey,
        JSON.stringify({
          context: savedContext,
          isInterview,
          interviewAnswers,
          hasBrandInput,
          phase: savedPhase,
          tone: scannedTone,
          understood,
          url,
        }),
      );
    } catch {}
  }, [
    hasBrandInput,
    isInterview,
    interviewAnswers,
    isRestoring,
    resolvedScope,
    savedContext,
    scannedTone,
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
    async (
      context?: IOnboardingDraftContext,
      options: { isPaidStart?: boolean } = {},
    ) => {
      if (!brandId || (isRestoring && !options.isPaidStart) || isGenerating)
        return;
      const epoch = scopeKey;
      const controller = new AbortController();
      controllerRef.current?.abort();
      controllerRef.current = controller;
      setError(null);
      // A paid start reads the brand kit before the payment, so its screen is
      // the posts with their empty slots, not the working list.
      setPhase(options.isPaidStart ? 'review' : 'working');
      setWorkingStep(options.isPaidStart ? 'drafting' : 'scanning');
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
        if (!context && !options.isPaidStart) {
          const scanned = await service.scanBrand(
            brandId,
            toOnboardingLink(url),
            controller.signal,
          );
          if (controller.signal.aborted || liveScope.current !== epoch) return;
          setScan(scanned);
          setScannedTone(scanned.summary?.tone?.trim() || null);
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
        setPhase(options.isPaidStart ? 'review' : 'url');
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

  startRef.current = startGeneration;

  // An organization that never paid has its link read while it picks how to
  // pay; the posts are written once the payment lands.
  const beginScan = useCallback(() => {
    if (!brandId || isRestoring) return;
    const epoch = scopeKey;
    const controller = new AbortController();
    controllerRef.current?.abort();
    controllerRef.current = controller;
    const link = url;
    setError(null);
    setScan(null);
    setScannedTone(null);
    setIsScanning(true);
    setHasBrandInput(true);
    setPhase('trial');
    setIsInterview(false);
    setInterviewAnswers({});
    scanPromise.current = (async () => {
      try {
        const scanned = await (await getService()).scanBrand(
          brandId,
          toOnboardingLink(link),
          controller.signal,
        );
        if (controller.signal.aborted || liveScope.current !== epoch)
          return false;
        setScan(scanned);
        setScannedTone(scanned.summary?.tone?.trim() || null);
        setUnderstood(readScanUnderstood(scanned));
        if (scanned.status === 'scanned') {
          scannedUrl.current = link;
          return true;
        }
        setPhase('context');
        return false;
      } catch (caught) {
        if (controller.signal.aborted || liveScope.current !== epoch)
          return false;
        logger.error('Failed to read the brand link in onboarding', caught);
        setScan({ reason: 'scan_failed', status: 'failed' });
        setPhase('context');
        return false;
      } finally {
        if (liveScope.current === epoch) setIsScanning(false);
      }
    })();
  }, [brandId, getService, isRestoring, scopeKey, url]);

  const waitForScan = useCallback(
    () => scanPromise.current ?? Promise.resolve(true),
    [],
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

  // An organization that never paid starts with its first payment, between its
  // brand and its first posts; one that just paid keeps the step so the stepper
  // does not move under it. Genfeed Desktop is built for Apple silicon, so only
  // a Mac browser is sent there.
  const hasTrial = isNeverPaid || checkout === 'success';
  const isPaid = !isNeverPaid || checkout === 'success';
  const stepIds: FirstDraftsStepId[] = [
    'brand',
    ...(hasTrial ? (['trial'] as const) : []),
    'posts',
    'channels',
    ...(isMacBrowser && !isDesktopClient ? (['desktop'] as const) : []),
  ];
  // A step saved or linked to that this member does not see falls back to the
  // channels, which every member has.
  const phase: FirstDraftsPhase = stepIds.includes(
    toStepId(savedPhase, workingStep),
  )
    ? savedPhase
    : 'channels';
  const stepIndex = stepIds.indexOf(toStepId(phase, workingStep));
  const phaseOf = (stepId: FirstDraftsStepId): FirstDraftsPhase =>
    stepId === 'brand'
      ? isInterview && !result
        ? 'interview'
        : 'url'
      : stepId === 'posts'
        ? result || (hasTrial && isPaid)
          ? 'review'
          : isGenerating
            ? 'working'
            : 'url'
        : stepId;
  const isStepOpen = (stepId: FirstDraftsStepId | undefined) =>
    stepId === 'brand' ||
    Boolean(result) ||
    (stepId === 'trial' && hasBrandInput) ||
    (stepId === 'posts' && hasTrial && isPaid);
  const onContinue = useCallback(() => finish(false), [finish]);
  const isFirstPaidRun = isNeverPaid && !isReplay && !result;

  const onStart = () => {
    if (result) setPhase('review');
    else if (isGenerating) setPhase('working');
    else if (!isValidOnboardingLink(url)) setError('invalidUrl');
    else if (isFirstPaidRun) {
      if (scan?.status === 'scanned' && scannedUrl.current === url)
        setPhase('trial');
      else beginScan();
    } else void startGeneration();
  };

  return {
    canRetry: round < ONBOARDING_MAX_DRAFT_ROUNDS && !isReplay,
    checkout,
    hasBrandInput,
    isPaid,
    isPaymentPending,
    isScanning,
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
      if (!stepId || !isStepOpen(stepId)) return;
      const next = phaseOf(stepId);
      if (searchParams.get('step') && next !== searchParams.get('step'))
        replace(APP_ROUTES.ONBOARDING.BRAND);
      setPhase(next);
    },
    onBack: () => {
      if (searchParams.get('step')) replace(APP_ROUTES.ONBOARDING.BRAND);
      setPhase(
        stepIndex > 0 ? phaseOf(stepIds[stepIndex - 1] ?? 'brand') : 'url',
      );
    },
    onAdvance: () => {
      if (phase === 'url') {
        onStart();
        return;
      }
      if (
        !brandId ||
        phase === 'working' ||
        phase === 'context' ||
        phase === 'interview'
      )
        return;
      if (!isStepOpen(stepIds[stepIndex + 1]) && !result) return;
      const next = stepIds[stepIndex + 1];
      if (searchParams.get('step')) replace(APP_ROUTES.ONBOARDING.BRAND);
      if (next) setPhase(phaseOf(next));
      else finish(hasTrial);
    },
    isStepOpen: (index) => isStepOpen(stepIds[index]),
    onRetryStart: () => {
      if (isGenerating || isPaymentPending) return;
      const controller = new AbortController();
      controllerRef.current?.abort();
      controllerRef.current = controller;
      setError(null);
      void startAfterPayment(controller.signal, savedContext);
    },
    onRetryMedia: () => void retryMedia(),
    onRewrite: (platform) => void rewriteDraft(platform),
    onVerdict,
    onSkipLink: () => {
      setIsInterview(true);
      setPhase('interview');
    },
    isInterview,
    interviewAnswers,
    onInterviewComplete: (answers) => {
      if (liveScope.current !== scopeKey) return;
      setInterviewAnswers(answers);
      setSavedContext(null);
      setHasBrandInput(true);
      setError(null);
      if (isFirstPaidRun) setPhase('trial');
      else void startGeneration(undefined, { isPaidStart: true });
    },
    onStart,
    onSubmitContext: (context) => {
      if (!isFirstPaidRun) {
        void startGeneration(context);
        return;
      }
      // The answers wait for the payment, which is what writes the posts.
      setSavedContext(context);
      setUnderstood((current) => ({
        ...(current ?? {}),
        ...(context.audience ? { audience: context.audience } : {}),
        ...(context.offer ? { offer: context.offer } : {}),
      }));
      setHasBrandInput(true);
      setError(null);
      setPhase('trial');
    },
    waitForScan,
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
    scannedTone,
    understood,
    url,
    verdicts,
    workingStep,
  };
}
