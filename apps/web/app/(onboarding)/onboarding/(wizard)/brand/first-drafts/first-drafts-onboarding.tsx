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
  ONBOARDING_DRAFT_PLATFORMS,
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
import Image from 'next/image';
import { useTranslations } from 'next-intl';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import type { PlanChoice } from '@/features/onboarding/props/plan-choice.props';
import AllChannelsDialog from './all-channels-dialog';
import ConnectLink from './connect-link';
import ConnectPlatforms from './connect-platforms';
import ContextForm from './context-form';
import DesktopStep from './desktop-step';
import DraftCard from './draft-card';
import MissingDraftCard from './missing-draft-card';
import OnboardingBrandKitTurn from './onboarding-brand-kit-turn';
import OnboardingComposer from './onboarding-composer';
import OnboardingInterviewTurn from './onboarding-interview-turn';
import OnboardingRail from './onboarding-rail';
import OnboardingTopbar from './onboarding-topbar';
import OnboardingTrialTurn from './onboarding-trial-turn';
import PostSlot from './post-slot';
import UnderstoodLine from './understood-line';
import { useFirstDrafts } from './use-first-drafts';

const GALLERY_ORDER: readonly OnboardingDraftPlatform[] =
  ONBOARDING_DRAFT_PLATFORMS;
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
  const [composerDraft, setComposerDraft] = useState('');
  const [threadNotices, setThreadNotices] = useState<
    Array<{ content: string; id: string; role: 'assistant' | 'user' }>
  >([]);
  const mainRef = useRef<HTMLElement>(null);

  const loading = !state.isReady || state.isRestoring;
  const result = state.result;
  const phase = state.phase;
  const isPaid = state.isPaid;
  const hasTrial = state.stepIds.includes('trial');
  const isLastStep = state.stepIndex === state.stepIds.length - 1;
  const isInterviewActive = phase === 'interview' && Boolean(brandId);

  const savedTone =
    selectedBrand?.agentConfig?.voice?.tone?.trim() ||
    state.scannedTone ||
    undefined;
  const kit: SignupPrefillSummary | undefined =
    state.scan?.summary ??
    (selectedBrand
      ? {
          description:
            typeof state.interviewAnswers.description === 'string'
              ? state.interviewAnswers.description
              : selectedBrand.description,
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
    state.scan?.summary?.name || selectedBrand?.label || t('brandFallback');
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

  // Auto-scroll transcript as new turns arrive.
  // use-effect-audit: ignore synchronizes scroll container position on turn progression
  useEffect(() => {
    const node = mainRef.current;
    if (!node || !transcriptScrollKey) return;
    node.scrollTop = node.scrollHeight;
  }, [transcriptScrollKey]);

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

    setComposerDraft('');

    if (phase === 'context') {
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
            if (token) {
              await BrandsService.getInstance(token).patch(brandId, {
                label: nextName,
              });
              await refreshBrands();
              setThreadNotices((prev) => [
                ...prev,
                { content: text, id: `u-${Date.now()}`, role: 'user' },
                {
                  content: t('conversation.brandKit.renamed', {
                    brand: nextName,
                  }),
                  id: `a-${Date.now() + 1}`,
                  role: 'assistant',
                },
              ]);
            }
          } catch (caught) {
            logger.error('Failed to rename brand from onboarding chat', caught);
          }
          return;
        }
      }
      setIsEditingBrand(true);
      return;
    }

    if (phase === 'review') {
      const platform = resolveRewritePlatform(text);
      if (
        platform &&
        state.canRewrite &&
        (state.draftRewritesRemaining[platform] ?? 0) > 0
      ) {
        state.onRewrite(platform);
        return;
      }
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
        isStartingCheckout={isStartingCheckout}
        onBack={onBack}
        onOpenBrandEdit={() => setIsEditingBrand((prev) => !prev)}
        onOpenSkip={() => setSkipOpen(true)}
        organizationLabel={organizationLabel}
      />

      <div className="flex min-h-0 flex-1">
        <OnboardingRail />

        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden border-t border-border bg-background md:mb-2 md:mr-2 md:rounded-xl md:border">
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
          ) : (
            <>
              <main
                aria-label={t('conversation.threadLabel')}
                className={`${AGENT_CONVERSATION_SCROLL_CLASS} py-6`}
                ref={mainRef}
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

                      <div
                        className={AGENT_CONVERSATION_INLINE_ROW_CLASS}
                        role="status"
                      >
                        {state.isScanning ||
                        (phase === 'working' &&
                          state.workingStep === 'scanning') ? (
                          <Spinner />
                        ) : (
                          <Check
                            aria-hidden="true"
                            className="size-3.5 shrink-0 text-success"
                          />
                        )}
                        <span className="text-xs text-muted-foreground">
                          {state.isScanning ||
                          (phase === 'working' &&
                            state.workingStep === 'scanning')
                            ? state.url.trim()
                              ? t('trial.kitReading', {
                                  link: state.url.trim(),
                                })
                              : t('working.scanning')
                            : state.url.trim()
                              ? t('trial.kitRead', { link: state.url.trim() })
                              : t('trial.kitManual')}
                        </span>
                      </div>

                      {!state.isScanning && kit && phase !== 'working' ? (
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
                          onComplete={state.onInterviewComplete}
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
                    <div className="flex flex-col gap-3">
                      {phase === 'working' || state.isGenerating ? (
                        <div
                          className={AGENT_CONVERSATION_INLINE_ROW_CLASS}
                          role="status"
                        >
                          <Spinner />
                          <span className="text-xs text-muted-foreground">
                            {t('working.drafting')}
                          </span>
                        </div>
                      ) : result ? (
                        <div className={AGENT_CONVERSATION_INLINE_ROW_CLASS}>
                          <Check
                            aria-hidden="true"
                            className="size-3.5 shrink-0 text-success"
                          />
                          <span className="text-xs text-muted-foreground">
                            {t('review.title')}
                          </span>
                        </div>
                      ) : null}

                      {phase !== 'working' ? (
                        <>
                          <AgentChatMessage
                            isReadOnly
                            message={{
                              content: t('review.description', {
                                brand: brandName,
                              }),
                              createdAt: '',
                              id: 'onboarding-review-intro',
                              role: 'assistant',
                              threadId: 'onboarding',
                            }}
                            showFooter={false}
                          />

                          {result?.imageUrl ? (
                            <Card padding={CardPadding.MD}>
                              <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
                                <Image
                                  alt={t('masterAlt', { brand: brandName })}
                                  className="aspect-square w-full max-w-36 shrink-0 rounded-md object-cover"
                                  height={320}
                                  src={result.imageUrl}
                                  unoptimized
                                  width={320}
                                />
                                <div className="flex flex-col gap-1.5">
                                  <h2 className="text-sm font-medium text-foreground">
                                    {t('review.masterTitle')}
                                  </h2>
                                  <p className="text-sm text-muted-foreground">
                                    {t('review.masterDescription')}
                                  </p>
                                </div>
                              </div>
                            </Card>
                          ) : null}

                          <UnderstoodLine
                            canRedo={state.canRetry && Boolean(result)}
                            isBusy={
                              state.isGenerating ||
                              state.isContinuing ||
                              Boolean(state.rewritingPlatform)
                            }
                            maxRounds={state.maxRounds}
                            onNotRight={state.onNotRight}
                            round={state.round}
                            understood={state.understood}
                          />

                          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                            {(result?.drafts ?? [])
                              .toSorted(
                                (left, right) =>
                                  GALLERY_ORDER.indexOf(left.platform) -
                                  GALLERY_ORDER.indexOf(right.platform),
                              )
                              .map((draft) => (
                                <DraftCard
                                  avatarUrl={
                                    state.scan?.summary?.logoUrl ||
                                    selectedBrand?.logoUrl
                                  }
                                  brandName={
                                    state.scan?.summary?.name ||
                                    selectedBrand?.label
                                  }
                                  draft={draft}
                                  images={(result?.campaignImages ?? []).filter(
                                    (image) =>
                                      image.platform === draft.platform,
                                  )}
                                  isMediaGenerating={state.isGenerating}
                                  isRewriteBusy={
                                    state.isGenerating ||
                                    Boolean(state.rewritingPlatform)
                                  }
                                  isRewriting={
                                    state.rewritingPlatform === draft.platform
                                  }
                                  isSaving={state.savingPostIds.includes(
                                    draft.postId,
                                  )}
                                  key={draft.postId}
                                  masterUrl={result?.imageUrl ?? null}
                                  onRetryMedia={
                                    state.canRetryMedia
                                      ? state.onRetryMedia
                                      : undefined
                                  }
                                  onRewrite={
                                    state.canRewrite
                                      ? state.onRewrite
                                      : undefined
                                  }
                                  onVerdict={state.onVerdict}
                                  rewritesRemaining={
                                    state.draftRewritesRemaining[draft.platform]
                                  }
                                  verdict={state.verdicts[draft.postId]}
                                />
                              ))}

                            {state.isGenerating ||
                            state.isPaymentPending ||
                            !result
                              ? GALLERY_ORDER.filter(
                                  (platform) =>
                                    !result?.drafts.some(
                                      (draft) => draft.platform === platform,
                                    ),
                                ).map((platform) => (
                                  <PostSlot
                                    avatarUrl={
                                      state.scan?.summary?.logoUrl ||
                                      selectedBrand?.logoUrl
                                    }
                                    brandName={brandName}
                                    isFull
                                    key={`slot-${platform}`}
                                    label={t('review.slotWriting')}
                                    platform={platform}
                                  />
                                ))
                              : state.canRewrite && result.drafts.length > 0
                                ? GALLERY_ORDER.filter(
                                    (platform) =>
                                      !result.drafts.some(
                                        (draft) => draft.platform === platform,
                                      ),
                                  ).map((platform) => (
                                    <MissingDraftCard
                                      isBusy={Boolean(state.rewritingPlatform)}
                                      isRewriting={
                                        state.rewritingPlatform === platform
                                      }
                                      key={platform}
                                      onRewrite={state.onRewrite}
                                      platform={platform}
                                      rewritesRemaining={
                                        state.draftRewritesRemaining[platform]
                                      }
                                    />
                                  ))
                                : null}
                          </div>

                          {!result &&
                          !state.isGenerating &&
                          !state.isPaymentPending &&
                          hasTrial ? (
                            <div className="flex flex-wrap items-center gap-3">
                              <Button
                                label={t('review.tryAgain')}
                                onClick={state.onRetryStart}
                                size={ButtonSize.SM}
                                variant={ButtonVariant.SECONDARY}
                              />
                            </div>
                          ) : null}

                          {result && !state.isGenerating ? (
                            <p className="text-xs text-muted-foreground">
                              {t(
                                hasTrial
                                  ? 'review.trialCredits'
                                  : 'review.videoWithCredits',
                              )}
                            </p>
                          ) : null}

                          {result &&
                          !state.isGenerating &&
                          !result.imageUrl &&
                          result.drafts.length > 0 ? (
                            <div className="flex flex-wrap items-center gap-3">
                              <InlineMessage tone="muted">
                                {t('review.imageFailed')}
                              </InlineMessage>
                              {state.canRetryMedia ? (
                                <Button
                                  label={t('review.retryMedia')}
                                  onClick={state.onRetryMedia}
                                  size={ButtonSize.SM}
                                  variant={ButtonVariant.SECONDARY}
                                />
                              ) : null}
                            </div>
                          ) : null}

                          {result &&
                          !state.isGenerating &&
                          result.drafts.length <
                            ONBOARDING_DRAFT_PLATFORMS.length ? (
                            <InlineMessage tone="muted">
                              {t(
                                result.status === 'unavailable'
                                  ? 'review.unavailable'
                                  : 'review.partial',
                              )}
                            </InlineMessage>
                          ) : null}

                          {phase === 'review' && result ? (
                            <div
                              aria-label={t('actions.label')}
                              className="flex flex-wrap items-center gap-2 pt-1"
                              role="toolbar"
                            >
                              <Button
                                isLoading={state.isContinuing}
                                onClick={() => state.onAdvance()}
                                withWrapper={false}
                              >
                                {t(
                                  isLastStep
                                    ? 'actions.finish'
                                    : 'actions.continue',
                                )}
                                <ArrowRight
                                  aria-hidden="true"
                                  className="size-4"
                                />
                              </Button>
                            </div>
                          ) : null}
                        </>
                      ) : null}
                    </div>
                  ) : null}

                  {/* Turn 4: Optional Social Channels inline */}
                  {showChannelsTurn && result && brandId ? (
                    <div className="flex flex-col gap-3">
                      <AgentChatMessage
                        isReadOnly
                        message={{
                          content: t('channels.description'),
                          createdAt: '',
                          id: 'onboarding-channels-intro',
                          role: 'assistant',
                          threadId: 'onboarding',
                        }}
                        showFooter={false}
                      />

                      <ConnectPlatforms
                        brandId={brandId}
                        onConnectedChange={setConnectedCount}
                        returnTo={`${APP_ROUTES.ONBOARDING.BRAND}?step=channels`}
                      />

                      <div
                        aria-label={t('actions.label')}
                        className="flex flex-wrap items-center justify-between gap-2 pt-1"
                        role="toolbar"
                      >
                        <AllChannelsDialog />
                        {phase === 'channels' ? (
                          <div className="flex flex-wrap items-center gap-2">
                            {canSkipChannels ? (
                              <Button
                                isDisabled={
                                  state.isContinuing || isStartingCheckout
                                }
                                label={t('actions.skipStep')}
                                onClick={() => state.onAdvance()}
                                variant={ButtonVariant.SECONDARY}
                                withWrapper={false}
                              />
                            ) : null}
                            {canContinueChannels ? (
                              <Button
                                isLoading={state.isContinuing}
                                onClick={() => state.onAdvance()}
                                withWrapper={false}
                              >
                                {t(
                                  isLastStep
                                    ? 'actions.finish'
                                    : 'actions.continue',
                                )}
                                <ArrowRight
                                  aria-hidden="true"
                                  className="size-4"
                                />
                              </Button>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                    </div>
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

                  {state.error ? (
                    <InlineMessage tone="error">
                      {t(`errors.${state.error}`)}
                    </InlineMessage>
                  ) : null}

                  {checkoutFailed && phase === 'trial' ? (
                    <InlineMessage tone="error">
                      {t('errors.checkout')}
                    </InlineMessage>
                  ) : null}
                </div>
              </main>

              {/* Docked Bottom Agent Prompt Bar (interview turn hosts its own composer) */}
              {!isInterviewActive ? (
                <OnboardingComposer
                  allowEmptySubmit={phase === 'url' && Boolean(result)}
                  ariaLabel={composerAriaLabel}
                  inputRequest={composerInputRequest}
                  isBusy={state.isContinuing || state.isGenerating}
                  isSubmitDisabled={
                    phase === 'channels' ||
                    phase === 'desktop' ||
                    phase === 'working'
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
                  submitTestId={
                    phase === 'url' ? 'onboarding-brand-submit' : undefined
                  }
                  value={composerValue}
                />
              ) : null}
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
