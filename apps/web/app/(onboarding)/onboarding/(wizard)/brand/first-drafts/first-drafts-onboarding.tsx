'use client';

import {
  readStoredPlanChoice,
  STARTER_CREDITS,
  STARTER_PAY_USD,
  STARTER_VALUE_USD,
  usePlanChoice,
} from '@app/(onboarding)/onboarding/(wizard)/plans/plan-choice';
import { useBrand } from '@contexts/user/brand-context/brand-context';
import { AgentChatMessage } from '@genfeedai/agent/components/AgentChatMessage';
import { AgentChatStartLayout } from '@genfeedai/agent/components/AgentChatStartLayout';
import {
  AGENT_CONVERSATION_INLINE_ROW_CLASS,
  AGENT_CONVERSATION_SCROLL_CLASS,
  AGENT_CONVERSATION_TRACK_CLASS,
} from '@genfeedai/agent/constants/conversation-layout.constant';
import type { AgentInputRequest } from '@genfeedai/agent/models/agent-chat.model';
import {
  ButtonSize,
  ButtonVariant,
  CardPadding,
  ComponentSize,
} from '@genfeedai/contracts';
import {
  APP_ROUTES,
  ONBOARDING_BRAND_INTERVIEW_FIELDS,
  ONBOARDING_BRAND_INTERVIEW_OPTIONS,
  type OnboardingBrandInterviewField,
} from '@genfeedai/contracts/constants';
import type {
  OnboardingDraftPlatform,
  SignupPrefillSummary,
} from '@genfeedai/contracts/interfaces';
import { formatPrice } from '@genfeedai/pricing';
import { resolveAuthToken } from '@helpers/auth/auth.helper';
import { useAuthIdentity } from '@hooks/auth/use-auth-identity/use-auth-identity';
import { logger } from '@services/core/logger.service';
import { BrandsService } from '@services/social/brands.service';
import Card from '@ui/card/Card';
import Loading from '@ui/loading/default/Loading';
import { Button } from '@ui/primitives/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@ui/primitives/dialog';
import { InlineMessage } from '@ui/primitives/inline-message';
import Spinner from '@ui/primitives/spinner';
import { ArrowRight, Check } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Fragment, useCallback, useMemo, useRef, useState } from 'react';
import type { OnboardingBrandEdits } from '@/features/onboarding/props/first-drafts.props';
import type { PlanChoice } from '@/features/onboarding/props/plan-choice.props';
import ConnectLink from './connect-link';
import ContextForm from './context-form';
import DesktopStep from './desktop-step';
import OnboardingBrandKitTurn from './onboarding-brand-kit-turn';
import OnboardingChannelsTurn from './onboarding-channels-turn';
import OnboardingComposer from './onboarding-composer';
import OnboardingDraftsTurn from './onboarding-drafts-turn';
import OnboardingInterviewTurn from './onboarding-interview-turn';
import OnboardingStartExamples from './onboarding-start-examples';
import OnboardingTopbar from './onboarding-topbar';
import OnboardingTrialTurn from './onboarding-trial-turn';
import { useFirstDrafts } from './use-first-drafts';

const RENAME_COMMAND_PATTERN = /^rename(?:\s+to)?\s+(.+)$/i;
const REWRITE_COMMAND_PATTERN =
  /^rewrite(?:\s+(?:the\s+)?)?(x|twitter|instagram|ig|linkedin)(?:\s+post|\s+draft)?$/i;

function resolveRewritePlatform(text: string): OnboardingDraftPlatform | null {
  const match = REWRITE_COMMAND_PATTERN.exec(text.trim());
  if (!match) return null;
  const raw = match[1]?.toLowerCase();
  if (raw === 'x' || raw === 'twitter') return 'twitter';
  if (raw === 'instagram' || raw === 'ig') return 'instagram';
  if (raw === 'linkedin') return 'linkedin';
  return null;
}

function readOrganizationLabel(organization: unknown): string | undefined {
  if (!organization || typeof organization !== 'object') return undefined;
  if ('label' in organization && typeof organization.label === 'string') {
    return organization.label.trim() || undefined;
  }
  if ('name' in organization && typeof organization.name === 'string') {
    return organization.name.trim() || undefined;
  }
  return undefined;
}

/**
 * One-thread-focus agent onboarding inside the real Genfeed app shell.
 * No stepper, no separate form wizard, no extra chrome: the agent builds the
 * user's Brand Kit live in the thread, handles the paid $5 trial inline (with
 * no Skip), generates the first 3 platform drafts with images, and lets the
 * user connect channels or finish straight into the workspace.
 */
export default function FirstDraftsOnboarding() {
  const t = useTranslations('pages.onboarding.firstDrafts');
  const state = useFirstDrafts();
  const { brandId, refreshBrands, selectedBrand } = useBrand();
  const { getToken } = useAuthIdentity();
  const plans = usePlanChoice();

  const [skipOpen, setSkipOpen] = useState(false);
  const [planChoice, setPlanChoice] =
    useState<PlanChoice>(readStoredPlanChoice);
  const [pickedOnPricing] = useState<PlanChoice | undefined>(() => {
    const stored = readStoredPlanChoice();
    return stored === 'starter' ? undefined : stored;
  });
  const [isStartingCheckout, setIsStartingCheckout] = useState(false);
  const [checkoutFailed, setCheckoutFailed] = useState(false);
  const [connectedCount, setConnectedCount] = useState(0);
  const [isEditingBrand, setIsEditingBrand] = useState(false);
  // What this session saved, per brand, until the brand list catches up.
  const [savedBrandEditsById, setSavedBrandEditsById] = useState<
    Record<string, OnboardingBrandEdits>
  >({});
  const [composerDraft, setComposerDraft] = useState('');
  const [threadNotices, setThreadNotices] = useState<
    Array<{ content: string; id: string; role: 'assistant' | 'user' }>
  >([]);
  const lastScrollKeyRef = useRef('');

  const loading = !state.isReady || state.isRestoring;
  const result = state.result;
  const phase = state.phase;
  const isPaid = state.isPaid;
  const hasTrial = state.stepIds.includes('trial');
  const isLastStep = state.stepIndex === state.stepIds.length - 1;
  const isInterviewActive = phase === 'interview' && Boolean(brandId);

  const savedBrandEdits = savedBrandEditsById[brandId];
  const mergeSavedBrandEdits = (edits: OnboardingBrandEdits) =>
    setSavedBrandEditsById((prev) => ({
      ...prev,
      [brandId]: { ...prev[brandId], ...edits },
    }));

  const savedTone =
    selectedBrand?.agentConfig?.voice?.tone?.trim() ||
    state.scannedTone ||
    undefined;
  const baseKit: SignupPrefillSummary | undefined =
    state.scan?.summary ??
    (selectedBrand
      ? {
          description: selectedBrand.description,
          logoUrl: selectedBrand.logoUrl,
          name: selectedBrand.label,
          primaryColor: selectedBrand.primaryColor,
          secondaryColor: selectedBrand.secondaryColor,
          ...(typeof state.interviewAnswers.tone === 'string'
            ? { tone: state.interviewAnswers.tone }
            : savedTone
              ? { tone: savedTone }
              : {}),
        }
      : undefined);

  const brandName =
    savedBrandEdits?.label ??
    (state.scan?.summary?.name || selectedBrand?.label || t('brandFallback'));
  const kit: SignupPrefillSummary | undefined = baseKit
    ? {
        ...baseKit,
        ...(savedBrandEdits?.description !== undefined
          ? { description: savedBrandEdits.description }
          : {}),
        ...(savedBrandEdits?.label !== undefined
          ? { name: savedBrandEdits.label }
          : {}),
      }
    : undefined;
  const organizationLabel = readOrganizationLabel(selectedBrand?.organization);
  const hasBrandKit =
    state.hasBrandInput ||
    state.scan?.status === 'scanned' ||
    Boolean(result) ||
    phase === 'trial' ||
    phase === 'review' ||
    phase === 'channels' ||
    phase === 'desktop';

  const campaignImageUrls = [
    ...(result?.imageUrl ? [result.imageUrl] : []),
    ...(result?.campaignImages ?? []).flatMap((image) =>
      image.url ? [image.url] : [],
    ),
  ];

  const transcriptScrollKey = [
    phase,
    state.isScanning ? '1' : '0',
    state.workingStep,
    result?.drafts.length ?? 0,
    Object.keys(state.interviewAnswers).length,
    threadNotices.length,
  ].join(':');

  // Auto-scroll transcript as new turns commit without a render effect.
  const syncTranscriptScroll = useCallback(
    (node: HTMLElement | null) => {
      if (!node || lastScrollKeyRef.current === transcriptScrollKey) return;
      lastScrollKeyRef.current = transcriptScrollKey;
      node.scrollTop = node.scrollHeight;
    },
    [transcriptScrollKey],
  );

  const onBack: (() => void) | null =
    loading || state.isContinuing
      ? null
      : (phase === 'context' || phase === 'interview') && !result
        ? state.onCancelRedo
        : phase === 'trial' ||
            phase === 'channels' ||
            phase === 'desktop' ||
            (phase === 'review' && !hasTrial)
          ? () => state.onBack()
          : null;

  const canSkipChannels =
    phase === 'channels' && connectedCount === 0 && !isLastStep;
  const canContinueChannels =
    Boolean(result) &&
    phase === 'channels' &&
    (connectedCount > 0 || isLastStep);

  const startCheckout = async () => {
    setIsStartingCheckout(true);
    setCheckoutFailed(false);
    try {
      if (!(await state.waitForScan())) {
        setIsStartingCheckout(false);
        return;
      }
      await plans.startCheckout(planChoice, {
        cancelUrl: `${window.location.origin}${APP_ROUTES.ONBOARDING.BRAND}?checkout=cancelled`,
        successUrl: `${window.location.origin}${APP_ROUTES.ONBOARDING.BRAND}?checkout=success`,
      });
    } catch (caught) {
      logger.error('Failed to start checkout in onboarding', caught);
      setIsStartingCheckout(false);
      setCheckoutFailed(true);
    }
  };

  // Composer-docked AgentInputRequestOverlay (1-3 shortcuts + free-text box below).
  const composerInputRequest = useMemo<AgentInputRequest | null>(() => {
    if (loading || phase !== 'url') return null;

    const trimmedUrl = state.url.trim();
    const options = [
      ...(trimmedUrl
        ? [
            {
              description: t('conversation.scanUrlDescription'),
              id: 'scan_prefilled',
              label: t('conversation.scanUrlOption', { url: trimmedUrl }),
            },
          ]
        : []),
      {
        description: t('conversation.noWebsiteDescription'),
        id: 'no_website',
        label: t('conversation.noWebsiteOption'),
      },
    ];
    return {
      allowFreeText: true,
      inputRequestId: `onboarding-entry-${trimmedUrl || 'blank'}`,
      options,
      prompt: t('conversation.quickStartPrompt'),
      recommendedOptionId: trimmedUrl ? 'scan_prefilled' : undefined,
      threadId: 'onboarding',
      title: t('conversation.quickStartHeader'),
    };
  }, [loading, phase, state.url, t]);

  const handleOptionSubmit = (_answer: string, optionIds?: string[]) => {
    const selectedId = optionIds?.[0];
    if (phase === 'url') {
      if (selectedId === 'scan_prefilled') {
        state.onStart(state.url);
        return;
      }
      if (selectedId === 'no_website') {
        state.onSkipLink();
      }
    }
  };

  const handleComposerSubmit = async (rawValue: string) => {
    const text = rawValue.trim();

    if (phase === 'url') {
      if (!text && !result) return;
      state.onStart(text || undefined);
      return;
    }

    if (!text) return;

    if (phase === 'context') {
      setComposerDraft('');
      state.onSubmitContext({ offer: text });
      return;
    }

    if (phase === 'trial' && brandId) {
      const renameMatch = RENAME_COMMAND_PATTERN.exec(text);
      if (renameMatch?.[1]) {
        const nextName = renameMatch[1].replace(/["'.]+$/g, '').trim();
        if (nextName) {
          try {
            const token = await resolveAuthToken(getToken);
            if (!token) {
              throw new Error('Authentication unavailable');
            }
            await BrandsService.getInstance(token).patch(brandId, {
              label: nextName,
            });
          } catch (caught) {
            logger.error('Failed to rename brand from onboarding chat', caught);
            setThreadNotices((prev) => [
              ...prev,
              {
                content: t('conversation.brandKit.saveError'),
                id: `a-${Date.now()}`,
                role: 'assistant',
              },
            ]);
            return;
          }

          setComposerDraft('');
          mergeSavedBrandEdits({ label: nextName });
          let refreshFailed = false;
          try {
            await refreshBrands();
          } catch (caught) {
            refreshFailed = true;
            logger.warn(
              'Renamed brand in onboarding chat, but brand list refresh failed',
              caught,
            );
          }
          setThreadNotices((prev) => [
            ...prev,
            { content: text, id: `u-${Date.now()}`, role: 'user' },
            {
              content: t(
                refreshFailed
                  ? 'conversation.brandKit.refreshError'
                  : 'conversation.brandKit.renamed',
                { brand: nextName },
              ),
              id: `a-${Date.now() + 1}`,
              role: 'assistant',
            },
          ]);
          return;
        }
      }
      setComposerDraft('');
      setIsEditingBrand(true);
      return;
    }

    if (phase === 'review') {
      if (state.isPaymentPending || !result) return;
      const platform = resolveRewritePlatform(text);
      if (platform) {
        setComposerDraft('');
        if (
          state.canRewrite &&
          (state.draftRewritesRemaining[platform] ?? 0) > 0
        ) {
          state.onRewrite(platform);
          return;
        }
        setThreadNotices((prev) => [
          ...prev,
          { content: text, id: `u-${Date.now()}`, role: 'user' },
          {
            content: t(
              state.isGenerating || state.rewritingPlatform
                ? 'conversation.rewriteBusy'
                : 'conversation.rewriteUnavailable',
            ),
            id: `a-${Date.now() + 1}`,
            role: 'assistant',
          },
        ]);
        return;
      }
      setComposerDraft('');
      if (state.canRetry) {
        state.onSubmitContext({ offer: text });
      }
    }
  };

  const formatInterviewAnswer = (
    field: OnboardingBrandInterviewField,
    value: string | string[],
  ) => {
    const options: readonly string[] =
      ONBOARDING_BRAND_INTERVIEW_OPTIONS[field];
    const labelOf = (item: string) => {
      const index = options.indexOf(item);
      return index < 0 ? item : t(`interview.fields.${field}.options.${index}`);
    };
    return Array.isArray(value)
      ? value.map(labelOf).join(', ')
      : labelOf(value);
  };

  const composerValue = phase === 'url' ? state.url : composerDraft;
  const onComposerChange =
    phase === 'url' ? state.onUrlChange : setComposerDraft;

  const composerPlaceholder =
    phase === 'url'
      ? t('conversation.composerPlaceholderUrl')
      : phase === 'interview'
        ? t('conversation.composerPlaceholderInterview')
        : phase === 'context'
          ? t('conversation.composerPlaceholderContext')
          : phase === 'trial'
            ? t('conversation.composerPlaceholderTrial')
            : phase === 'review'
              ? t('conversation.composerPlaceholderReview')
              : t('conversation.composerPlaceholderDone');

  const composerAriaLabel =
    phase === 'url' ? t('url.label') : t('conversation.threadLabel');
  const composerSubmitLabel =
    phase === 'url'
      ? t(hasTrial ? 'url.continue' : 'url.submit')
      : t('conversation.composerSend');

  const showUrlDiscoveryTurn =
    !state.isInterview &&
    (state.isScanning ||
      state.scan !== null ||
      phase === 'working' ||
      phase === 'trial' ||
      phase === 'review' ||
      phase === 'channels' ||
      phase === 'desktop');

  const showInterviewTurn = state.isInterview || phase === 'interview';

  const showTrialTurn =
    hasTrial &&
    (phase === 'trial' ||
      (state.checkout === 'success' &&
        (state.isPaymentPending || state.isGenerating) &&
        state.round <= 1));

  const showDraftsTurn =
    phase === 'working' ||
    phase === 'review' ||
    phase === 'channels' ||
    phase === 'desktop';

  const showChannelsTurn = phase === 'channels' || phase === 'desktop';
  const showDesktopTurn = phase === 'desktop' && Boolean(result);

  // Nothing has been answered yet, so there is no conversation to show.
  const isStart =
    phase === 'url' &&
    !showUrlDiscoveryTurn &&
    !showInterviewTurn &&
    threadNotices.length === 0;

  const errorMessage = state.error ? (
    <InlineMessage tone="error">{t(`errors.${state.error}`)}</InlineMessage>
  ) : null;

  const composer = (
    <OnboardingComposer
      allowEmptySubmit={phase === 'url' && Boolean(result)}
      ariaLabel={composerAriaLabel}
      inputRequest={composerInputRequest}
      isBusy={
        state.isContinuing || state.isGenerating || state.isPaymentPending
      }
      isSubmitDisabled={
        phase === 'channels' ||
        phase === 'desktop' ||
        phase === 'working' ||
        (phase === 'review' && (state.isPaymentPending || !result))
      }
      leadingAction={
        phase === 'url' && brandId ? (
          <ConnectLink
            brandId={brandId}
            returnTo={APP_ROUTES.ONBOARDING.BRAND}
          />
        ) : undefined
      }
      onChange={onComposerChange}
      onOptionSubmit={handleOptionSubmit}
      onSubmit={(value) => void handleComposerSubmit(value)}
      placeholder={composerPlaceholder}
      submitLabel={composerSubmitLabel}
      submitTestId={phase === 'url' ? 'onboarding-brand-submit' : undefined}
      value={composerValue}
    />
  );

  return (
    <div className="flex h-full flex-col overflow-hidden bg-gray-100">
      <OnboardingTopbar
        brandLogoUrl={kit?.logoUrl}
        brandName={brandName}
        canEditBrand={Boolean(brandId && hasBrandKit && !state.isScanning)}
        hasBrandKit={hasBrandKit}
        hasTrial={hasTrial}
        isContinuing={state.isContinuing}
        isPaid={isPaid}
        isPaymentPending={state.isPaymentPending}
        isStartingCheckout={isStartingCheckout}
        onBack={onBack}
        onOpenBrandEdit={() => setIsEditingBrand((prev) => !prev)}
        onOpenSkip={() => setSkipOpen(true)}
        organizationLabel={organizationLabel}
      />

      <div className="flex min-h-0 flex-1">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden border-t border-border bg-background md:mx-2 md:mb-2 md:rounded-xl md:border">
          {loading ? (
            <div className="flex min-h-0 flex-1 items-center justify-center p-6">
              <Loading
                ariaLabel={t('loading')}
                className="min-h-[40vh]"
                layout="block"
                size={ComponentSize.MD}
                tone="current"
              />
            </div>
          ) : isStart ? (
            <main className="flex min-h-0 flex-1 flex-col">
              <AgentChatStartLayout
                composer={
                  <div className="mx-auto flex max-w-3xl flex-col gap-4">
                    <p className="text-center text-sm text-muted-foreground">
                      {t('conversation.welcome')}
                    </p>
                    {errorMessage}
                    {composer}
                  </div>
                }
                title={t('conversation.startTitle')}
              >
                <OnboardingStartExamples />
              </AgentChatStartLayout>
            </main>
          ) : (
            <>
              <main
                aria-label={t('conversation.threadLabel')}
                className={`${AGENT_CONVERSATION_SCROLL_CLASS} pt-6`}
                ref={syncTranscriptScroll}
              >
                <div
                  className={`${AGENT_CONVERSATION_TRACK_CLASS} flex flex-col gap-3`}
                >
                  {/* Turn 0: Opening assistant message */}
                  <AgentChatMessage
                    isReadOnly
                    message={{
                      content: t('conversation.welcome'),
                      createdAt: '',
                      id: 'onboarding-welcome',
                      role: 'assistant',
                      threadId: 'onboarding',
                    }}
                    showFooter={false}
                  />

                  {/* Turn 1A: Website scan & live Brand Kit */}
                  {showUrlDiscoveryTurn ? (
                    <div className="flex flex-col gap-2">
                      {state.url.trim() ? (
                        <AgentChatMessage
                          isReadOnly
                          message={{
                            content: state.url.trim(),
                            createdAt: '',
                            id: 'onboarding-user-url',
                            role: 'user',
                            threadId: 'onboarding',
                          }}
                          showFooter={false}
                        />
                      ) : null}

                      {state.isScanning ||
                      (phase === 'working' &&
                        state.workingStep === 'scanning') ? (
                        <div
                          className={AGENT_CONVERSATION_INLINE_ROW_CLASS}
                          role="status"
                        >
                          <Spinner />
                          <span className="text-xs text-muted-foreground">
                            {state.url.trim()
                              ? t('trial.kitReading', {
                                  link: state.url.trim(),
                                })
                              : t('working.scanning')}
                          </span>
                        </div>
                      ) : !state.isScanFailed &&
                        state.scan?.status !== 'failed' ? (
                        <div
                          className={AGENT_CONVERSATION_INLINE_ROW_CLASS}
                          role="status"
                        >
                          <Check
                            aria-hidden="true"
                            className="size-3.5 shrink-0 text-success"
                          />
                          <span className="text-xs text-muted-foreground">
                            {state.url.trim()
                              ? t('trial.kitRead', { link: state.url.trim() })
                              : t('trial.kitManual')}
                          </span>
                        </div>
                      ) : null}

                      {!state.isScanning &&
                      !state.isScanFailed &&
                      state.scan?.status !== 'failed' &&
                      kit &&
                      phase !== 'working' ? (
                        <AgentChatMessage
                          isReadOnly
                          message={{
                            content: t('conversation.discoveredBrand', {
                              brand: brandName,
                            }),
                            createdAt: '',
                            id: 'onboarding-discovered',
                            role: 'assistant',
                            threadId: 'onboarding',
                          }}
                          showFooter={false}
                        />
                      ) : null}

                      {brandId &&
                      !state.isScanFailed &&
                      state.scan?.status !== 'failed' &&
                      (kit || state.isScanning) &&
                      phase !== 'working' ? (
                        <OnboardingBrandKitTurn
                          brandId={brandId}
                          brandName={brandName}
                          canEdit={Boolean(brandId && !state.isScanning)}
                          interviewAnswers={state.interviewAnswers}
                          isEditing={isEditingBrand}
                          isScanning={state.isScanning}
                          link={state.url}
                          onEditingChange={setIsEditingBrand}
                          onRefreshBrand={refreshBrands}
                          onSavedBrandEdit={mergeSavedBrandEdits}
                          summary={
                            kit ?? {
                              description: '',
                              name: brandName,
                            }
                          }
                          tone={isPaid ? (kit?.tone ?? '') : ''}
                          understood={state.understood}
                        />
                      ) : null}
                    </div>
                  ) : null}

                  {/* Turn 1B: In-thread Brand Interview (no website path) */}
                  {showInterviewTurn ? (
                    <div className="flex flex-col gap-2">
                      <AgentChatMessage
                        isReadOnly
                        message={{
                          content: t('conversation.noWebsiteOption'),
                          createdAt: '',
                          id: 'onboarding-user-no-website',
                          role: 'user',
                          threadId: 'onboarding',
                        }}
                        showFooter={false}
                      />

                      {isInterviewActive && brandId ? (
                        <OnboardingInterviewTurn
                          brandId={brandId}
                          initialAnswers={state.interviewAnswers}
                          onComplete={(answers) => {
                            if (typeof answers.description === 'string')
                              mergeSavedBrandEdits({
                                description: answers.description,
                              });
                            state.onInterviewComplete(answers);
                          }}
                        />
                      ) : (
                        <>
                          {ONBOARDING_BRAND_INTERVIEW_FIELDS.map((field) => {
                            const answer = state.interviewAnswers[field];
                            if (!answer) return null;
                            return (
                              <Fragment key={field}>
                                <AgentChatMessage
                                  isReadOnly
                                  message={{
                                    content: t(
                                      `interview.fields.${field}.question`,
                                    ),
                                    createdAt: '',
                                    id: `interview-q-${field}`,
                                    role: 'assistant',
                                    threadId: 'onboarding',
                                  }}
                                  showFooter={false}
                                />
                                <AgentChatMessage
                                  isReadOnly
                                  message={{
                                    content: formatInterviewAnswer(
                                      field,
                                      answer,
                                    ),
                                    createdAt: '',
                                    id: `interview-a-${field}`,
                                    role: 'user',
                                    threadId: 'onboarding',
                                  }}
                                  showFooter={false}
                                />
                              </Fragment>
                            );
                          })}
                          {brandId && kit ? (
                            <OnboardingBrandKitTurn
                              brandId={brandId}
                              brandName={brandName}
                              canEdit
                              interviewAnswers={state.interviewAnswers}
                              isEditing={isEditingBrand}
                              isScanning={false}
                              onEditingChange={setIsEditingBrand}
                              onRefreshBrand={refreshBrands}
                              onSavedBrandEdit={mergeSavedBrandEdits}
                              summary={kit}
                              tone={kit.tone ?? ''}
                              understood={state.understood}
                            />
                          ) : null}
                        </>
                      )}
                    </div>
                  ) : null}

                  {/* Scan-failed or Redo Context inline card */}
                  {phase === 'context' ? (
                    <div className="flex flex-col gap-3">
                      <AgentChatMessage
                        isReadOnly
                        message={{
                          content: state.isScanFailed
                            ? t('context.scanFailed')
                            : state.scan === null
                              ? t('context.descriptionNoWebsite')
                              : t('context.description'),
                          createdAt: '',
                          id: 'onboarding-context-prompt',
                          role: 'assistant',
                          threadId: 'onboarding',
                        }}
                        showFooter={false}
                      />
                      <Card padding={CardPadding.MD}>
                        <ContextForm
                          audienceSuggestions={
                            state.scan?.summary?.suggestions?.audiences ?? []
                          }
                          hasError={state.error === 'generate'}
                          initial={
                            result ? (state.understood ?? undefined) : undefined
                          }
                          isScanFailed={state.isScanFailed}
                          isWebsiteMissing={state.scan === null}
                          offerSuggestions={
                            state.scan?.summary?.suggestions?.offers ?? []
                          }
                          onCancel={result ? state.onCancelRedo : undefined}
                          onSubmit={state.onSubmitContext}
                        />
                      </Card>
                    </div>
                  ) : null}

                  {/* Turn 2: Paid $5 Trial inline (2026-12-09 — no Skip) */}
                  {showTrialTurn ? (
                    <div className="flex flex-col gap-2">
                      {!isPaid ? (
                        <AgentChatMessage
                          isReadOnly
                          message={{
                            content: t('conversation.trialPrompt', {
                              credits: STARTER_CREDITS.toLocaleString('en-US'),
                              pay: formatPrice(STARTER_PAY_USD),
                              value: formatPrice(STARTER_VALUE_USD),
                            }),
                            createdAt: '',
                            id: 'onboarding-trial-prompt',
                            role: 'assistant',
                            threadId: 'onboarding',
                          }}
                          showFooter={false}
                        />
                      ) : null}
                      <OnboardingTrialTurn
                        checkout={state.checkout}
                        choice={planChoice}
                        isPaid={isPaid}
                        isStartingCheckout={isStartingCheckout}
                        onCheckout={() => void startCheckout()}
                        onChoiceChange={setPlanChoice}
                        options={plans.options}
                        pickedChoice={pickedOnPricing}
                      />
                      {phase === 'trial' && isPaid ? (
                        <div className="pt-1">
                          <Button
                            isLoading={state.isContinuing}
                            onClick={() => state.onAdvance()}
                            size={ButtonSize.SM}
                            withWrapper={false}
                          >
                            {t('actions.continue')}
                            <ArrowRight aria-hidden="true" className="size-4" />
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  {/* Free-text chat feedback notices (e.g. inline rename) */}
                  {threadNotices.map((notice) => (
                    <AgentChatMessage
                      isReadOnly
                      key={notice.id}
                      message={{
                        content: notice.content,
                        createdAt: '',
                        id: notice.id,
                        role: notice.role,
                        threadId: 'onboarding',
                      }}
                      showFooter={false}
                    />
                  ))}

                  {/* Turn 3: Generating & First 3 Drafts inline */}
                  {showDraftsTurn ? (
                    <OnboardingDraftsTurn
                      avatarUrl={
                        state.scan?.summary?.logoUrl || selectedBrand?.logoUrl
                      }
                      brandName={brandName}
                      canRetry={state.canRetry}
                      canRetryMedia={state.canRetryMedia}
                      canRewrite={state.canRewrite}
                      draftRewritesRemaining={state.draftRewritesRemaining}
                      hasTrial={hasTrial}
                      isContinuing={state.isContinuing}
                      isGenerating={state.isGenerating}
                      isLastStep={isLastStep}
                      isPaymentPending={state.isPaymentPending}
                      maxRounds={state.maxRounds}
                      onAdvance={() => state.onAdvance()}
                      onNotRight={state.onNotRight}
                      onRetryMedia={state.onRetryMedia}
                      onRetryStart={state.onRetryStart}
                      onRewrite={state.onRewrite}
                      onVerdict={state.onVerdict}
                      phase={phase}
                      result={result}
                      rewritingPlatform={state.rewritingPlatform}
                      round={state.round}
                      savingPostIds={state.savingPostIds}
                      understood={state.understood}
                      verdicts={state.verdicts}
                    />
                  ) : null}

                  {/* Turn 4: Optional Social Channels inline */}
                  {showChannelsTurn && result && brandId ? (
                    <OnboardingChannelsTurn
                      brandId={brandId}
                      canContinue={canContinueChannels}
                      canSkip={canSkipChannels}
                      isActive={phase === 'channels'}
                      isContinuing={state.isContinuing}
                      isLastStep={isLastStep}
                      isStartingCheckout={isStartingCheckout}
                      onAdvance={() => state.onAdvance()}
                      onConnectedChange={setConnectedCount}
                    />
                  ) : null}

                  {/* Turn 5: Mac Desktop download handoff inline */}
                  {showDesktopTurn ? (
                    <div className="flex flex-col gap-4">
                      <DesktopStep
                        brandName={brandName}
                        imageUrls={campaignImageUrls}
                      />
                      <div
                        aria-label={t('actions.label')}
                        className="flex items-center justify-end"
                        role="toolbar"
                      >
                        <Button
                          isLoading={state.isContinuing}
                          onClick={() => state.onAdvance()}
                          withWrapper={false}
                        >
                          {t('actions.finish')}
                          <ArrowRight aria-hidden="true" className="size-4" />
                        </Button>
                      </div>
                    </div>
                  ) : null}

                  {errorMessage}

                  {checkoutFailed && phase === 'trial' ? (
                    <InlineMessage tone="error">
                      {t('errors.checkout')}
                    </InlineMessage>
                  ) : null}
                </div>
              </main>

              {/* Docked Bottom Agent Prompt Bar (interview turn hosts its own composer) */}
              {!isInterviewActive ? composer : null}
            </>
          )}
        </div>
      </div>

      <Dialog onOpenChange={setSkipOpen} open={skipOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('skip.title')}</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <DialogDescription>{t('skip.description')}</DialogDescription>
          </DialogBody>
          <DialogFooter>
            <Button
              isLoading={state.isContinuing}
              label={t('actions.skip')}
              onClick={() => {
                setSkipOpen(false);
                state.onContinue();
              }}
              variant={ButtonVariant.SECONDARY}
            />
            <Button label={t('skip.stay')} onClick={() => setSkipOpen(false)} />
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
