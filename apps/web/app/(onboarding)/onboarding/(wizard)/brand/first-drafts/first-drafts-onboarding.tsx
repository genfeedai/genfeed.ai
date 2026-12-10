'use client';
import {
  readStoredPlanChoice,
  STARTER_CREDITS,
  usePlanChoice,
} from '@app/(onboarding)/onboarding/(wizard)/plans/plan-choice';
import { useBrand } from '@contexts/user/brand-context/brand-context';
import { ButtonSize, ButtonVariant, CardPadding } from '@genfeedai/contracts';
import {
  APP_ROUTES,
  ONBOARDING_DRAFT_PLATFORMS,
} from '@genfeedai/contracts/constants';
import type {
  OnboardingDraftPlatform,
  SignupPrefillSummary,
} from '@genfeedai/contracts/interfaces';
import { useThemeLogo } from '@hooks/ui/use-theme-logo/use-theme-logo';
import { logger } from '@services/core/logger.service';
import Card from '@ui/card/Card';
import Masonry from '@ui/display/masonry/Masonry';
import { Alert, AlertDescription, AlertTitle } from '@ui/primitives/alert';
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
import { Form } from '@ui/primitives/form';
import { Input } from '@ui/primitives/input';
import Spinner from '@ui/primitives/spinner';
import { Stepper } from '@ui/primitives/stepper';
import { ArrowLeft, ArrowRight, Check } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import type { PlanChoice } from '@/features/onboarding/props/plan-choice.props';
import BrandKitCard from './brand-kit-card';
import ChannelsStep from './channels-step';
import ConnectLink from './connect-link';
import ContextForm from './context-form';
import DesktopStep from './desktop-step';
import DraftCard from './draft-card';
import MissingDraftCard from './missing-draft-card';
import PostSlot from './post-slot';
import StepHeader from './step-header';
import TrialStep from './trial-step';
import UnderstoodLine from './understood-line';
import { useFirstDrafts } from './use-first-drafts';

const GALLERY_ORDER: readonly OnboardingDraftPlatform[] =
  ONBOARDING_DRAFT_PLATFORMS;

export default function FirstDraftsOnboarding() {
  const t = useTranslations('pages.onboarding.firstDrafts');
  const state = useFirstDrafts();
  const { brandId, selectedBrand } = useBrand();
  const logoUrl = useThemeLogo();
  const plans = usePlanChoice();
  const [skipOpen, setSkipOpen] = useState(false);
  const [planChoice, setPlanChoice] =
    useState<PlanChoice>(readStoredPlanChoice);
  const [isStartingCheckout, setIsStartingCheckout] = useState(false);
  const [checkoutFailed, setCheckoutFailed] = useState(false);
  const [connectedCount, setConnectedCount] = useState(0);
  const mainRef = useRef<HTMLElement>(null);
  const labels = state.stepIds.map((id) => t(`steps.${id}`));
  const loading = !state.isReady || state.isRestoring;
  const result = state.result;
  const phase = state.phase;
  const isPaid = state.isPaid;
  const hasTrial = state.stepIds.includes('trial');
  const selectedPlan =
    plans.options.find((option) => option.value === planChoice) ??
    plans.options[0];
  const isLastStep = state.stepIndex === state.stepIds.length - 1;
  const canSkipStep =
    phase === 'channels' && connectedCount === 0 && !isLastStep;
  const canContinue =
    phase === 'trial'
      ? isPaid
      : Boolean(result) &&
        (phase === 'review' ||
          (phase === 'channels' && (connectedCount > 0 || isLastStep)) ||
          phase === 'desktop');
  const hasActionBar =
    !loading && phase !== 'url' && phase !== 'working' && phase !== 'context';
  const contentWidth =
    phase === 'review' || phase === 'desktop' || phase === 'trial'
      ? 'max-w-5xl'
      : phase === 'channels'
        ? 'max-w-3xl'
        : 'max-w-2xl';
  // The kit shown beside the campaign image: the scan while it is in memory,
  // otherwise the saved brand, which is all there is after Checkout returns.
  const kit: SignupPrefillSummary | undefined =
    state.scan?.summary ??
    (selectedBrand
      ? {
          description: selectedBrand.description,
          logoUrl: selectedBrand.logoUrl,
          name: selectedBrand.label,
          primaryColor: selectedBrand.primaryColor,
          secondaryColor: selectedBrand.secondaryColor,
        }
      : undefined);
  const brandName =
    state.scan?.summary?.name || selectedBrand?.label || t('brandFallback');
  const campaignImageUrls = [
    ...(result?.imageUrl ? [result.imageUrl] : []),
    ...(result?.campaignImages ?? []).flatMap((image) =>
      image.url ? [image.url] : [],
    ),
  ];
  const scrollTop = () => {
    if (mainRef.current) mainRef.current.scrollTop = 0;
  };

  const startCheckout = async () => {
    setIsStartingCheckout(true);
    try {
      // The brand link is read while the member picks how to pay; checkout opens
      // once it has been read, so the page is not left mid-scan.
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
  return (
    <div className="h-dvh overflow-hidden bg-gray-100">
      <header className="grid h-12 grid-cols-[1fr_auto_1fr] items-center gap-3 px-6">
        <div className="flex items-center gap-3">
          {logoUrl && (
            <Image
              src={logoUrl}
              alt={t('appName')}
              width={22}
              height={22}
              className="dark:invert"
            />
          )}
        </div>
        <nav aria-label={t('progress')} className="hidden md:block">
          <Stepper
            className="gap-5"
            currentStep={state.stepIndex}
            onStepSelect={(index) => {
              state.onNavigate(index);
              scrollTop();
            }}
            orientation="horizontal"
            steps={labels.map((label, index) => ({
              id: state.stepIds[index] ?? label,
              isDisabled:
                loading || state.isContinuing || !state.isStepOpen(index),
              label,
            }))}
          />
        </nav>
        <div className="flex justify-end">
          {isPaid ? (
            <Button
              size={ButtonSize.SM}
              variant={ButtonVariant.GHOST}
              label={t('actions.skip')}
              isDisabled={state.isContinuing}
              onClick={() => setSkipOpen(true)}
            />
          ) : (
            <Button asChild size={ButtonSize.SM} variant={ButtonVariant.GHOST}>
              <Link href={APP_ROUTES.LOGOUT}>{t('actions.signOut')}</Link>
            </Button>
          )}
        </div>
      </header>
      <div className="flex h-[calc(100dvh-3.5rem)] flex-col overflow-hidden border border-border bg-background md:mx-2 md:rounded-lg">
        <main
          ref={mainRef}
          className="min-h-0 flex-1 overflow-auto p-4 md:p-7"
          aria-label={labels[state.stepIndex]}
        >
          {loading ? (
            <div className="flex min-h-[40vh] items-center justify-center">
              <Spinner ariaLabel={t('loading')} />
            </div>
          ) : phase === 'working' ? (
            <div className="mx-auto flex min-h-full max-w-xl flex-col justify-center gap-6">
              <StepHeader
                description={t('working.description')}
                title={t('working.title')}
              />
              <ol className="flex flex-col gap-2" role="status">
                {(['scanning', 'drafting'] as const).map((id) => {
                  const isDone =
                    id === 'scanning' && state.workingStep === 'drafting';
                  const isActive = state.workingStep === id;
                  return (
                    <li key={id}>
                      <Card padding={CardPadding.SM}>
                        <div className="flex items-center gap-3 text-sm">
                          <span className="flex size-6 items-center justify-center">
                            {isDone ? (
                              <Check
                                aria-hidden="true"
                                className="size-4 text-success"
                              />
                            ) : isActive ? (
                              <Spinner />
                            ) : null}
                          </span>
                          <span
                            className={
                              isDone || isActive
                                ? 'text-foreground'
                                : 'text-muted-foreground'
                            }
                          >
                            {t(`working.${id}`)}
                          </span>
                        </div>
                      </Card>
                    </li>
                  );
                })}
              </ol>
            </div>
          ) : phase === 'context' ? (
            <div className="mx-auto max-w-xl">
              <ContextForm
                audienceSuggestions={
                  state.scan?.summary?.suggestions?.audiences ?? []
                }
                hasError={state.error === 'generate'}
                initial={result ? (state.understood ?? undefined) : undefined}
                isScanFailed={state.isScanFailed}
                isWebsiteMissing={state.scan === null}
                offerSuggestions={
                  state.scan?.summary?.suggestions?.offers ?? []
                }
                onCancel={result ? state.onCancelRedo : undefined}
                onSubmit={state.onSubmitContext}
              />
            </div>
          ) : phase === 'trial' ? (
            <TrialStep
              brandName={brandName}
              checkout={state.checkout}
              choice={planChoice}
              isPaid={isPaid}
              isScanning={state.isScanning}
              link={state.url}
              onChoiceChange={setPlanChoice}
              options={plans.options}
              scan={state.scan}
            />
          ) : phase === 'channels' && result && brandId ? (
            <ChannelsStep
              brandId={brandId}
              onConnectedChange={setConnectedCount}
            />
          ) : phase === 'desktop' && result ? (
            <DesktopStep brandName={brandName} imageUrls={campaignImageUrls} />
          ) : phase === 'review' ? (
            <div className="mx-auto flex max-w-5xl flex-col gap-6">
              <StepHeader
                description={t('review.description', { brand: brandName })}
                title={t('review.title')}
              />
              {state.checkout === 'success' &&
                (state.isPaymentPending || state.isGenerating) &&
                state.round <= 1 && (
                  <Alert variant="success">
                    <AlertTitle>{t('trial.paidLabel')}</AlertTitle>
                    <AlertDescription>
                      {t('trial.paidBody', {
                        credits: STARTER_CREDITS.toLocaleString('en-US'),
                      })}
                    </AlertDescription>
                  </Alert>
                )}
              {(kit || result) && (
                <div className="grid grid-cols-[minmax(0,1fr)] items-stretch gap-4 md:grid-cols-2">
                  {kit && (
                    <BrandKitCard
                      brandName={brandName}
                      summary={kit}
                      tone={kit.tone ?? ''}
                    />
                  )}
                  {result && (
                    <Card padding={CardPadding.MD}>
                      <div className="flex h-full flex-col gap-4 sm:flex-row sm:items-center">
                        {result.imageUrl ? (
                          <Image
                            src={result.imageUrl}
                            alt={t('masterAlt', { brand: brandName })}
                            width={320}
                            height={320}
                            unoptimized
                            className="aspect-square w-full max-w-40 shrink-0 rounded-md object-cover"
                          />
                        ) : (
                          <div className="flex aspect-square w-full max-w-40 shrink-0 items-center justify-center rounded-md bg-muted">
                            {state.isGenerating ? <Spinner /> : null}
                          </div>
                        )}
                        <div className="flex flex-col gap-2">
                          <h2 className="text-sm font-medium">
                            {t('review.masterTitle')}
                          </h2>
                          <p className="text-sm text-muted-foreground">
                            {t('review.masterDescription')}
                          </p>
                        </div>
                      </div>
                    </Card>
                  )}
                </div>
              )}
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
              <Masonry maxColumns={3}>
                {(result?.drafts ?? [])
                  .toSorted(
                    (left, right) =>
                      GALLERY_ORDER.indexOf(left.platform) -
                      GALLERY_ORDER.indexOf(right.platform),
                  )
                  .map((draft) => (
                    <DraftCard
                      key={draft.postId}
                      draft={draft}
                      images={(result?.campaignImages ?? []).filter(
                        (image) => image.platform === draft.platform,
                      )}
                      masterUrl={result?.imageUrl ?? null}
                      brandName={
                        state.scan?.summary?.name || selectedBrand?.label
                      }
                      avatarUrl={
                        state.scan?.summary?.logoUrl || selectedBrand?.logoUrl
                      }
                      isSaving={state.savingPostIds.includes(draft.postId)}
                      isMediaGenerating={state.isGenerating}
                      onRetryMedia={
                        state.canRetryMedia ? state.onRetryMedia : undefined
                      }
                      isRewriteBusy={
                        state.isGenerating || Boolean(state.rewritingPlatform)
                      }
                      isRewriting={state.rewritingPlatform === draft.platform}
                      onRewrite={state.canRewrite ? state.onRewrite : undefined}
                      rewritesRemaining={
                        state.draftRewritesRemaining[draft.platform]
                      }
                      onVerdict={state.onVerdict}
                      verdict={state.verdicts[draft.postId]}
                    />
                  ))}
                {state.isGenerating || state.isPaymentPending || !result
                  ? GALLERY_ORDER.filter(
                      (platform) =>
                        !result?.drafts.some(
                          (draft) => draft.platform === platform,
                        ),
                    ).map((platform) => (
                      <PostSlot
                        avatarUrl={
                          state.scan?.summary?.logoUrl || selectedBrand?.logoUrl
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
                          key={platform}
                          isBusy={Boolean(state.rewritingPlatform)}
                          isRewriting={state.rewritingPlatform === platform}
                          onRewrite={state.onRewrite}
                          platform={platform}
                          rewritesRemaining={
                            state.draftRewritesRemaining[platform]
                          }
                        />
                      ))
                    : null}
              </Masonry>
              {!result &&
                !state.isGenerating &&
                !state.isPaymentPending &&
                hasTrial && (
                  <div className="flex flex-wrap items-center gap-3">
                    <Button
                      size={ButtonSize.SM}
                      variant={ButtonVariant.SECONDARY}
                      label={t('review.tryAgain')}
                      onClick={state.onRetryStart}
                    />
                  </div>
                )}
              {result && !state.isGenerating && (
                <p className="text-sm text-muted-foreground">
                  {t(
                    hasTrial
                      ? 'review.trialCredits'
                      : 'review.videoWithCredits',
                  )}
                </p>
              )}
              {result &&
                !state.isGenerating &&
                !result.imageUrl &&
                result.drafts.length > 0 && (
                  <div className="flex flex-wrap items-center gap-3">
                    <p role="status" className="text-sm text-muted-foreground">
                      {t('review.imageFailed')}
                    </p>
                    {state.canRetryMedia && (
                      <Button
                        size={ButtonSize.SM}
                        variant={ButtonVariant.SECONDARY}
                        label={t('review.retryMedia')}
                        onClick={state.onRetryMedia}
                      />
                    )}
                  </div>
                )}
              {result &&
                !state.isGenerating &&
                result.drafts.length < ONBOARDING_DRAFT_PLATFORMS.length && (
                  <p role="status" className="text-sm text-muted-foreground">
                    {t(
                      result.status === 'unavailable'
                        ? 'review.unavailable'
                        : 'review.partial',
                    )}
                  </p>
                )}
            </div>
          ) : (
            <div className="mx-auto flex min-h-full max-w-xl flex-col justify-center py-2">
              <Form
                spacing="none"
                onSubmit={(event) => {
                  event.preventDefault();
                  state.onStart();
                }}
              >
                <StepHeader
                  description={
                    <span id="brand-link-help">{t('url.description')}</span>
                  }
                  title={t('url.title')}
                />
                <div className="mt-5 flex items-center gap-2">
                  <Input
                    aria-label={t('url.label')}
                    aria-describedby="brand-link-help"
                    value={state.url}
                    placeholder={t('url.placeholder')}
                    autoComplete="url"
                    className="min-w-0 flex-1"
                    onChange={(event) => state.onUrlChange(event.target.value)}
                  />
                  <Button
                    type="submit"
                    isDisabled={!state.url.trim() && !result}
                  >
                    {t(hasTrial ? 'url.continue' : 'url.submit')}
                    <ArrowRight className="size-4" />
                  </Button>
                </div>
              </Form>
              <div className="mt-3 flex flex-wrap items-start gap-x-4 gap-y-2">
                {brandId && (
                  <ConnectLink
                    brandId={brandId}
                    returnTo={APP_ROUTES.ONBOARDING.BRAND}
                  />
                )}
                <Button
                  size={ButtonSize.SM}
                  variant={ButtonVariant.LINK}
                  label={t('url.noWebsite')}
                  onClick={state.onSkipLink}
                  withWrapper={false}
                />
              </div>
            </div>
          )}
          {state.error && (
            <p
              role="alert"
              className="mx-auto mt-4 max-w-5xl text-sm text-destructive"
            >
              {t(`errors.${state.error}`)}
            </p>
          )}
          {checkoutFailed && phase === 'trial' && (
            <p
              role="alert"
              className="mx-auto mt-4 max-w-2xl text-sm text-destructive"
            >
              {t('errors.checkout')}
            </p>
          )}
          {hasActionBar && (
            <div
              className={`mx-auto mt-8 flex flex-wrap items-center gap-2 ${contentWidth}`}
              role="toolbar"
              aria-label={t('actions.label')}
            >
              {!(phase === 'review' && hasTrial) && (
                <Button
                  icon={<ArrowLeft className="size-4" />}
                  label={t('actions.back')}
                  size={ButtonSize.SM}
                  variant={ButtonVariant.SECONDARY}
                  isDisabled={state.isContinuing || isStartingCheckout}
                  onClick={() => {
                    state.onBack();
                    scrollTop();
                  }}
                />
              )}
              <div className="ml-auto flex items-center gap-2">
                {canSkipStep && (
                  <Button
                    size={ButtonSize.SM}
                    variant={ButtonVariant.SECONDARY}
                    label={t('actions.skipStep')}
                    isDisabled={state.isContinuing || isStartingCheckout}
                    onClick={() => {
                      state.onAdvance();
                      scrollTop();
                    }}
                  />
                )}
                {phase === 'trial' && !isPaid && selectedPlan && (
                  <Button
                    size={ButtonSize.SM}
                    isDisabled={selectedPlan.isUnavailable}
                    isLoading={isStartingCheckout}
                    onClick={() => {
                      setCheckoutFailed(false);
                      void startCheckout();
                    }}
                  >
                    {selectedPlan.cta}
                    <ArrowRight className="size-4" />
                  </Button>
                )}
                {canContinue && (
                  <Button
                    size={ButtonSize.SM}
                    isLoading={state.isContinuing}
                    onClick={() => {
                      state.onAdvance();
                      scrollTop();
                    }}
                  >
                    {t(isLastStep ? 'actions.finish' : 'actions.continue')}
                    <ArrowRight className="size-4" />
                  </Button>
                )}
              </div>
            </div>
          )}
        </main>
      </div>
      <Dialog open={skipOpen} onOpenChange={setSkipOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('skip.title')}</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <DialogDescription>{t('skip.description')}</DialogDescription>
          </DialogBody>
          <DialogFooter>
            <Button
              variant={ButtonVariant.SECONDARY}
              label={t('actions.skip')}
              isLoading={state.isContinuing}
              onClick={() => {
                setSkipOpen(false);
                state.onContinue();
              }}
            />
            <Button label={t('skip.stay')} onClick={() => setSkipOpen(false)} />
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
